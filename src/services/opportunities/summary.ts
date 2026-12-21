/**
 * Workspace-level Bid Desk KPI summary for the Overview screen.
 * Reads saved tenders and counts manual entries, checklist items, documents, BOQs, and quotes.
 */
import { and, eq, isNotNull, like } from "drizzle-orm";
import { oppItems, settings } from "@/db/schema";
import type { Ctx } from "../context";
import type { ChecklistItem } from "./checklist";
import type { TenderDocument } from "./documents";
import type { SupplierQuote } from "./quotes";
import type { BoqLineItem } from "@/core/opportunities/costing";

export interface BidDeskSummary {
  savedTenders: number;
  manualTenders: number;
  checklistTotal: number;
  checklistMet: number;
  docsTotal: number;
  docsReady: number;
  boqTenders: number;
  boqLines: number;
  quotesCount: number;
}

export async function getBidDeskSummary(ctx: Ctx): Promise<BidDeskSummary> {
  const [savedRows, oppSettings] = await Promise.all([
    ctx.db
      .select({ provider: oppItems.provider })
      .from(oppItems)
      .where(and(eq(oppItems.workspaceId, ctx.workspaceId), eq(oppItems.module, "tenders"), isNotNull(oppItems.savedAt))),
    ctx.db
      .select({ key: settings.key, value: settings.value })
      .from(settings)
      .where(and(eq(settings.workspaceId, ctx.workspaceId), like(settings.key, "opp_%"))),
  ]);

  let checklistTotal = 0;
  let checklistMet = 0;
  let docsTotal = 0;
  let docsReady = 0;
  let boqTenders = 0;
  let boqLines = 0;
  let quotesCount = 0;

  for (const row of oppSettings) {
    if (row.key.startsWith("opp_checklist:") && Array.isArray(row.value)) {
      const items = row.value as ChecklistItem[];
      checklistTotal += items.length;
      checklistMet += items.filter((i) => i.done || i.status === "met" || i.status === "na").length;
    } else if (row.key.startsWith("opp_docs:") && Array.isArray(row.value)) {
      const docs = row.value as TenderDocument[];
      docsTotal += docs.length;
      docsReady += docs.filter((d) => d.status === "ready").length;
    } else if (row.key.startsWith("opp_boq_items:")) {
      const raw = row.value as { items?: BoqLineItem[] } | BoqLineItem[] | null;
      const items = Array.isArray(raw) ? raw : (raw?.items ?? []);
      if (items.length > 0) {
        boqTenders++;
        boqLines += items.length;
      }
    } else if (row.key.startsWith("opp_quotes:") && Array.isArray(row.value)) {
      quotesCount += (row.value as SupplierQuote[]).length;
    }
  }

  return {
    savedTenders: savedRows.length,
    manualTenders: savedRows.filter((r) => r.provider === "manual-intake").length,
    checklistTotal,
    checklistMet,
    docsTotal,
    docsReady,
    boqTenders,
    boqLines,
    quotesCount,
  };
}
