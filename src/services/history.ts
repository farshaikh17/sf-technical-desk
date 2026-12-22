import { and, desc, eq, type SQL } from "drizzle-orm";
import { history } from "@/db/schema";
import { actorLabel } from "@/core/types";
import type { Ctx } from "./context";

export interface HistoryEntry {
  entityType: "setting" | "user" | "opportunity" | "opp_list" | "opp_search" | "opp_watch" | "company_record";
  entityId?: string | null;
  event: string;
  priorStatus?: string | null;
  newStatus?: string | null;
  reason?: string | null;
  detail?: Record<string, unknown> | null;
  occurredAt?: string;
}

export async function logHistory(ctx: Ctx, e: HistoryEntry) {
  await ctx.db
    .insert(history)
    .values({
      workspaceId: ctx.workspaceId,
      entityType: e.entityType,
      entityId: e.entityId ?? null,
      event: e.event,
      priorStatus: e.priorStatus ?? null,
      newStatus: e.newStatus ?? null,
      reason: e.reason ?? null,
      detail: e.detail ?? null,
      actor: actorLabel(ctx.actor),
      ...(e.occurredAt ? { occurredAt: e.occurredAt } : {}),
    });
}

export async function listHistory(
  ctx: Ctx,
  opts: { entityType?: string; entityId?: string; event?: string; limit?: number } = {},
) {
  const conds: SQL[] = [eq(history.workspaceId, ctx.workspaceId)];
  if (opts.entityType) conds.push(eq(history.entityType, opts.entityType));
  if (opts.entityId) conds.push(eq(history.entityId, opts.entityId));
  if (opts.event) conds.push(eq(history.event, opts.event));
  return ctx.db
    .select()
    .from(history)
    .where(and(...conds))
    .orderBy(desc(history.id))
    .limit(opts.limit ?? 500);
}
