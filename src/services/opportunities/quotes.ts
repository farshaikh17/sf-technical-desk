/**
 * Supplier Quotations tracking service.
 * Strictly records quotations received/tracked by the user — NEVER sends RFQs or contacts suppliers.
 * Scoped per workspace in `settings` (`opp_quotes:<itemId>`). Logs every change to `history`.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { assertCan } from "@/core/permissions";
import { settings } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";

export type QuoteStatus = "requested" | "received" | "shortlisted" | "selected" | "declined";

export const QUOTE_STATUSES: { id: QuoteStatus; label: string; tone: "neutral" | "info" | "warn" | "ok" | "bad" }[] = [
  { id: "requested", label: "Requested (by you)", tone: "warn" },
  { id: "received", label: "Received", tone: "info" },
  { id: "shortlisted", label: "Shortlisted", tone: "info" },
  { id: "selected", label: "Selected", tone: "ok" },
  { id: "declined", label: "Declined", tone: "neutral" },
];

export interface SupplierQuote {
  id: string;
  supplierName: string;
  packageTrade: string;
  boqItemId: string | null;
  reference: string;
  currency: string;
  /** Quoted rate per BOQ unit (if linked to a measured item). */
  unitRate: number | null;
  /** Lump-sum or extended total quoted. */
  totalAmount: number | null;
  validUntil: string | null;
  status: QuoteStatus;
  evidenceNote: string;
  createdAt: string;
  updatedAt: string;
}

const keyFor = (itemId: string) => `opp_quotes:${itemId}`;

export async function getQuotes(ctx: Ctx, itemId: string): Promise<SupplierQuote[]> {
  const [row] = await ctx.db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.workspaceId, ctx.workspaceId), eq(settings.key, keyFor(itemId))))
    .limit(1);
  return Array.isArray(row?.value) ? (row.value as SupplierQuote[]) : [];
}

async function saveQuotes(ctx: Ctx, itemId: string, quotes: SupplierQuote[]) {
  const now = new Date().toISOString();
  await ctx.db
    .insert(settings)
    .values({ workspaceId: ctx.workspaceId, key: keyFor(itemId), value: quotes, updatedAt: now })
    .onConflictDoUpdate({
      target: [settings.workspaceId, settings.key],
      set: { value: quotes, updatedAt: now },
    });
}

export async function addQuote(
  ctx: Ctx,
  itemId: string,
  input: {
    supplierName: string;
    packageTrade: string;
    boqItemId?: string | null;
    reference?: string;
    currency?: string;
    unitRate?: number | null;
    totalAmount?: number | null;
    validUntil?: string | null;
    status?: QuoteStatus;
    evidenceNote?: string;
  },
): Promise<SupplierQuote> {
  assertCan(ctx.actor, "record.write");
  const supplierName = input.supplierName.trim().slice(0, 200);
  if (!supplierName) throw new Error("Supplier name is required.");
  const packageTrade = (input.packageTrade.trim() || "General").slice(0, 120);
  const unitRate = input.unitRate === null || input.unitRate === undefined ? null : Number(input.unitRate);
  const totalAmount = input.totalAmount === null || input.totalAmount === undefined ? null : Number(input.totalAmount);
  if (unitRate !== null && (!Number.isFinite(unitRate) || unitRate < 0)) throw new Error("Unit rate must be 0 or greater.");
  if (totalAmount !== null && (!Number.isFinite(totalAmount) || totalAmount < 0)) throw new Error("Total amount must be 0 or greater.");

  const quotes = await getQuotes(ctx, itemId);
  const now = new Date().toISOString();
  const quote: SupplierQuote = {
    id: randomUUID(),
    supplierName,
    packageTrade,
    boqItemId: input.boqItemId?.trim() || null,
    reference: (input.reference ?? "").trim().slice(0, 100),
    currency: (input.currency?.trim() || "GBP").toUpperCase().slice(0, 3),
    unitRate: unitRate === null ? null : Math.round(unitRate * 100) / 100,
    totalAmount: totalAmount === null ? null : Math.round(totalAmount * 100) / 100,
    validUntil: input.validUntil?.trim() || null,
    status: input.status && QUOTE_STATUSES.some((s) => s.id === input.status) ? input.status : "received",
    evidenceNote: (input.evidenceNote ?? "").trim().slice(0, 1000),
    createdAt: now,
    updatedAt: now,
  };
  quotes.push(quote);
  await saveQuotes(ctx, itemId, quotes);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "quote_added", reason: `${supplierName} (${packageTrade})` });
  return quote;
}

export async function updateQuoteStatus(ctx: Ctx, itemId: string, quoteId: string, status: QuoteStatus): Promise<void> {
  assertCan(ctx.actor, "record.write");
  if (!QUOTE_STATUSES.some((s) => s.id === status)) throw new Error("Invalid quote status.");
  const quotes = await getQuotes(ctx, itemId);
  const idx = quotes.findIndex((q) => q.id === quoteId);
  if (idx === -1) throw new Error("Quote not found.");
  quotes[idx] = { ...quotes[idx], status, updatedAt: new Date().toISOString() };
  await saveQuotes(ctx, itemId, quotes);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "quote_status_changed", newStatus: status, reason: quotes[idx].supplierName });
}

export async function deleteQuote(ctx: Ctx, itemId: string, quoteId: string): Promise<void> {
  assertCan(ctx.actor, "record.write");
  const quotes = await getQuotes(ctx, itemId);
  const next = quotes.filter((q) => q.id !== quoteId);
  if (next.length === quotes.length) throw new Error("Quote not found.");
  await saveQuotes(ctx, itemId, next);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "quote_deleted", reason: quoteId });
}

/** Deterministic comparison: find lowest active (received/shortlisted/selected) quote per package/BOQ item in the base currency. */
export function lowestQuoteIds(quotes: SupplierQuote[], baseCurrency: string, now = new Date()): Set<string> {
  const groups = new Map<string, SupplierQuote[]>();
  const todayIso = now.toISOString().slice(0, 10);
  const cur = baseCurrency.toUpperCase();

  for (const q of quotes) {
    if (q.status === "requested" || q.status === "declined") continue;
    if (q.currency.toUpperCase() !== cur) continue;
    if (q.validUntil && q.validUntil < todayIso) continue;
    const figure = q.unitRate ?? q.totalAmount;
    if (figure === null) continue;
    const key = q.boqItemId ? `boq:${q.boqItemId}` : `pkg:${q.packageTrade.toLowerCase()}`;
    const list = groups.get(key) ?? [];
    list.push(q);
    groups.set(key, list);
  }

  const winners = new Set<string>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    let best = list[0];
    let bestVal = best.unitRate ?? best.totalAmount ?? Infinity;
    for (const q of list.slice(1)) {
      const v = q.unitRate ?? q.totalAmount ?? Infinity;
      if (v < bestVal) {
        best = q;
        bestVal = v;
      }
    }
    winners.add(best.id);
  }
  return winners;
}
