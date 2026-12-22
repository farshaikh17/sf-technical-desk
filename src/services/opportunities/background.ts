/** One background round: read the sources a little further, then recount what is new for each watch. */
import { assertCan } from "@/core/permissions";
import type { Db } from "@/db/client";
import type { Ctx } from "../context";
import { logHistory } from "../history";
import { runSync, type SyncDeps, type SyncResult } from "./sync";
import { minuteBucket, reserve, UsageLimitError } from "./usage";
import { refreshWatches } from "./watch-matching";

export async function backgroundRound(db: Db, deps: SyncDeps = {}): Promise<SyncResult[]> {
  const results = await runSync(db, deps);
  await refreshWatches(db, deps.now);
  return results;
}

/** The same round, started by a person from the Sources page. */
export async function syncNow(ctx: Ctx, deps: SyncDeps = {}): Promise<string> {
  assertCan(ctx.actor, "outreach.record_human_action");
  if (!(await reserve(ctx, minuteBucket("sync", deps.now ?? new Date()), 1))) throw new UsageLimitError("A sync was started less than a minute ago. Please wait a moment.");
  const results = await backgroundRound(ctx.db, deps);
  if (!results.length) throw new Error("No live source is switched on.");
  const line = results.map((r) => `${r.name}: ${r.busy ? "already being read" : r.ok ? `${r.releases.toLocaleString("en-GB")} notices read` : r.error}`).join(". ");
  await logHistory(ctx, { entityType: "setting", entityId: "sync", event: "sync_started", reason: line });
  if (results.every((r) => !r.ok)) throw new Error(line);
  return line;
}
