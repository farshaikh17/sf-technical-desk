/**
 * Pure deterministic BOQ (Bill of Quantities) and Costing calculations.
 *
 * Rules:
 *  - Unpriced items (targetRate === null) stay unpriced — NEVER treated as zero silently.
 *  - No currency conversion: any item whose currency differs from the costing currency is excluded
 *    from numeric totals and reported in `mixedCurrencyItems`.
 *  - Profit is explicitly calculated as markup on total cost so there is no ambiguity vs gross margin.
 */

export interface BoqLineItem {
  id: string;
  section: string;
  itemRef: string;
  description: string;
  unit: string;
  quantity: number;
  /** Unit rate in `currency`, or null if not yet priced. */
  targetRate: number | null;
  currency: string;
  sourceQuoteId?: string | null;
  sourceQuoteSupplier?: string | null;
  notes?: string;
  updatedAt: string;
}

export interface CostingSettings {
  currency: string;
  preliminariesPct: number;
  contingencyPct: number;
  overheadPct: number;
  /** Markup percentage applied on total cost (direct + prelims + contingency + overhead). */
  profitMarkupPct: number;
  taxPct: number;
  notes: string;
}

export const DEFAULT_COSTING_SETTINGS: CostingSettings = {
  currency: "GBP",
  preliminariesPct: 8,
  contingencyPct: 5,
  overheadPct: 6,
  profitMarkupPct: 10,
  taxPct: 20,
  notes: "",
};

export interface CostingSummary {
  currency: string;
  totalLines: number;
  pricedCount: number;
  unpricedCount: number;
  mixedCurrencyCount: number;
  mixedCurrencyItems: { id: string; itemRef: string; currency: string }[];
  isComplete: boolean;
  directCost: number;
  preliminaries: number;
  subtotalBeforeRisk: number;
  contingency: number;
  overhead: number;
  totalCost: number;
  profitMarkup: number;
  netBidPrice: number;
  tax: number;
  grossBidPrice: number;
  warnings: string[];
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const clampPct = (n: number) => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0);

export function lineTotal(item: Pick<BoqLineItem, "quantity" | "targetRate">): number | null {
  if (item.targetRate === null || !Number.isFinite(item.targetRate) || !Number.isFinite(item.quantity)) return null;
  return round2(item.quantity * item.targetRate);
}

export function computeCosting(items: BoqLineItem[], rawSettings: Partial<CostingSettings> = {}): CostingSummary {
  const s: CostingSettings = {
    currency: (rawSettings.currency || DEFAULT_COSTING_SETTINGS.currency).toUpperCase().slice(0, 3),
    preliminariesPct: clampPct(rawSettings.preliminariesPct ?? DEFAULT_COSTING_SETTINGS.preliminariesPct),
    contingencyPct: clampPct(rawSettings.contingencyPct ?? DEFAULT_COSTING_SETTINGS.contingencyPct),
    overheadPct: clampPct(rawSettings.overheadPct ?? DEFAULT_COSTING_SETTINGS.overheadPct),
    profitMarkupPct: clampPct(rawSettings.profitMarkupPct ?? DEFAULT_COSTING_SETTINGS.profitMarkupPct),
    taxPct: clampPct(rawSettings.taxPct ?? DEFAULT_COSTING_SETTINGS.taxPct),
    notes: rawSettings.notes ?? "",
  };

  let directCost = 0;
  let pricedCount = 0;
  let unpricedCount = 0;
  const mixedCurrencyItems: { id: string; itemRef: string; currency: string }[] = [];

  for (const item of items) {
    const itemCur = (item.currency || s.currency).toUpperCase();
    if (itemCur !== s.currency) {
      mixedCurrencyItems.push({ id: item.id, itemRef: item.itemRef, currency: itemCur });
      continue;
    }
    const total = lineTotal(item);
    if (total === null) {
      unpricedCount++;
    } else {
      pricedCount++;
      directCost += total;
    }
  }

  directCost = round2(directCost);
  const preliminaries = round2(directCost * (s.preliminariesPct / 100));
  const subtotalBeforeRisk = round2(directCost + preliminaries);
  const contingency = round2(subtotalBeforeRisk * (s.contingencyPct / 100));
  const overhead = round2((subtotalBeforeRisk + contingency) * (s.overheadPct / 100));
  const totalCost = round2(subtotalBeforeRisk + contingency + overhead);
  const profitMarkup = round2(totalCost * (s.profitMarkupPct / 100));
  const netBidPrice = round2(totalCost + profitMarkup);
  const tax = round2(netBidPrice * (s.taxPct / 100));
  const grossBidPrice = round2(netBidPrice + tax);

  const warnings: string[] = [];
  if (items.length === 0) warnings.push("No BOQ line items added yet.");
  if (unpricedCount > 0) {
    warnings.push(`${unpricedCount} line item${unpricedCount === 1 ? " is" : "s are"} unpriced and excluded from totals — do not treat this as a final bid figure.`);
  }
  if (mixedCurrencyItems.length > 0) {
    const curs = [...new Set(mixedCurrencyItems.map((i) => i.currency))].join(", ");
    warnings.push(`${mixedCurrencyItems.length} item${mixedCurrencyItems.length === 1 ? "" : "s"} in ${curs} excluded (no currency conversion applied).`);
  }

  return {
    currency: s.currency,
    totalLines: items.length,
    pricedCount,
    unpricedCount,
    mixedCurrencyCount: mixedCurrencyItems.length,
    mixedCurrencyItems,
    isComplete: items.length > 0 && unpricedCount === 0 && mixedCurrencyItems.length === 0,
    directCost,
    preliminaries,
    subtotalBeforeRisk,
    contingency,
    overhead,
    totalCost,
    profitMarkup,
    netBidPrice,
    tax,
    grossBidPrice,
    warnings,
  };
}

export function formatCurrencyAmount(amount: number | null, currency: string): string {
  if (amount === null || !Number.isFinite(amount)) return "Unpriced";
  const cur = (currency || "GBP").toUpperCase();
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency: cur, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${cur} ${amount.toFixed(2)}`;
  }
}

export interface ParsedBoqRow {
  section: string;
  itemRef: string;
  description: string;
  unit: string;
  quantity: number;
  targetRate: number | null;
  currency: string;
  notes: string;
}

/** Minimal RFC-4180 CSV line parser supporting quoted fields and escaped quotes. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/** Parse BOQ CSV text. Accepts headers (case-insensitive): Section, Ref/ItemRef, Description, Unit, Qty/Quantity, Rate/TargetRate, Currency, Notes. */
export function parseBoqCsv(csvText: string, defaultCurrency = "GBP"): { rows: ParsedBoqRow[]; errors: string[] } {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (!lines.length) return { rows: [], errors: ["CSV is empty."] };

  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const idx = (names: string[]) => header.findIndex((h) => names.includes(h));

  const iSec = idx(["section", "trade", "division", "package"]);
  const iRef = idx(["ref", "itemref", "item", "code", "no"]);
  const iDesc = idx(["description", "title", "scope", "itemdescription"]);
  const iUnit = idx(["unit", "uom"]);
  const iQty = idx(["qty", "quantity"]);
  const iRate = idx(["rate", "targetrate", "unitrate", "price"]);
  const iCur = idx(["currency", "cur"]);
  const iNotes = idx(["notes", "note", "remarks"]);

  if (iDesc === -1) {
    return { rows: [], errors: ["CSV header must include a 'Description' column (e.g. Section,Ref,Description,Unit,Qty,Rate,Currency,Notes)."] };
  }

  const rows: ParsedBoqRow[] = [];
  const errors: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const description = cols[iDesc] ?? "";
    if (!description) continue;

    const rawQty = iQty >= 0 ? (cols[iQty] ?? "").replace(/,/g, "") : "1";
    const quantity = rawQty === "" ? 1 : Number(rawQty);
    if (!Number.isFinite(quantity) || quantity < 0) {
      errors.push(`Row ${i + 1}: invalid quantity "${cols[iQty] ?? ""}"`);
      continue;
    }

    const rawRate = iRate >= 0 ? (cols[iRate] ?? "").replace(/[£€$,\s]/g, "") : "";
    let targetRate: number | null = null;
    if (rawRate !== "") {
      const n = Number(rawRate);
      if (!Number.isFinite(n) || n < 0) {
        errors.push(`Row ${i + 1}: invalid rate "${cols[iRate] ?? ""}"`);
        continue;
      }
      targetRate = round2(n);
    }

    const currency = (iCur >= 0 && cols[iCur] ? cols[iCur] : defaultCurrency).toUpperCase().slice(0, 3);
    rows.push({
      section: (iSec >= 0 && cols[iSec] ? cols[iSec] : "General").slice(0, 120),
      itemRef: (iRef >= 0 && cols[iRef] ? cols[iRef] : `B-${String(i).padStart(2, "0")}`).slice(0, 40),
      description: description.slice(0, 500),
      unit: (iUnit >= 0 && cols[iUnit] ? cols[iUnit] : "item").slice(0, 24),
      quantity,
      targetRate,
      currency,
      notes: (iNotes >= 0 ? cols[iNotes] ?? "" : "").slice(0, 500),
    });
  }

  return { rows, errors };
}

/** Convert BOQ items into formula-safe CSV rows for export. */
export function boqToCsvRows(items: BoqLineItem[]): Record<string, unknown>[] {
  return items.map((it) => {
    const total = lineTotal(it);
    return {
      Section: it.section,
      Ref: it.itemRef,
      Description: it.description,
      Unit: it.unit,
      Qty: it.quantity,
      Currency: it.currency,
      "Target Rate": it.targetRate ?? "",
      "Line Total": total ?? "Unpriced",
      "Quote Source": it.sourceQuoteSupplier ?? "",
      Notes: it.notes ?? "",
    };
  });
}
