/**
 * Requirements checklist for a saved tender item.
 * A checklist is stored as a JSON array in a dedicated settings key scoped to the workspace
 * and the item. Each entry has an id, text, done flag, and created timestamp.
 *
 * Evidence: checklist items are user_input; they never affect evidence-backed fields.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { assertCan } from "@/core/permissions";
import { settings } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  createdAt: string;
  doneAt?: string;
}

function settingsKey(itemId: string) {
  return `opp_checklist:${itemId}`;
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
  await ctx.db
    .insert(settings)
    .values({ workspaceId: ctx.workspaceId, key: settingsKey(itemId), value: items })
    .onConflictDoUpdate({ target: [settings.workspaceId, settings.key], set: { value: items } });
}

export async function addChecklistItem(ctx: Ctx, itemId: string, text: string): Promise<ChecklistItem> {
  assertCan(ctx.actor, "record.write");
  const t = text.trim().slice(0, 500);
  if (!t) throw new Error("A checklist item cannot be empty.");
  const items = await getChecklist(ctx, itemId);
  const item: ChecklistItem = { id: randomUUID(), text: t, done: false, createdAt: new Date().toISOString() };
  items.push(item);
  await saveChecklist(ctx, itemId, items);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "checklist_item_added", reason: t });
  return item;
}

export async function toggleChecklistItem(ctx: Ctx, itemId: string, checkId: string, done: boolean): Promise<void> {
  assertCan(ctx.actor, "record.write");
  const items = await getChecklist(ctx, itemId);
  const idx = items.findIndex((i) => i.id === checkId);
  if (idx === -1) throw new Error("Checklist item not found.");
  items[idx] = { ...items[idx], done, ...(done ? { doneAt: new Date().toISOString() } : { doneAt: undefined }) };
  await saveChecklist(ctx, itemId, items);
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
    .map((text) => ({ id: randomUUID(), text, done: false, createdAt: now }));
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
