/**
 * Bid board: every saved tender with its deadline, readiness steps and next action. Reads the saved
 * tenders and all their bid-preparation records in two queries, whatever the number of tenders.
 */
import { and, eq, inArray, like } from "drizzle-orm";
import { computeCosting, type BoqLineItem, type CostingSettings } from "@/core/opportunities/costing";
import { checkDeadline, deadlineWindow, type Deadline, type DeadlineCheck } from "@/core/opportunities/dates";
import { valueOf } from "@/core/opportunities/fields";
import type { CalendarEntry } from "@/core/opportunities/ics";
import { deadlineOf } from "@/core/opportunities/modules/tenders";
import { assessReadiness, isActive, type Readiness } from "@/core/opportunities/readiness";
import type { BidOutcome } from "@/core/opportunities/outcomes";
import type { Field } from "@/core/opportunities/types";
import { settings, type OppItemRow } from "@/db/schema";
import type { Ctx } from "../context";
import { effectiveStatus, type ChecklistItem } from "./checklist";
import type { BidDecision } from "./decision";
import type { TenderDocument } from "./documents";
import { getItem, listSaved, toNormalized } from "./items";
import type { SupplierQuote } from "./quotes";

export interface BoardEntry {
  item: OppItemRow;
  deadline: Deadline | null;
  check: DeadlineCheck;
  readiness: Readiness;
  decision: BidDecision | null;
  outcome: BidOutcome | null;
  /** Net bid price, only when every line is priced in one currency and it isn't the sample. */
  netPrice: { amount: number; currency: string } | null;
}

interface Records {
  checklist: ChecklistItem[];
  docs: TenderDocument[];
  boq: { items?: BoqLineItem[]; isSampleTemplate?: boolean } | BoqLineItem[] | null;
  costing: Partial<CostingSettings> | null;
  quotes: SupplierQuote[];
  decision: BidDecision | null;
  outcome: BidOutcome | null;
}

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

const RECORD_KEYS = ["opp_checklist", "opp_docs", "opp_boq_items", "opp_boq_settings", "opp_quotes", "opp_decision", "opp_outcome"] as const;

const recordsOf = (values: Map<string, unknown>, id: string): Records => ({
  checklist: list(values.get(`opp_checklist:${id}`)),
  docs: list(values.get(`opp_docs:${id}`)),
  boq: (values.get(`opp_boq_items:${id}`) as Records["boq"]) ?? null,
  costing: (values.get(`opp_boq_settings:${id}`) as Records["costing"]) ?? null,
  quotes: list(values.get(`opp_quotes:${id}`)),
  decision: (values.get(`opp_decision:${id}`) as BidDecision | undefined) ?? null,
  outcome: (values.get(`opp_outcome:${id}`) as BidOutcome | undefined) ?? null,
});

function entryFor(item: OppItemRow, r: Records, now: Date): BoardEntry {
  const deadline = deadlineOf(toNormalized(item));
  const check = checkDeadline(deadline, now);
  const lines = Array.isArray(r.boq) ? r.boq : (r.boq?.items ?? []);
  const sample = !Array.isArray(r.boq) && Boolean(r.boq?.isSampleTemplate) && lines.length > 0;
  const sum = computeCosting(lines, r.costing ?? {});
  return {
    item,
    deadline,
    check,
    decision: r.decision,
    // The stage may have been changed since: an outcome counts only while it agrees with it.
    outcome: r.outcome?.result === item.status ? r.outcome : null,
    readiness: assessReadiness({
      decision: r.decision?.value ?? null,
      requirements: r.checklist.map(effectiveStatus),
      documents: r.docs.map((d) => d.status),
      pricing: { lines: lines.length, unpriced: sum.unpricedCount, otherCurrency: sum.mixedCurrencyCount, sample },
      quotes: r.quotes,
      today: now.toISOString().slice(0, 10),
    }),
    netPrice: sum.isComplete && !sample ? { amount: sum.netBidPrice, currency: sum.currency } : null,
  };
}

const when = (e: BoardEntry) => (e.deadline && deadlineWindow(e.deadline)?.earliest) ?? Number.POSITIVE_INFINITY;
/** Soonest deadline first; passed and unknown deadlines last. */
const byDeadline = (a: BoardEntry, b: BoardEntry) => {
  const pa = a.check.status === "passed" ? 1 : 0;
  const pb = b.check.status === "passed" ? 1 : 0;
  if (pa !== pb) return pa - pb;
  const wa = when(a);
  const wb = when(b);
  return wa === wb ? a.item.title.localeCompare(b.item.title) : wa - wb;
};

export async function getBoard(ctx: Ctx, now = new Date()): Promise<BoardEntry[]> {
  const [items, rows] = await Promise.all([
    listSaved(ctx, { module: "tenders" }),
    ctx.db
      .select({ key: settings.key, value: settings.value })
      .from(settings)
      .where(and(eq(settings.workspaceId, ctx.workspaceId), like(settings.key, "opp_%:%"))),
  ]);
  const values = new Map(rows.map((r) => [r.key, r.value]));
  return items.map((item) => entryFor(item, recordsOf(values, item.id), now)).sort(byDeadline);
}

/** One tender (saved or not), read the same way as the board. */
export async function getBoardEntry(ctx: Ctx, itemId: string, now = new Date()): Promise<BoardEntry> {
  const item = await getItem(ctx, itemId);
  const rows = await ctx.db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(and(eq(settings.workspaceId, ctx.workspaceId), inArray(settings.key, RECORD_KEYS.map((k) => `${k}:${itemId}`))));
  return entryFor(item, recordsOf(new Map(rows.map((r) => [r.key, r.value])), itemId), now);
}

export interface BoardSummary {
  active: number;
  closingSoon: number;
  blocked: number;
  ready: number;
  submitted: number;
  /** Bids still being worked on whose deadline has passed: they need a final status. */
  overdue: number;
}

export function summariseBoard(entries: BoardEntry[]): BoardSummary {
  const open = entries.filter((e) => isActive(e.item.status) && e.check.status !== "passed");
  return {
    active: open.length,
    closingSoon: open.filter((e) => e.check.status === "closing_soon" || e.check.status === "uncertain").length,
    blocked: open.filter((e) => e.readiness.steps.some((s) => s.state === "blocked")).length,
    ready: open.filter((e) => e.readiness.ready).length,
    submitted: entries.filter((e) => e.item.status === "submitted").length,
    overdue: entries.filter((e) => isActive(e.item.status) && e.check.status === "passed").length,
  };
}

/** Every published date still ahead for active bids, for a calendar app. */
export function calendarEntries(entries: BoardEntry[], origin: string, now = new Date()): CalendarEntry[] {
  const kinds = [
    ["deadline", "Bid due"],
    ["participationDeadline", "Ask to take part"],
    ["clarificationDeadline", "Last day for questions"],
  ] as const;
  return entries
    .filter((e) => isActive(e.item.status))
    .flatMap(({ item }) => {
      const it = toNormalized(item);
      return kinds.flatMap(([key, label]) => {
        const d = valueOf(it.fields[key] as Field<Deadline>);
        if (!d?.date || checkDeadline(d, now).status === "passed") return [];
        return [
          {
            uid: `${item.id}-${key}@opportunity-desk`,
            title: `${item.mode === "demo" ? "[DEMO] " : ""}${label}: ${item.title}`,
            deadline: d,
            description: [item.subtitle, item.sourceUrl ? `Notice: ${item.sourceUrl}` : ""].filter(Boolean).join("\n"),
            url: `${origin}/opportunities/tenders/${item.id}`,
          },
        ];
      });
    });
}
