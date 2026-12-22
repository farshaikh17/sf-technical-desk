/**
 * The go / no-go decision on a tender: who decided, when and why. Only a person can record one —
 * automated actors (e.g. MCP) can read it but never set it.
 */
import { and, eq } from "drizzle-orm";
import { assertCan } from "@/core/permissions";
import { actorLabel } from "@/core/types";
import { settings } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";
import { getItem, saveItem } from "./items";

export type DecisionValue = "bid" | "no_bid";
export interface BidDecision {
  value: DecisionValue;
  reason: string;
  by: string;
  at: string;
}

const keyFor = (itemId: string) => `opp_decision:${itemId}`;
const mine = (ctx: Ctx, itemId: string) => and(eq(settings.workspaceId, ctx.workspaceId), eq(settings.key, keyFor(itemId)));

export async function getDecision(ctx: Ctx, itemId: string): Promise<BidDecision | null> {
  const [row] = await ctx.db.select({ value: settings.value }).from(settings).where(mine(ctx, itemId)).limit(1);
  return (row?.value as BidDecision | null | undefined) ?? null;
}

/** Record or (with null) reopen the decision, and move the tender to the matching stage of the board. */
export async function setDecision(ctx: Ctx, itemId: string, value: DecisionValue | null, reason = ""): Promise<void> {
  assertCan(ctx.actor, "outreach.record_human_action");
  const item = await getItem(ctx, itemId);
  if (item.module !== "tenders") throw new Error("Only tenders have a go / no-go decision.");
  const text = reason.trim().slice(0, 1000);
  if (value === "no_bid" && !text) throw new Error("Say why you're not bidding, so the team can learn from it later.");
  const prior = await getDecision(ctx, itemId);
  if (value) {
    const decision: BidDecision = { value, reason: text, by: actorLabel(ctx.actor), at: new Date().toISOString() };
    await ctx.db
      .insert(settings)
      .values({ workspaceId: ctx.workspaceId, key: keyFor(itemId), value: decision })
      .onConflictDoUpdate({ target: [settings.workspaceId, settings.key], set: { value: decision, updatedAt: decision.at } });
  } else {
    await ctx.db.delete(settings).where(mine(ctx, itemId));
  }
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: value ? "bid_decision" : "bid_decision_reopened", priorStatus: prior?.value ?? null, newStatus: value, reason: text || item.title });

  // A bid that was submitted keeps its stage whatever is decided afterwards.
  if (["submitted", "won", "lost"].includes(item.status ?? "") && item.savedAt) return;
  const status = value === "bid" ? "preparing" : value === "no_bid" ? "dismissed" : "reviewing";
  if (item.status !== status || !item.savedAt) await saveItem(ctx, itemId, status);
}
