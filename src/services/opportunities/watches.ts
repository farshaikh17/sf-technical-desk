/** Watches: saved tender searches checked against every open notice the background sync has read. */
import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { tenderQuery, tenders } from "@/core/opportunities/modules/tenders";
import { firstIssue } from "@/core/opportunities/query";
import type { NormalizedItem } from "@/core/opportunities/types";
import { assertCan } from "@/core/permissions";
import { liveTenders, oppWatches, type OppWatchRow } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";
import { NotFoundError } from "./items";
import { getProfile } from "./profile";
import { keepItem } from "./search";
import { findMatches, parseWatch, type WatchMatch } from "./watch-matching";

export { refreshWatches, type WatchMatch } from "./watch-matching";

export const MAX_WATCHES = 20;

const mine = (ctx: Ctx, id: string) => and(eq(oppWatches.workspaceId, ctx.workspaceId), eq(oppWatches.id, id));

export async function createWatch(ctx: Ctx, raw: Record<string, unknown>, name = "", now = new Date()): Promise<OppWatchRow> {
  assertCan(ctx.actor, "record.write");
  const parsed = tenderQuery.safeParse({ ...raw, mode: "live", simulate: "none" });
  if (!parsed.success) throw new Error(`Please check the search: ${firstIssue(parsed.error)}`);
  const q = parsed.data;
  if (!q.keywords.length && !q.geography && !q.buyer && q.type === "any") throw new Error("Give the watch at least a keyword, a region or a buyer, or it would match every notice.");
  const existing = await listWatches(ctx);
  if (existing.length >= MAX_WATCHES) throw new Error(`You can keep up to ${MAX_WATCHES} watches. Delete one first.`);
  const query = Object.fromEntries(Object.entries(q).filter(([k, v]) => k !== "mode" && k !== "simulate" && v !== undefined && v !== false && !(Array.isArray(v) && !v.length)));
  if (existing.some((w) => JSON.stringify(w.query) === JSON.stringify(query))) throw new Error("You already watch this search.");
  const [row] = await ctx.db
    .insert(oppWatches)
    .values({ id: randomUUID(), workspaceId: ctx.workspaceId, name: (name.trim() || tenders.describeQuery(q)).slice(0, 120), query, seenUntil: now.toISOString() })
    .returning();
  await logHistory(ctx, { entityType: "opp_watch", entityId: row.id, event: "created", reason: row.name });
  return row;
}

export async function listWatches(ctx: Ctx): Promise<OppWatchRow[]> {
  return ctx.db.select().from(oppWatches).where(eq(oppWatches.workspaceId, ctx.workspaceId)).orderBy(asc(oppWatches.createdAt));
}

export async function getWatch(ctx: Ctx, id: string): Promise<OppWatchRow> {
  const [row] = await ctx.db.select().from(oppWatches).where(mine(ctx, id)).limit(1);
  if (!row) throw new NotFoundError("Watch not found");
  return row;
}

export async function deleteWatch(ctx: Ctx, id: string): Promise<void> {
  assertCan(ctx.actor, "record.write");
  const w = await getWatch(ctx, id);
  await ctx.db.delete(oppWatches).where(mine(ctx, id));
  await logHistory(ctx, { entityType: "opp_watch", entityId: id, event: "deleted", reason: w.name });
}

/** `until` is when the page being marked was read, so notices that arrived since stay new. */
export async function markSeen(ctx: Ctx, id: string, until: Date): Promise<void> {
  assertCan(ctx.actor, "record.write");
  const w = await getWatch(ctx, id);
  const at = new Date(Math.min(until.getTime() || 0, Date.now())).toISOString();
  if (at <= w.seenUntil) return;
  await ctx.db.update(oppWatches).set({ seenUntil: at, newCount: 0, updatedAt: new Date().toISOString() }).where(mine(ctx, id));
}

/** Total of new notices, for the badge. */
export async function newMatchCount(ctx: Ctx): Promise<number> {
  const [r] = await ctx.db.select({ n: sql<number>`coalesce(sum(${oppWatches.newCount}), 0)` }).from(oppWatches).where(eq(oppWatches.workspaceId, ctx.workspaceId));
  return Number(r?.n ?? 0);
}

export async function watchMatches(ctx: Ctx, id: string, now = new Date()): Promise<{ watch: OppWatchRow; matches: WatchMatch[] }> {
  const watch = await getWatch(ctx, id);
  return { watch, matches: await findMatches(ctx.db, watch, await getProfile(ctx), now, false) };
}

/** Open a matching notice in the workspace, where it can be saved and worked on. */
export async function openMatch(ctx: Ctx, watchId: string, key: string): Promise<string> {
  const w = await getWatch(ctx, watchId);
  const [row] = await ctx.db.select({ item: liveTenders.item }).from(liveTenders).where(eq(liveTenders.key, key)).limit(1);
  if (!row) throw new Error("That notice has closed or was withdrawn since this page loaded.");
  const item = row.item as unknown as NormalizedItem;
  const [match] = tenders.rank([item], parseWatch(w.query), { now: new Date(), profile: await getProfile(ctx) });
  return keepItem(ctx, item, match);
}
