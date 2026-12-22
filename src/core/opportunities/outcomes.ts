/** Win rate and pipeline, counted from what the team recorded. Nothing is predicted. */
export const LOSS_REASONS = [
  ["price", "Price"],
  ["quality", "Quality score"],
  ["experience", "Experience or references"],
  ["compliance", "Missed a requirement"],
  ["capacity", "Capacity or programme"],
  ["cancelled", "Buyer cancelled"],
  ["unknown", "Not told"],
  ["other", "Other"],
] as const;
export type LossReason = (typeof LOSS_REASONS)[number][0];

export interface BidOutcome {
  result: "won" | "lost";
  value: number | null;
  currency: string | null;
  winner: string;
  reason: LossReason | null;
  lesson: string;
  by: string;
  at: string;
}

export interface OutcomeInput {
  buyer: string | null;
  status: string | null;
  decision: "bid" | "no_bid" | null;
  outcome: BidOutcome | null;
  /** Complete net price in one currency, when there is one. */
  price: { amount: number; currency: string } | null;
}

export type Totals = { currency: string; amount: number; count: number }[];

export interface OutcomeStats {
  total: number;
  /** Go / no-go decisions recorded. */
  bid: number;
  noBid: number;
  waiting: number;
  won: number;
  lost: number;
  /** Won out of won and lost; null until one is decided. */
  winRate: number | null;
  wonValue: Totals;
  waitingValue: Totals;
  preparingValue: Totals;
  reasons: { label: string; count: number }[];
  buyers: { buyer: string; won: number; lost: number; waiting: number }[];
}

function totals(xs: ({ amount: number; currency: string } | null)[]): Totals {
  const by = new Map<string, { amount: number; count: number }>();
  for (const x of xs) {
    if (!x) continue;
    const t = by.get(x.currency) ?? { amount: 0, count: 0 };
    by.set(x.currency, { amount: t.amount + x.amount, count: t.count + 1 });
  }
  return [...by].map(([currency, t]) => ({ currency, ...t })).sort((a, b) => b.count - a.count);
}

export function outcomeStats(xs: OutcomeInput[]): OutcomeStats {
  const is = (s: string) => xs.filter((x) => x.status === s);
  const won = is("won");
  const lost = is("lost");
  const waiting = is("submitted");
  // A cancelled tender was not lost to anyone.
  const fair = lost.filter((x) => x.outcome?.reason !== "cancelled").length;
  const reasons = new Map<string, number>();
  for (const x of lost) {
    const label = LOSS_REASONS.find(([id]) => id === x.outcome?.reason)?.[1] ?? "Not recorded";
    reasons.set(label, (reasons.get(label) ?? 0) + 1);
  }
  const buyers = new Map<string, { won: number; lost: number; waiting: number }>();
  for (const [key, list] of [["won", won], ["lost", lost], ["waiting", waiting]] as const)
    for (const x of list) {
      const b = buyers.get(x.buyer ?? "Unknown buyer") ?? { won: 0, lost: 0, waiting: 0 };
      b[key]++;
      buyers.set(x.buyer ?? "Unknown buyer", b);
    }
  return {
    total: xs.length,
    bid: xs.filter((x) => x.decision === "bid").length,
    noBid: xs.filter((x) => x.decision === "no_bid").length,
    waiting: waiting.length,
    won: won.length,
    lost: lost.length,
    winRate: won.length + fair ? won.length / (won.length + fair) : null,
    wonValue: totals(won.map((x) => (x.outcome?.value != null ? { amount: x.outcome.value, currency: x.outcome.currency ?? "GBP" } : x.price))),
    waitingValue: totals(waiting.map((x) => x.price)),
    preparingValue: totals(is("preparing").map((x) => x.price)),
    reasons: [...reasons].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
    buyers: [...buyers].map(([buyer, b]) => ({ buyer, ...b })).sort((a, b) => b.won + b.lost + b.waiting - (a.won + a.lost + a.waiting) || a.buyer.localeCompare(b.buyer)),
  };
}
