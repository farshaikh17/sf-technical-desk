/** What happened to a submitted bid. Only a person can record it. */
import { and, eq } from "drizzle-orm";
import { LOSS_REASONS, outcomeStats, type BidOutcome, type OutcomeStats } from "@/core/opportunities/outcomes";
import { assertCan } from "@/core/permissions";
import { actorLabel } from "@/core/types";
import { settings } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";
import type { BoardEntry } from "./board";
import { getItem, saveItem } from "./items";

const keyFor = (itemId: string) => `opp_outcome:${itemId}`;

export async function setOutcome(ctx: Ctx, itemId: string, raw: { result: string; value?: number | null; currency?: string; winner?: string; reason?: string; lesson?: string }): Promise<void> {
  assertCan(ctx.actor, "outreach.record_human_action");
  const item = await getItem(ctx, itemId);
  if (item.module !== "tenders") throw new Error("Only tenders have an outcome.");
  if (raw.result !== "won" && raw.result !== "lost") throw new Error("Choose Won or Not won.");
  if (raw.value != null && !(raw.value >= 0)) throw new Error("The contract value can't be negative.");
  const outcome: BidOutcome = {
    result: raw.result,
    value: raw.value ?? null,
    currency: raw.value == null ? null : raw.currency?.trim().toUpperCase().match(/^[A-Z]{3}$/)?.[0] ?? "GBP",
    winner: raw.result === "lost" ? (raw.winner ?? "").trim().slice(0, 200) : "",
    reason: raw.result === "lost" ? (LOSS_REASONS.find(([id]) => id === raw.reason)?.[0] ?? null) : null,
    lesson: (raw.lesson ?? "").trim().slice(0, 2000),
    by: actorLabel(ctx.actor),
    at: new Date().toISOString(),
  };
  await ctx.db
    .insert(settings)
    .values({ workspaceId: ctx.workspaceId, key: keyFor(itemId), value: outcome })
    .onConflictDoUpdate({ target: [settings.workspaceId, settings.key], set: { value: outcome, updatedAt: outcome.at } });
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "bid_outcome", priorStatus: item.status, newStatus: raw.result, reason: outcome.lesson || item.title });
  if (item.status !== raw.result || !item.savedAt) await saveItem(ctx, itemId, raw.result);
}

/** Take back an outcome recorded by mistake: the bid is waiting for a result again. */
export async function clearOutcome(ctx: Ctx, itemId: string): Promise<void> {
  assertCan(ctx.actor, "outreach.record_human_action");
  const item = await getItem(ctx, itemId);
  await ctx.db.delete(settings).where(and(eq(settings.workspaceId, ctx.workspaceId), eq(settings.key, keyFor(itemId))));
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "bid_outcome_cleared", priorStatus: item.status, reason: item.title });
  if (item.status === "won" || item.status === "lost") await saveItem(ctx, itemId, "submitted");
}

export const statsFor = (entries: BoardEntry[]): OutcomeStats =>
  outcomeStats(entries.map((e) => ({ buyer: e.item.subtitle, status: e.item.status, decision: e.decision?.value ?? null, outcome: e.outcome, price: e.netPrice })));
