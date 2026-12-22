/**
 * Sums over published contract awards. Every figure is a plain count or total of what was published:
 * an award without a value is counted, never estimated, and a value shared by several suppliers is
 * never credited to each of them.
 */
import type { ContractAwardRow } from "@/db/schema";

export interface OrgSummary {
  key: string;
  name: string;
  awards: number;
  /** Total in pounds of ordinary contracts. Framework ceilings are left out, and so is a value shared by several suppliers. */
  value: number;
  /** Awards counted in `value`. */
  valued: number;
  /** Different organisations on the other side. */
  partners: string[];
  latest: string;
  place: string | null;
  region: string | null;
  scale: string | null;
  companyNumber: string | null;
  url: string | null;
  rows: ContractAwardRow[];
}

const awardKey = (r: ContractAwardRow) => `${r.ocid}|${r.awardId}`;

/** One row per award (several suppliers can share one). */
export function distinctAwards(rows: ContractAwardRow[]): ContractAwardRow[] {
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(awardKey(r)) && seen.add(awardKey(r)));
}

export function byOrg(rows: ContractAwardRow[], side: "buyer" | "supplier"): OrgSummary[] {
  const groups = new Map<string, ContractAwardRow[]>();
  for (const r of rows) {
    const k = side === "buyer" ? r.buyerKey : r.supplierKey;
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  return [...groups]
    .map(([key, all]) => {
      const own = distinctAwards(all).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
      const pounds = own.filter((r) => r.value !== null && r.currency === "GBP" && !r.framework && (side === "buyer" || r.supplierCount === 1));
      const newest = <K extends keyof ContractAwardRow>(k: K) => own.find((r) => r[k] !== null)?.[k] ?? null;
      return {
        key,
        name: side === "buyer" ? own[0].buyer : own[0].supplier,
        awards: own.length,
        value: pounds.reduce((s, r) => s + r.value!, 0),
        valued: pounds.length,
        partners: [...new Set(all.map((r) => (side === "buyer" ? r.supplier : r.buyer)))],
        latest: own[0].publishedAt,
        place: side === "supplier" ? (newest("supplierPlace") as string | null) : null,
        region: side === "supplier" ? (newest("supplierRegion") as string | null) : (own.find((r) => r.regions.length)?.regions[0] ?? null),
        scale: side === "supplier" ? (newest("supplierScale") as string | null) : null,
        companyNumber: side === "supplier" ? (newest("companyNumber") as string | null) : null,
        url: side === "supplier" ? (newest("supplierUrl") as string | null) : null,
        rows: own,
      };
    })
    .sort((a, b) => b.awards - a.awards || b.value - a.value || a.name.localeCompare(b.name));
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface MarketFigures {
  awards: number;
  buyers: number;
  suppliers: number;
  /** Median of single-supplier awards published in pounds, and how many there are. */
  medianValue: number | null;
  valued: number;
  /** Median number of bids, and how many awards published it. */
  medianBids: number | null;
  withBids: number;
  /** Share of awards whose supplier size was published as small or medium. */
  smeShare: number | null;
}

export function figures(rows: ContractAwardRow[]): MarketFigures {
  const awards = distinctAwards(rows);
  const values = awards.filter((r) => r.value !== null && r.currency === "GBP" && r.supplierCount === 1 && !r.framework).map((r) => r.value!);
  const bids = awards.filter((r) => r.bids !== null && r.bids > 0).map((r) => r.bids!);
  const sized = rows.filter((r) => r.supplierScale);
  return {
    awards: awards.length,
    buyers: new Set(rows.map((r) => r.buyerKey)).size,
    suppliers: new Set(rows.map((r) => r.supplierKey)).size,
    medianValue: median(values),
    valued: values.length,
    medianBids: median(bids),
    withBids: bids.length,
    smeShare: sized.length ? sized.filter((r) => r.supplierScale === "sme").length / sized.length : null,
  };
}

/** What a total leaves out, in words. */
export function leftOut(o: Pick<OrgSummary, "awards" | "valued">): string {
  const n = o.awards - o.valued;
  return n ? `${n} not counted (framework, shared or no value published)` : "";
}

/** £1.2m, £340k, £950. */
export function pounds(n: number | null): string {
  if (n === null) return "Not published";
  const f = (x: number) => x.toLocaleString("en-GB", { maximumFractionDigits: x < 10 ? 1 : 0 });
  if (n >= 999_500_000) return `£${f(n / 1e9)}bn`;
  if (n >= 999_500) return `£${f(n / 1e6)}m`;
  if (n >= 1000) return `£${f(n / 1e3)}k`;
  return `£${f(n)}`;
}

export function awardValue(r: Pick<ContractAwardRow, "value" | "currency" | "supplierCount">): string {
  if (r.value === null) return "Not published";
  const v = r.currency === "GBP" ? pounds(r.value) : `${r.value.toLocaleString("en-GB", { maximumFractionDigits: 0 })} ${r.currency ?? "(currency not stated)"}`;
  return r.supplierCount > 1 ? `${v} shared by ${r.supplierCount} suppliers` : v;
}
