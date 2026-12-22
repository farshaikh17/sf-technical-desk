/**
 * Which open notices match a watch, and which of them are new. The background worker loads this file,
 * so it must not import anything that is only for web pages (items.ts, search.ts, request.ts).
 *
 * "New" means first read after the watch was last marked as seen, and published around then or later:
 * when the sync works back through older notices, those don't show up as new.
 */
import { and, desc, eq, gt, inArray, or, sql, type SQL } from "drizzle-orm";
import { dedupe } from "@/core/opportunities/dedup";
import { EMPTY_PROFILE, type CompanyProfile } from "@/core/opportunities/module";
import { tenderQuery, tenders, type TenderQuery } from "@/core/opportunities/modules/tenders";
import { byScore } from "@/core/opportunities/scoring";
import { searchStems } from "@/core/opportunities/text";
import type { MatchResult, NormalizedItem } from "@/core/opportunities/types";
import type { Db } from "@/db/client";
import { liveTenders, oppWatches, type OppWatchRow } from "@/db/schema";
import { FEEDS } from "./sync";

const DAY = 86_400_000;
/** Most notices one watch looks at in detail. */
const MAX_READ = 400;
const OPEN = FEEDS.map((f) => f.id);

export const parseWatch = (raw: unknown): TenderQuery => tenderQuery.parse({ ...(raw as object), mode: "live", simulate: "none" });

export interface WatchMatch {
  item: NormalizedItem;
  match: MatchResult;
  isNew: boolean;
  firstSeenAt: string;
}

const publishedSince = (seenUntil: string) => new Date(Date.parse(seenUntil) - 2 * DAY).toISOString().slice(0, 10);

export async function findMatches(db: Db, w: Pick<OppWatchRow, "query" | "seenUntil">, profile: CompanyProfile, now: Date, onlyNew: boolean): Promise<WatchMatch[]> {
  const q = parseWatch(w.query);
  const since = publishedSince(w.seenUntil);
  const text = sql`lower(${liveTenders.item})`;
  // A first rough selection in the database; the same rules as a search then decide.
  const words = q.keywords.map((p) => and(...searchStems(p).slice(0, 4).map((s) => sql`instr(${text}, ${s}) > 0`)));
  const where: (SQL | undefined)[] = [
    inArray(liveTenders.provider, OPEN),
    gt(liveTenders.expiresAt, now.toISOString()),
    words.length ? or(...words) : undefined,
    onlyNew ? and(gt(liveTenders.firstSeenAt, w.seenUntil), sql`${liveTenders.publishedAt} >= ${since}`) : undefined,
  ];
  const rows = await db.select({ item: liveTenders.item, firstSeenAt: liveTenders.firstSeenAt }).from(liveTenders).where(and(...where)).orderBy(desc(liveTenders.publishedAt)).limit(MAX_READ);
  const seen = new Map(rows.map((r) => [(r.item as unknown as NormalizedItem).key, r.firstSeenAt ?? ""]));
  const rank = { now, profile };
  const items = dedupe(rows.map((r) => r.item as unknown as NormalizedItem)).filter((it) => tenders.keep(it, q, rank));
  const scored = tenders.rank(items, q, rank);
  return items
    .map((item, i) => {
      const firstSeenAt = seen.get(item.key) ?? "";
      return { item, match: scored[i], firstSeenAt, isNew: firstSeenAt > w.seenUntil && (item.publishedAt ?? "") >= since };
    })
    .sort((a, b) => Number(b.isNew) - Number(a.isNew) || byScore(a, b));
}

/** Count what is new for each watch. Runs after every sync, for every workspace (or just one). */
export async function refreshWatches(db: Db, now = new Date(), workspaceId?: string): Promise<void> {
  const all = await db.select().from(oppWatches).where(workspaceId ? eq(oppWatches.workspaceId, workspaceId) : undefined);
  for (const w of all) {
    try {
      const n = (await findMatches(db, w, EMPTY_PROFILE, now, true)).length;
      await db.update(oppWatches).set({ newCount: n, checkedAt: now.toISOString() }).where(eq(oppWatches.id, w.id));
    } catch (e) {
      console.warn(`watch ${w.id} skipped:`, e instanceof Error ? e.message : e);
    }
  }
}
