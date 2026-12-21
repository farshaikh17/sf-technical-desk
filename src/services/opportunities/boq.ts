/**
 * Bill of Quantities (BOQ) and Costing service.
 * Persists per-tender BOQ line items and costing settings in workspace-scoped `settings` keys.
 * Every mutation logs to the append-only `history` table.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { assertCan } from "@/core/permissions";
import {
  computeCosting,
  DEFAULT_COSTING_SETTINGS,
  parseBoqCsv,
  type BoqLineItem,
  type CostingSettings,
  type CostingSummary,
} from "@/core/opportunities/costing";
import { settings } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";

export interface TenderBoqState {
  items: BoqLineItem[];
  settings: CostingSettings;
  summary: CostingSummary;
  isSampleTemplate: boolean;
}

const itemsKey = (itemId: string) => `opp_boq_items:${itemId}`;
const settingsKey = (itemId: string) => `opp_boq_settings:${itemId}`;

async function readSetting<T>(ctx: Ctx, key: string): Promise<T | null> {
  const [row] = await ctx.db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.workspaceId, ctx.workspaceId), eq(settings.key, key)))
    .limit(1);
  return (row?.value as T | undefined) ?? null;
}

async function writeSetting(ctx: Ctx, key: string, value: unknown) {
  const now = new Date().toISOString();
  await ctx.db
    .insert(settings)
    .values({ workspaceId: ctx.workspaceId, key, value, updatedAt: now })
    .onConflictDoUpdate({
      target: [settings.workspaceId, settings.key],
      set: { value, updatedAt: now },
    });
}

export async function getBoq(ctx: Ctx, itemId: string): Promise<TenderBoqState> {
  const [storedItems, storedSettings] = await Promise.all([
    readSetting<{ items?: BoqLineItem[]; isSampleTemplate?: boolean } | BoqLineItem[]>(ctx, itemsKey(itemId)),
    readSetting<Partial<CostingSettings>>(ctx, settingsKey(itemId)),
  ]);
  const items = Array.isArray(storedItems) ? storedItems : (storedItems?.items ?? []);
  const isSampleTemplate = !Array.isArray(storedItems) && Boolean(storedItems?.isSampleTemplate);
  const cfg: CostingSettings = { ...DEFAULT_COSTING_SETTINGS, ...(storedSettings ?? {}) };
  return { items, settings: cfg, summary: computeCosting(items, cfg), isSampleTemplate };
}

async function saveItems(ctx: Ctx, itemId: string, items: BoqLineItem[], isSampleTemplate = false) {
  await writeSetting(ctx, itemsKey(itemId), { items, isSampleTemplate });
}

export async function addBoqItem(
  ctx: Ctx,
  itemId: string,
  input: {
    section: string;
    itemRef?: string;
    description: string;
    unit?: string;
    quantity: number;
    targetRate: number | null;
    currency?: string;
    notes?: string;
  },
): Promise<BoqLineItem> {
  assertCan(ctx.actor, "record.write");
  const desc = input.description.trim().slice(0, 500);
  if (!desc) throw new Error("BOQ item description is required.");
  if (!Number.isFinite(input.quantity) || input.quantity < 0) throw new Error("Quantity must be 0 or greater.");
  if (input.targetRate !== null && (!Number.isFinite(input.targetRate) || input.targetRate < 0)) {
    throw new Error("Target rate must be blank (unpriced) or 0 or greater.");
  }

  const state = await getBoq(ctx, itemId);
  const nextRef = input.itemRef?.trim() || `B-${String(state.items.length + 1).padStart(2, "0")}`;
  const item: BoqLineItem = {
    id: randomUUID(),
    section: (input.section.trim() || "General").slice(0, 120),
    itemRef: nextRef.slice(0, 40),
    description: desc,
    unit: (input.unit?.trim() || "item").slice(0, 24),
    quantity: input.quantity,
    targetRate: input.targetRate === null ? null : Math.round(input.targetRate * 100) / 100,
    currency: (input.currency?.trim() || state.settings.currency).toUpperCase().slice(0, 3),
    notes: (input.notes ?? "").trim().slice(0, 500),
    updatedAt: new Date().toISOString(),
  };
  await saveItems(ctx, itemId, [...state.items, item], state.isSampleTemplate);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "boq_item_added", reason: `${item.itemRef}: ${desc}` });
  return item;
}

export async function updateBoqItemRate(
  ctx: Ctx,
  itemId: string,
  boqItemId: string,
  targetRate: number | null,
  source?: { quoteId: string | null; supplierName: string | null },
): Promise<void> {
  assertCan(ctx.actor, "record.write");
  if (targetRate !== null && (!Number.isFinite(targetRate) || targetRate < 0)) {
    throw new Error("Rate must be blank (unpriced) or 0 or greater.");
  }
  const state = await getBoq(ctx, itemId);
  const idx = state.items.findIndex((i) => i.id === boqItemId);
  if (idx === -1) throw new Error("BOQ item not found.");
  state.items[idx] = {
    ...state.items[idx],
    targetRate: targetRate === null ? null : Math.round(targetRate * 100) / 100,
    sourceQuoteId: source ? source.quoteId : null,
    sourceQuoteSupplier: source ? source.supplierName : null,
    updatedAt: new Date().toISOString(),
  };
  await saveItems(ctx, itemId, state.items, state.isSampleTemplate);
  await logHistory(ctx, {
    entityType: "opportunity",
    entityId: itemId,
    event: source?.quoteId ? "boq_rate_applied_from_quote" : "boq_rate_updated",
    reason: `${state.items[idx].itemRef} → ${targetRate === null ? "Unpriced" : targetRate}${source?.supplierName ? ` (${source.supplierName})` : ""}`,
  });
}

export async function deleteBoqItem(ctx: Ctx, itemId: string, boqItemId: string): Promise<void> {
  assertCan(ctx.actor, "record.write");
  const state = await getBoq(ctx, itemId);
  const next = state.items.filter((i) => i.id !== boqItemId);
  if (next.length === state.items.length) throw new Error("BOQ item not found.");
  await saveItems(ctx, itemId, next, state.isSampleTemplate);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "boq_item_deleted", reason: boqItemId });
}

export async function saveCostingSettings(ctx: Ctx, itemId: string, patch: Partial<CostingSettings>): Promise<CostingSettings> {
  assertCan(ctx.actor, "record.write");
  const state = await getBoq(ctx, itemId);
  const clamp = (n: number | undefined, fallback: number) =>
    n !== undefined && Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n * 100) / 100)) : fallback;
  const next: CostingSettings = {
    currency: (patch.currency?.trim() || state.settings.currency).toUpperCase().slice(0, 3),
    preliminariesPct: clamp(patch.preliminariesPct, state.settings.preliminariesPct),
    contingencyPct: clamp(patch.contingencyPct, state.settings.contingencyPct),
    overheadPct: clamp(patch.overheadPct, state.settings.overheadPct),
    profitMarkupPct: clamp(patch.profitMarkupPct, state.settings.profitMarkupPct),
    taxPct: clamp(patch.taxPct, state.settings.taxPct),
    notes: (patch.notes ?? state.settings.notes).trim().slice(0, 1000),
  };
  await writeSetting(ctx, settingsKey(itemId), next);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "costing_settings_updated", reason: `Currency ${next.currency}, markup ${next.profitMarkupPct}%` });
  return next;
}

export async function importBoqCsv(ctx: Ctx, itemId: string, csvText: string): Promise<{ added: number; errors: string[] }> {
  assertCan(ctx.actor, "record.write");
  const state = await getBoq(ctx, itemId);
  const parsed = parseBoqCsv(csvText, state.settings.currency);
  if (!parsed.rows.length) return { added: 0, errors: parsed.errors };
  const now = new Date().toISOString();
  const additions: BoqLineItem[] = parsed.rows.map((r) => ({
    id: randomUUID(),
    ...r,
    updatedAt: now,
  }));
  await saveItems(ctx, itemId, [...state.items, ...additions], state.isSampleTemplate);
  await logHistory(ctx, {
    entityType: "opportunity",
    entityId: itemId,
    event: "boq_csv_imported",
    reason: `Imported ${additions.length} BOQ line${additions.length === 1 ? "" : "s"} from CSV`,
  });
  return { added: additions.length, errors: parsed.errors };
}

/** Clearly labelled sample civil/engineering BOQ template so users can demo costing in one click. */
export async function loadSampleEngineeringBoq(ctx: Ctx, itemId: string): Promise<number> {
  assertCan(ctx.actor, "record.write");
  const state = await getBoq(ctx, itemId);
  if (state.items.length > 0) throw new Error("BOQ already has line items. Delete existing items before loading the sample template.");
  const now = new Date().toISOString();
  const cur = state.settings.currency || "GBP";
  const template: BoqLineItem[] = [
    { id: randomUUID(), section: "Site Setup & Prelims", itemRef: "A-01", description: "Mobilisation, site fencing, welfare and traffic management", unit: "lump sum", quantity: 1, targetRate: 18500, currency: cur, notes: "Sample template item — replace with actual tender prelims", updatedAt: now },
    { id: randomUUID(), section: "Earthworks & Drainage", itemRef: "B-01", description: "Excavation and disposal of existing carriageway material", unit: "m3", quantity: 420, targetRate: 38, currency: cur, notes: "Sample template rate", updatedAt: now },
    { id: randomUUID(), section: "Earthworks & Drainage", itemRef: "B-02", description: "Supply & lay highway drainage channels (incl. bedding)", unit: "m", quantity: 650, targetRate: 92, currency: cur, notes: "Sample template rate", updatedAt: now },
    { id: randomUUID(), section: "Surfacing", itemRef: "C-01", description: "Asphalt binder & surface course resurfacing (100mm combined)", unit: "m2", quantity: 3200, targetRate: null, currency: cur, notes: "Left unpriced intentionally — add a supplier quote to price", updatedAt: now },
    { id: randomUUID(), section: "Testing & Handover", itemRef: "D-01", description: "CCTV drainage survey, compaction testing and as-built pack", unit: "lump sum", quantity: 1, targetRate: 6200, currency: cur, notes: "Sample template rate", updatedAt: now },
  ];
  await saveItems(ctx, itemId, template, true);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "boq_sample_loaded", reason: "Loaded 5 sample engineering BOQ template lines" });
  return template.length;
}
