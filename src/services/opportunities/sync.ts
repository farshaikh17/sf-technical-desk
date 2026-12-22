/**
 * Background reading of public notices. Runs on a schedule (worker.ts) or when a person presses
 * "Sync now", and keeps three things up to date for everyone in the deployment:
 *
 *   live_tenders      still-open notices, so searches are quick and cover more than a few days
 *   contract_awards   who won what, the basis for suppliers, frameworks and market pages
 *   notice_processes  the newest stage of each process, so an old notice never revives a finished tender
 *
 * Each source is read in slices of time. First everything since the last run, oldest first; then one
 * slice further back, until the history is long enough. A slice counts only once all its pages are
 * read and stored, so "covered from … to …" is always true, and a run that stops halfway loses nothing.
 */
import { eq, inArray, lt, sql } from "drizzle-orm";
import { itemKey, mergeOlder } from "@/core/opportunities/dedup";
import type { NormalizedItem } from "@/core/opportunities/types";
import type { Db } from "@/db/client";
import { contractAwards, liveTenders, noticeProcesses, sourceSync, type ContractAwardRow, type SourceSyncRow } from "@/db/schema";
import { CF_HOST, CF_ID, CONTRACTS_FINDER, contractsFinder, contractsFinderUrl } from "@/sources/opportunities/contracts-finder";
import { BASE, findATender, HOST, ID as FTS_ID, normalizeProcess, Package, Release, TENDER_TAGS, type ReleaseSource, type ReleaseT } from "@/sources/opportunities/find-a-tender";
import { awardsOf } from "@/sources/opportunities/ocds-awards";
import { safeGetJson } from "@/sources/opportunities/safe-fetch";
import { tenderIndex } from "./tender-index";

const MIN = 60_000;
const DAY = 86_400_000;
/** Notices announced but not yet open are kept apart from tenders you can bid for. */
export const PLANNED_ID = "find-a-tender-planned";

const envInt = (name: string, d: number, lo: number, hi: number) => {
  const n = Math.round(Number(process.env[name]));
  return process.env[name] && Number.isFinite(n) && n >= lo && n <= hi ? n : d;
};
/** Days of history the sync works back to. */
export const historyDays = () => envInt("OPP_HISTORY_DAYS", 90, 1, 365);

interface Feed {
  id: string;
  name: string;
  host: string;
  on: () => boolean;
  url: (from: Date, to: Date) => string;
  source?: ReleaseSource;
  awards: boolean;
  days: () => number;
  sliceMinutes: number;
  pagesPerRun: number;
  /** Extra attempts when the service says "slow down". */
  retries: number;
}

export const FEEDS: readonly Feed[] = [
  {
    id: FTS_ID,
    name: findATender.name,
    host: HOST,
    on: () => findATender.available().ok,
    url: (from, to) => `${BASE}?${new URLSearchParams({ limit: "100", updatedFrom: from.toISOString().slice(0, 19), updatedTo: to.toISOString().slice(0, 19) })}`,
    awards: true,
    days: historyDays,
    sliceMinutes: 12 * 60,
    pagesPerRun: 12,
    retries: 2,
  },
  {
    id: CF_ID,
    name: contractsFinder.name,
    host: CF_HOST,
    on: () => contractsFinder.available().ok,
    url: contractsFinderUrl,
    source: CONTRACTS_FINDER,
    awards: false,
    days: () => Math.min(30, historyDays()),
    sliceMinutes: 24 * 60,
    pagesPerRun: 3,
    retries: 0,
  },
];

const MAX_SLICES = 4;
const MIN_SLICE = 30;

export interface SyncDeps {
  now?: Date;
  getJson?: (url: string, allowHosts: readonly string[]) => Promise<unknown>;
  feeds?: readonly Feed[];
}

export interface SyncResult {
  provider: string;
  name: string;
  ok: boolean;
  /** Another run was already reading this source. */
  busy?: boolean;
  releases: number;
  awards: number;
  open: number;
  error: string | null;
}

const time = (r: { date?: string | null }) => Date.parse(r.date ?? "") || 0;
const tagged = (r: ReleaseT, re: RegExp) => (r.tag ?? []).some((t) => re.test(t));
const stageOf = (r: ReleaseT) => ((r.tag ?? []).some((t) => TENDER_TAGS.has(t)) ? "tender" : tagged(r, /^planning/) ? "planning" : tagged(r, /award|contract/i) ? "award" : "other");

/** All pages of one slice, or null when it needs more pages than allowed. */
async function readSlice(feed: Feed, from: Date, to: Date, maxPages: number, get: (url: string) => Promise<unknown>) {
  const releases: unknown[] = [];
  let url: string | undefined = feed.url(from, to);
  let pages = 0;
  while (url) {
    if (pages >= maxPages) return { releases: null, pages };
    const pkg = Package.safeParse(await get(url));
    if (!pkg.success) throw new Error(`${feed.name} sent data in an unexpected format.`);
    releases.push(...pkg.data.releases);
    pages++;
    const next: string | undefined = pkg.data.links?.next ?? undefined;
    url = next && next !== url && pkg.data.releases.length && next.startsWith(`https://${feed.host}/`) ? next : undefined;
  }
  return { releases, pages };
}

/** Send rows as one bound JSON value per ~1 MB instead of thousands of bound values. */
async function inJsonBatches(rows: unknown[], run: (json: string) => Promise<unknown>) {
  let batch: string[] = [];
  let size = 0;
  for (const r of rows) {
    const j = JSON.stringify(r);
    if (batch.length && size + j.length > 600_000) {
      await run(`[${batch.join(",")}]`);
      batch = [];
      size = 0;
    }
    batch.push(j);
    size += j.length;
  }
  if (batch.length) await run(`[${batch.join(",")}]`);
}

/** Newest notice wins; what it leaves out is kept from the others, whatever order they are read in. */
const NULLABLE = ["description", "company_number", "supplier_place", "supplier_region", "supplier_url", "supplier_scale", "value", "currency", "category", "bids", "starts_on", "ends_on"];
const ALWAYS = ["notice_url", "title", "buyer", "buyer_key", "supplier", "supplier_count", "search"];
const COLUMNS: Record<string, keyof ContractAwardRow> = {
  key: "key", provider: "provider", ocid: "ocid", award_id: "awardId", notice_url: "noticeUrl", title: "title", description: "description", buyer: "buyer", buyer_key: "buyerKey",
  supplier: "supplier", supplier_key: "supplierKey", company_number: "companyNumber", supplier_place: "supplierPlace", supplier_region: "supplierRegion", supplier_url: "supplierUrl",
  supplier_scale: "supplierScale", supplier_count: "supplierCount", value: "value", currency: "currency", category: "category", cpv: "cpv", regions: "regions", bids: "bids",
  framework: "framework", starts_on: "startsOn", ends_on: "endsOn", published_at: "publishedAt", search: "search",
};

export async function storeAwards(db: Db, rows: ContractAwardRow[]): Promise<void> {
  // The same award can appear twice in one read: newest last, so it wins.
  const sorted = [...rows].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  const newer = "excluded.published_at >= contract_awards.published_at";
  const set = [
    ...ALWAYS.map((c) => `${c} = case when ${newer} then excluded.${c} else contract_awards.${c} end`),
    ...NULLABLE.map((c) => `${c} = case when ${newer} then coalesce(excluded.${c}, contract_awards.${c}) else coalesce(contract_awards.${c}, excluded.${c}) end`),
    ...["cpv", "regions"].map((c) => `${c} = case when (${newer} and excluded.${c} <> '[]') or contract_awards.${c} = '[]' then excluded.${c} else contract_awards.${c} end`),
    "framework = max(contract_awards.framework, excluded.framework)",
    "published_at = max(contract_awards.published_at, excluded.published_at)",
  ].join(", ");
  const cols = Object.keys(COLUMNS);
  const picks = cols.map((c) => `json_extract(value, '$.${COLUMNS[c]}')`).join(", ");
  await inJsonBatches(sorted, (json) =>
    db.run(sql`insert into ${contractAwards} (${sql.raw(cols.join(", "))}) select ${sql.raw(picks)} from json_each(${json}) where true on conflict (key) do update set ${sql.raw(set)}`),
  );
}

async function applySlice(db: Db, feed: Feed, raw: unknown[], now: Date): Promise<{ awards: number; open: number }> {
  const byProcess = new Map<string, ReleaseT[]>();
  for (const x of raw) {
    const r = Release.safeParse(x);
    if (!r.success) continue;
    const same = byProcess.get(r.data.ocid);
    if (same) same.push(r.data);
    else byProcess.set(r.data.ocid, [r.data]);
  }
  for (const rs of byProcess.values()) rs.sort((a, b) => time(b) - time(a));
  const newest = [...byProcess].map(([ocid, rs]) => ({ ocid, stage: stageOf(rs[0]), releasedAt: new Date(time(rs[0])).toISOString() }));

  // What later notices, already read, say about these processes.
  const later = new Map<string, string>();
  await inJsonBatches(newest.map((n) => n.ocid), async (json) => {
    const rows = await db.select().from(noticeProcesses).where(sql`${noticeProcesses.ocid} in (select value from json_each(${json}))`);
    for (const r of rows) later.set(r.ocid, r.releasedAt);
  });
  const current = newest.filter((n) => !(later.get(n.ocid)! > n.releasedAt));

  const openAs = (stage: string, tags: (r: ReleaseT) => boolean, provider: string) =>
    current
      .filter((n) => n.stage === stage)
      .map((n) => ({ ...normalizeProcess(byProcess.get(n.ocid)!.filter(tags), now, feed.source), provider }))
      .filter((it) => it.fields.noticeStatus?.value !== "cancelled");
  const tenders = openAs("tender", (r) => stageOf(r) === "tender", feed.id);
  const planned = feed.awards ? openAs("planning", (r) => stageOf(r) === "planning", PLANNED_ID) : [];

  const keyOf = (ocid: string) => itemKey("tenders", { id: ocid });
  const stored = new Map<string, NormalizedItem>();
  await inJsonBatches(newest.map((n) => keyOf(n.ocid)), async (json) => {
    const rows = await db.select({ key: liveTenders.key, item: liveTenders.item }).from(liveTenders).where(sql`${liveTenders.key} in (select value from json_each(${json}))`);
    for (const r of rows) stored.set(r.key, r.item as unknown as NormalizedItem);
  });
  const complete = (it: NormalizedItem) => {
    const old = stored.get(it.key);
    return old && old.provider === it.provider ? mergeOlder(it, old) : it;
  };
  const kept = new Set([...tenders, ...planned].map((it) => it.key));
  // Finished processes leave the open list; ones a later notice keeps open stay.
  const gone = current.map((n) => keyOf(n.ocid)).filter((k) => stored.has(k) && !kept.has(k));
  await tenderIndex(db, feed.id, now, true).update(tenders.map(complete), gone);
  if (planned.length) await tenderIndex(db, PLANNED_ID, now, true).update(planned.map(complete), []);

  let awards = 0;
  if (feed.awards) {
    const read = raw.map((x) => awardsOf(x, feed.id, (id) => `https://${HOST}/Notice/${encodeURIComponent(id)}`));
    const rows = read.flatMap((x) => x.rows);
    awards = rows.length;
    await storeAwards(db, rows);
    const cancelled = read.flatMap((x) => x.cancelled);
    if (cancelled.length)
      await db.run(sql`delete from ${contractAwards} where exists (select 1 from json_each(${JSON.stringify(cancelled)}) c
        where json_extract(c.value, '$.ocid') = ${contractAwards.ocid} and json_extract(c.value, '$.awardId') = ${contractAwards.awardId} and json_extract(c.value, '$.at') >= ${contractAwards.publishedAt})`);
  }
  await inJsonBatches(current, (json) =>
    db.run(sql`insert into ${noticeProcesses} (ocid, stage, released_at)
      select json_extract(value, '$.ocid'), json_extract(value, '$.stage'), json_extract(value, '$.releasedAt') from json_each(${json}) where true
      on conflict (ocid) do update set stage = excluded.stage, released_at = excluded.released_at`),
  );
  return { awards, open: tenders.length };
}

async function syncFeed(db: Db, feed: Feed, now: Date, get: (url: string) => Promise<unknown>): Promise<SyncResult> {
  const result: SyncResult = { provider: feed.id, name: feed.name, ok: true, releases: 0, awards: 0, open: 0, error: null };
  const start = new Date(Math.floor(now.getTime() / 1000) * 1000);
  await db.insert(sourceSync).values({ provider: feed.id, coveredFrom: start.toISOString(), coveredTo: start.toISOString(), sliceMinutes: feed.sliceMinutes }).onConflictDoNothing();
  const [state] = await db
    .update(sourceSync)
    .set({ lockedUntil: new Date(now.getTime() + 10 * MIN).toISOString(), lastRunAt: now.toISOString() })
    .where(sql`${sourceSync.provider} = ${feed.id} and (${sourceSync.lockedUntil} is null or ${sourceSync.lockedUntil} < ${now.toISOString()})`)
    .returning();
  if (!state) return { ...result, busy: true };

  let from = new Date(state.coveredFrom);
  let to = new Date(state.coveredTo);
  let minutes = state.sliceMinutes;
  let pages = feed.pagesPerRun;
  const horizon = start.getTime() - feed.days() * DAY;
  try {
    for (let slice = 0; slice < MAX_SLICES && pages > 0; ) {
      const forward = start.getTime() - to.getTime() > MIN;
      if (!forward && from.getTime() <= horizon) break;
      const a = forward ? to : new Date(Math.max(horizon, from.getTime() - minutes * MIN));
      const b = forward ? new Date(Math.min(start.getTime(), to.getTime() + minutes * MIN)) : from;
      const smallest = minutes <= MIN_SLICE;
      const read = await readSlice(feed, a, b, smallest ? 40 : pages, get);
      pages -= read.pages;
      if (!read.releases) {
        // Too much for what is left of this run. Only a slice that filled a whole run needs to be smaller.
        if (slice === 0) {
          minutes = Math.max(MIN_SLICE, Math.floor(minutes / 2));
          await db.update(sourceSync).set({ sliceMinutes: minutes }).where(eq(sourceSync.provider, feed.id));
        }
        break;
      }
      const done = await applySlice(db, feed, read.releases, now);
      if (forward) to = b;
      else from = a;
      result.releases += read.releases.length;
      result.awards += done.awards;
      result.open += done.open;
      await db
        .update(sourceSync)
        .set({ coveredFrom: from.toISOString(), coveredTo: to.toISOString(), releases: sql`${sourceSync.releases} + ${read.releases.length}` })
        .where(eq(sourceSync.provider, feed.id));
      slice++;
    }
    await db.update(sourceSync).set({ lastOkAt: now.toISOString(), lastError: null, lockedUntil: null }).where(eq(sourceSync.provider, feed.id));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    result.ok = false;
    result.error = /^[A-Z].{5,200}$/.test(msg) ? msg : "The source couldn't be read.";
    console.warn(`sync ${feed.id}:`, msg);
    await db.update(sourceSync).set({ lastError: result.error, lockedUntil: null }).where(eq(sourceSync.provider, feed.id));
  }
  return result;
}

/** Read every switched-on source a little further. One source failing never stops the others. */
export async function runSync(db: Db, deps: SyncDeps = {}): Promise<SyncResult[]> {
  const now = deps.now ?? new Date();
  const out: SyncResult[] = [];
  for (const feed of deps.feeds ?? FEEDS) {
    if (!feed.on()) continue;
    const get = (url: string) => (deps.getJson ? deps.getJson(url, [feed.host]) : safeGetJson(url, { allowHosts: [feed.host], retries: feed.retries, timeoutMs: 30_000 }));
    out.push(await syncFeed(db, feed, now, get));
  }
  const old = new Date(now.getTime() - 400 * DAY).toISOString();
  await db.delete(contractAwards).where(lt(contractAwards.publishedAt, old));
  await db.delete(noticeProcesses).where(lt(noticeProcesses.releasedAt, old));
  return out;
}

export async function syncStates(db: Db): Promise<SourceSyncRow[]> {
  return db.select().from(sourceSync).where(inArray(sourceSync.provider, FEEDS.map((f) => f.id)));
}
