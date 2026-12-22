/**
 * Search orchestration, the same for every module:
 *
 *   validate → usage limits → providers (retrieval + normalisation, in parallel, each with a timeout)
 *   → demo/live check → dedupe → hard filters → deterministic ranking → store items, evidence and
 *   results → history.
 *
 * A live search that fails is recorded as failed — it never falls back to demo data. A search where
 * some providers fail is "partial", and says which ones.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { assertCan } from "@/core/permissions";
import { dedupe, mergeOlder } from "@/core/opportunities/dedup";
import { moduleDef } from "@/core/opportunities/modules";
import { firstIssue } from "@/core/opportunities/query";
import { byScore } from "@/core/opportunities/scoring";
import type { DataMode, Fields, Link, MatchResult, ModuleId, NormalizedItem, ProviderRun, SearchStatus } from "@/core/opportunities/types";
import { chunkRows } from "@/db/client";
import { oppItems, oppResults, oppSearches, type OppSearchRow } from "@/db/schema";
import { safeGetJson } from "@/sources/opportunities/safe-fetch";
import { liveAvailability, providersFor } from "@/sources/opportunities/registry";
import type { Provider, ProviderIO } from "@/sources/opportunities/types";
import { actorLabel } from "@/core/types";
import type { Ctx } from "../context";
import { logHistory } from "../history";
import { pruneCache, readCache, writeCache } from "../source-cache";
import { marketSource } from "./market";
import { getProfile } from "./profile";
import { tenderIndex } from "./tender-index";
import { dayBucket, LIMITS, minuteBucket, reserve, UsageLimitError } from "./usage";

type Raw = Record<string, string | string[] | undefined>;
type AnyProvider = Provider<Record<string, unknown>>;

/** Most results one search stores and shows. */
export const MAX_RESULTS = 300;

export class SearchInputError extends Error {}

export interface SearchDeps {
  now?: Date;
  /** Replace the registered providers (tests). */
  providers?: AnyProvider[];
  /** Replace network access (tests). */
  getJson?: (url: string, allowHosts: readonly string[]) => Promise<unknown>;
  providerTimeoutMs?: number;
}

export interface SearchOutcome {
  searchId: string;
  status: SearchStatus;
  resultCount: number;
  error: string | null;
}

function withTimeout<T>(p: Promise<T>, ms: number, name: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<never>((_, rej) => {
      t = setTimeout(() => rej(new Error(`${name} took longer than ${Math.round(ms / 1000)} seconds`)), ms);
    }),
  ]);
}

function plainError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  // Provider and fetch errors are already written for people; anything else gets a generic line.
  return /^[A-Z].{5,200}$/.test(msg) ? msg : "The source returned an error.";
}

export async function runSearch(ctx: Ctx, module: ModuleId, raw: Raw, deps: SearchDeps = {}): Promise<SearchOutcome> {
  assertCan(ctx.actor, "record.write");
  const def = moduleDef(module);
  const parsed = def.querySchema.safeParse(raw);
  if (!parsed.success) throw new SearchInputError(`Please check the search form — ${firstIssue(parsed.error)}`);
  const query = parsed.data as Record<string, unknown> & { mode: DataMode; simulate?: string };
  if (query.mode === "live") query.simulate = "none"; // simulations exist only in demo mode
  const now = deps.now ?? new Date();
  const started = new Date().toISOString();

  if (!(await reserve(ctx, minuteBucket("search", now), LIMITS.searchesPerMinute())))
    throw new UsageLimitError("That's a lot of searches in a minute — please wait a moment and try again.");

  const searchId = randomUUID();
  const mode = query.mode;
  const record = async (status: SearchStatus, runs: ProviderRun[], warnings: string[], error: string | null, count: number) => {
    await ctx.db.insert(oppSearches).values({
      id: searchId,
      workspaceId: ctx.workspaceId,
      module,
      mode,
      query,
      summary: def.describeQuery(query),
      status,
      providers: runs,
      warnings,
      error,
      resultCount: count,
      actor: actorLabel(ctx.actor),
      startedAt: started,
      finishedAt: new Date().toISOString(),
    });
    await logHistory(ctx, {
      entityType: "opp_search",
      entityId: searchId,
      event: `search.${status}`,
      reason: `${module} ${mode} search: ${count} result${count === 1 ? "" : "s"}${error ? ` — ${error}` : ""}`,
      detail: { module, mode, providers: runs.map((r) => ({ provider: r.provider, ok: r.ok, count: r.count })) },
    });
    return { searchId, status, resultCount: count, error };
  };

  let providers = deps.providers ?? providersFor(module, mode);
  if (mode === "live") {
    if (!deps.providers) {
      const avail = liveAvailability(module);
      if (!avail.ok) return record("failed", [], [], `Live search isn't available: ${avail.reason} No demo data was used.`, 0);
    }
    providers = providers.filter((p) => p.available().ok);
    if (!(await reserve(ctx, dayBucket("live", now), LIMITS.liveSearchesPerDay())))
      return record("failed", [], [], "Today's limit for live searches has been reached. No demo data was used.", 0);
  }
  if (!providers.length) return record("failed", [], [], "No data source is set up for this search.", 0);

  const runs: ProviderRun[] = [];
  const found: NormalizedItem[] = [];
  const warnings: string[] = [];
  await Promise.all(
    providers.map(async (p) => {
      const t0 = Date.now();
      const io: ProviderIO = {
        now,
        getJson: (url) => (deps.getJson ? deps.getJson(url, p.allowHosts ?? []) : safeGetJson(url, { allowHosts: p.allowHosts ?? [] })),
        cache: {
          get: async (key, maxAgeMs) => (p.cacheTtlMs ? ((await readCache<unknown>(ctx.db, key, Math.min(maxAgeMs, p.cacheTtlMs)))?.value ?? null) : null),
          set: async (key, value) => {
            if (p.cacheTtlMs) await writeCache(ctx.db, key, value);
          },
        },
        // Storing notices needs the same permission from the source's terms as caching pages.
        ...(mode === "live" && module === "tenders" && p.cacheTtlMs ? { index: tenderIndex(ctx.db, p.id, now) } : {}),
        ...(mode === "live" ? { market: marketSource(ctx.db) } : {}),
      };
      try {
        const res = await withTimeout(p.search(query, io), deps.providerTimeoutMs ?? 45_000, p.name);
        // Demo/live separation: a provider may only hand back records of its own mode, matching the search.
        const ok = res.items.filter((it) => it.mode === mode && it.module === module);
        if (ok.length !== res.items.length) warnings.push(`${p.name}: ${res.items.length - ok.length} record(s) of the wrong kind were dropped.`);
        found.push(...ok);
        runs.push({ provider: p.id, name: p.name, ok: true, count: ok.length, warnings: res.warnings, cached: res.cached, ms: Date.now() - t0, coverage: res.coverage, scope: p.coverage?.() });
        warnings.push(...res.warnings.map((w) => `${p.name}: ${w}`));
      } catch (e) {
        runs.push({ provider: p.id, name: p.name, ok: false, count: 0, error: plainError(e), ms: Date.now() - t0, scope: p.coverage?.() });
      }
    }),
  );
  runs.sort((a, b) => providers.findIndex((p) => p.id === a.provider) - providers.findIndex((p) => p.id === b.provider));

  const failed = runs.filter((r) => !r.ok);
  if (failed.length === runs.length) {
    return record("failed", runs, warnings, `No source answered: ${failed.map((f) => `${f.name} — ${f.error}`).join("; ")}${mode === "live" ? " No demo data was used." : ""}`, 0);
  }

  const profile = await getProfile(ctx);
  const rankCtx = { now, profile };
  const items = (await withStored(ctx, module, mode, dedupe(found))).filter((it) => def.keep(it, query, rankCtx));
  const matches = def.rank(items, query, rankCtx);
  const all = items.map((item, i) => ({ item, match: matches[i] })).sort(byScore);
  const ranked = all.slice(0, MAX_RESULTS);
  if (all.length > ranked.length) warnings.push(`${all.length.toLocaleString("en-GB")} records matched; the best ${MAX_RESULTS} are shown. Add keywords or filters to narrow it down.`);

  const ids = await storeItems(ctx, ranked, searchId);
  if (mode === "live") await pruneCache(ctx.db).catch(() => {});
  const status: SearchStatus = failed.length || all.length > ranked.length || runs.some((r) => r.warnings?.length) ? "partial" : "complete";
  const out = await record(status, runs, warnings, null, ranked.length);
  if (ranked.length) {
    const rows = ranked.map((r, i) => ({ workspaceId: ctx.workspaceId, searchId, itemId: ids.get(r.item.key)!, rank: i + 1, match: r.match as unknown as Record<string, unknown> }));
    for (const chunk of chunkRows(rows)) await ctx.db.insert(oppResults).values(chunk);
  }
  return out;
}

/** Fill what this search didn't return from what is already stored about the same records. */
async function withStored(ctx: Ctx, module: ModuleId, mode: DataMode, items: NormalizedItem[]): Promise<NormalizedItem[]> {
  if (!items.length) return items;
  const rows = await ctx.db
    .select({
      dedupKey: oppItems.dedupKey,
      provider: oppItems.provider,
      title: oppItems.title,
      subtitle: oppItems.subtitle,
      sourceUrl: oppItems.sourceUrl,
      publishedAt: oppItems.publishedAt,
      fields: oppItems.fields,
      links: oppItems.links,
    })
    .from(oppItems)
    .where(
      and(
        eq(oppItems.workspaceId, ctx.workspaceId),
        eq(oppItems.module, module),
        eq(oppItems.mode, mode),
        // The whole list as one bound value (D1 allows 100 per query).
        sql`${oppItems.dedupKey} in (select value from json_each(${JSON.stringify(items.map((i) => i.key))}))`,
      ),
    );
  const stored = new Map(rows.map((r) => [r.dedupKey, r]));
  return items.map((it) => {
    const old = stored.get(it.key);
    return old ? mergeOlder(it, { ...old, fields: old.fields as unknown as Fields, links: old.links as Link[] }) : it;
  });
}

/** Upsert items by (workspace, module, mode, dedup key); keeps the user's saved state, status and notes. */
async function storeItems(ctx: Ctx, ranked: { item: NormalizedItem; match: MatchResult }[], searchId: string | null): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const nowIso = new Date().toISOString();
  const values = ranked.map(({ item, match }) => ({
          id: randomUUID(),
          workspaceId: ctx.workspaceId,
          module: item.module,
          mode: item.mode,
          dedupKey: item.key,
          provider: item.provider,
          title: item.title.slice(0, 500),
          subtitle: item.subtitle,
          sourceUrl: item.sourceUrl,
          retrievedAt: item.retrievedAt,
          publishedAt: item.publishedAt,
          fields: item.fields as unknown as Record<string, unknown>,
          links: item.links,
          lastMatch: match as unknown as Record<string, unknown>,
    lastSearchId: searchId,
  }));
  // One value in the update clause (updatedAt) also counts towards D1's bound-value limit.
  for (const chunk of chunkRows(values, 1)) {
    const rows = await ctx.db
      .insert(oppItems)
      .values(chunk)
      .onConflictDoUpdate({
        target: [oppItems.workspaceId, oppItems.module, oppItems.mode, oppItems.dedupKey],
        set: {
          provider: sql`excluded.provider`,
          title: sql`excluded.title`,
          subtitle: sql`excluded.subtitle`,
          sourceUrl: sql`excluded.source_url`,
          retrievedAt: sql`excluded.retrieved_at`,
          publishedAt: sql`excluded.published_at`,
          fields: sql`excluded.fields`,
          links: sql`excluded.links`,
          lastMatch: sql`excluded.last_match`,
          lastSearchId: sql`excluded.last_search_id`,
          updatedAt: nowIso,
        },
      })
      .returning({ id: oppItems.id, dedupKey: oppItems.dedupKey });
    for (const r of rows) ids.set(r.dedupKey, r.id);
  }
  return ids;
}

/** Keep one public record in this workspace (e.g. a notice opened from a watch) and return its id. */
export async function keepItem(ctx: Ctx, item: NormalizedItem, match: MatchResult): Promise<string> {
  assertCan(ctx.actor, "record.write");
  const [full] = await withStored(ctx, item.module, item.mode, [item]);
  return (await storeItems(ctx, [{ item: full, match }], null)).get(item.key)!;
}

export async function getSearch(ctx: Ctx, id: string): Promise<OppSearchRow | null> {
  const [row] = await ctx.db
    .select()
    .from(oppSearches)
    .where(and(eq(oppSearches.workspaceId, ctx.workspaceId), eq(oppSearches.id, id)))
    .limit(1);
  return row ?? null;
}

export async function recentSearches(ctx: Ctx, module?: ModuleId, limit = 10): Promise<OppSearchRow[]> {
  return ctx.db
    .select()
    .from(oppSearches)
    .where(module ? and(eq(oppSearches.workspaceId, ctx.workspaceId), eq(oppSearches.module, module)) : eq(oppSearches.workspaceId, ctx.workspaceId))
    .orderBy(desc(oppSearches.startedAt))
    .limit(limit);
}
