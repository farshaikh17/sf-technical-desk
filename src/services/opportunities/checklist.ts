/**
 * Evidence-backed requirements checklist for a tender item.
 * Stored as a JSON array in a dedicated workspace-scoped settings key (`opp_checklist:<itemId>`).
 * Supports both simple done toggles and structured status (pending / met / missing / na) plus
 * an optional evidence reference (certificate ID, document ref, or verbatim note).
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { assertCan } from "@/core/permissions";
import { settings } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";

export type ChecklistStatus = "pending" | "met" | "missing" | "na";

export const CHECKLIST_STATUSES: { id: ChecklistStatus; label: string; tone: "neutral" | "ok" | "bad" | "warn" }[] = [
  { id: "pending", label: "Pending check", tone: "warn" },
  { id: "met", label: "Met", tone: "ok" },
  { id: "missing", label: "Missing / gap", tone: "bad" },
  { id: "na", label: "Not applicable", tone: "neutral" },
];

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  status?: ChecklistStatus;
  evidence?: string;
  createdAt: string;
  doneAt?: string;
}

function settingsKey(itemId: string) {
  return `opp_checklist:${itemId}`;
}

export function effectiveStatus(item: ChecklistItem): ChecklistStatus {
  if (item.status && CHECKLIST_STATUSES.some((s) => s.id === item.status)) return item.status;
  return item.done ? "met" : "pending";
}

export async function getChecklist(ctx: Ctx, itemId: string): Promise<ChecklistItem[]> {
  const [row] = await ctx.db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.workspaceId, ctx.workspaceId), eq(settings.key, settingsKey(itemId))))
    .limit(1);
  if (!row?.value) return [];
  return row.value as ChecklistItem[];
}

async function saveChecklist(ctx: Ctx, itemId: string, items: ChecklistItem[]) {
  const now = new Date().toISOString();
  await ctx.db
    .insert(settings)
    .values({ workspaceId: ctx.workspaceId, key: settingsKey(itemId), value: items, updatedAt: now })
    .onConflictDoUpdate({ target: [settings.workspaceId, settings.key], set: { value: items, updatedAt: now } });
}

export async function addChecklistItem(
  ctx: Ctx,
  itemId: string,
  text: string,
  opts: { status?: ChecklistStatus; evidence?: string } = {},
): Promise<ChecklistItem> {
  assertCan(ctx.actor, "record.write");
  const t = text.trim().slice(0, 500);
  if (!t) throw new Error("A checklist item cannot be empty.");
  const status: ChecklistStatus = opts.status && CHECKLIST_STATUSES.some((s) => s.id === opts.status) ? opts.status : "pending";
  const done = status === "met" || status === "na";
  const now = new Date().toISOString();
  const items = await getChecklist(ctx, itemId);
  const item: ChecklistItem = {
    id: randomUUID(),
    text: t,
    done,
    status,
    ...(opts.evidence?.trim() ? { evidence: opts.evidence.trim().slice(0, 500) } : {}),
    createdAt: now,
    ...(done ? { doneAt: now } : {}),
  };
  items.push(item);
  await saveChecklist(ctx, itemId, items);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "checklist_item_added", reason: t });
  return item;
}

export async function toggleChecklistItem(ctx: Ctx, itemId: string, checkId: string, done: boolean): Promise<void> {
  await updateChecklistItem(ctx, itemId, checkId, { status: done ? "met" : "pending" });
}

export async function updateChecklistItem(
  ctx: Ctx,
  itemId: string,
  checkId: string,
  patch: { status?: ChecklistStatus; evidence?: string },
): Promise<void> {
  assertCan(ctx.actor, "record.write");
  const items = await getChecklist(ctx, itemId);
  const idx = items.findIndex((i) => i.id === checkId);
  if (idx === -1) throw new Error("Checklist item not found.");
  const nextStatus = patch.status && CHECKLIST_STATUSES.some((s) => s.id === patch.status) ? patch.status : effectiveStatus(items[idx]);
  const done = nextStatus === "met" || nextStatus === "na";
  items[idx] = {
    ...items[idx],
    status: nextStatus,
    done,
    ...(patch.evidence !== undefined ? { evidence: patch.evidence.trim().slice(0, 500) } : {}),
    ...(done ? { doneAt: items[idx].doneAt ?? new Date().toISOString() } : { doneAt: undefined }),
  };
  await saveChecklist(ctx, itemId, items);
  await logHistory(ctx, {
    entityType: "opportunity",
    entityId: itemId,
    event: "checklist_item_updated",
    newStatus: nextStatus,
    reason: items[idx].text,
  });
}

export async function deleteChecklistItem(ctx: Ctx, itemId: string, checkId: string): Promise<void> {
  assertCan(ctx.actor, "record.write");
  const items = await getChecklist(ctx, itemId);
  const filtered = items.filter((i) => i.id !== checkId);
  if (filtered.length === items.length) throw new Error("Checklist item not found.");
  await saveChecklist(ctx, itemId, filtered);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "checklist_item_deleted", reason: checkId });
}

/** Bulk import checklist items from eligibility / documents fields (convenience). */
export async function importFromFields(ctx: Ctx, itemId: string, texts: string[]): Promise<number> {
  assertCan(ctx.actor, "record.write");
  const existing = await getChecklist(ctx, itemId);
  const existingTexts = new Set(existing.map((i) => i.text.toLowerCase()));
  const now = new Date().toISOString();
  const newItems: ChecklistItem[] = texts
    .map((t) => t.trim())
    .filter((t) => t && !existingTexts.has(t.toLowerCase()))
    .map((text) => ({ id: randomUUID(), text, done: false, status: "pending" as const, createdAt: now }));
  if (!newItems.length) return 0;
  await saveChecklist(ctx, itemId, [...existing, ...newItems]);
  await logHistory(ctx, {
    entityType: "opportunity",
    entityId: itemId,
    event: "checklist_imported",
    reason: `${newItems.length} items imported from tender fields`,
  });
  return newItems.length;
}
