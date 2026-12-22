/**
 * Bid readiness: four plain steps between "we found it" and "we can submit it", worked out from what
 * the team has recorded. No percentages and no predictions — each step is done, in progress, blocked
 * or not started, with the reason. The app never decides to bid; a person records that.
 */
export type StepState = "done" | "progress" | "blocked" | "todo";
export type StepKey = "decision" | "requirements" | "documents" | "pricing";

export interface ReadinessStep {
  key: StepKey;
  label: string;
  state: StepState;
  detail: string;
  /** What to do next, or null when the step is done. */
  action: string | null;
  /** Page under the tender where it is done. */
  page: "summary" | "checklist" | "documents" | "boq" | "quotes";
}

export interface ReadinessInput {
  decision: "bid" | "no_bid" | null;
  requirements: ("pending" | "met" | "missing" | "na")[];
  documents: ("needed" | "received" | "reviewed" | "drafted" | "ready")[];
  pricing: { lines: number; unpriced: number; otherCurrency: number; sample: boolean };
  quotes: { status: string; validUntil: string | null }[];
  /** YYYY-MM-DD */
  today: string;
}

export interface Readiness {
  steps: ReadinessStep[];
  doneCount: number;
  ready: boolean;
  /** The first thing standing in the way, or null when there is nothing left to prepare. */
  next: ReadinessStep | null;
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function requirements(xs: ReadinessInput["requirements"]): Omit<ReadinessStep, "key" | "label" | "page"> {
  if (!xs.length) return { state: "todo", detail: "No requirements listed yet", action: "List the requirements" };
  const missing = xs.filter((x) => x === "missing").length;
  const pending = xs.filter((x) => x === "pending").length;
  const met = xs.length - missing - pending;
  if (missing) return { state: "blocked", detail: `${n(missing, "gap")} · ${met} of ${xs.length} met`, action: `Resolve ${n(missing, "missing requirement")}` };
  if (pending) return { state: met ? "progress" : "todo", detail: `${met} of ${xs.length} met`, action: `Check ${n(pending, "requirement")}` };
  return { state: "done", detail: `All ${xs.length} met or not applicable`, action: null };
}

function documents(xs: ReadinessInput["documents"]): Omit<ReadinessStep, "key" | "label" | "page"> {
  if (!xs.length) return { state: "todo", detail: "No documents tracked yet", action: "List the tender documents" };
  const ready = xs.filter((x) => x === "ready").length;
  const needed = xs.filter((x) => x === "needed").length;
  if (ready === xs.length) return { state: "done", detail: `All ${xs.length} ready`, action: null };
  return {
    state: needed === xs.length ? "todo" : "progress",
    detail: `${ready} of ${xs.length} ready${needed ? ` · ${needed} still needed` : ""}`,
    action: needed ? `Get ${n(needed, "document")}` : `Finish ${n(xs.length - ready, "document")}`,
  };
}

function pricing(p: ReadinessInput["pricing"], quotes: ReadinessInput["quotes"], today: string): Omit<ReadinessStep, "key" | "label"> {
  const page = "boq" as const;
  if (!p.lines) return { state: "todo", detail: "No BOQ lines yet", action: "Price the work", page };
  if (p.sample) return { state: "blocked", detail: "Still using the sample BOQ", action: "Replace the sample BOQ", page };
  if (p.unpriced || p.otherCurrency) {
    const open = [p.unpriced ? `${n(p.unpriced, "line")} unpriced` : "", p.otherCurrency ? `${p.otherCurrency} in another currency` : ""].filter(Boolean).join(" · ");
    return { state: "progress", detail: open, action: p.unpriced ? `Price ${n(p.unpriced, "line")}` : `Fix ${n(p.otherCurrency, "line")} in another currency`, page };
  }
  const expired = quotes.filter((q) => q.status === "selected" && q.validUntil && q.validUntil < today).length;
  if (expired) return { state: "blocked", detail: `${n(expired, "selected quote")} expired`, action: `Renew ${n(expired, "expired quote")}`, page: "quotes" };
  return { state: "done", detail: `All ${n(p.lines, "line")} priced`, action: null, page };
}

export function assessReadiness(i: ReadinessInput): Readiness {
  const steps: ReadinessStep[] = [
    {
      key: "decision",
      label: "Go / no-go",
      page: "summary",
      ...(i.decision === "bid"
        ? { state: "done" as const, detail: "Decided to bid", action: null }
        : i.decision === "no_bid"
          ? { state: "blocked" as const, detail: "Decided not to bid", action: "Reopen the decision to continue" }
          : { state: "todo" as const, detail: "Not decided yet", action: "Decide whether to bid" }),
    },
    { key: "requirements", label: "Requirements", page: "checklist", ...requirements(i.requirements) },
    { key: "documents", label: "Documents", page: "documents", ...documents(i.documents) },
    { key: "pricing", label: "Pricing", ...pricing(i.pricing, i.quotes, i.today) },
  ];
  const doneCount = steps.filter((s) => s.state === "done").length;
  return { steps, doneCount, ready: doneCount === steps.length, next: steps.find((s) => s.state !== "done") ?? null };
}

/** Statuses where the team still has something to do before the deadline. */
export const ACTIVE_STATUSES = ["saved", "reviewing", "preparing"] as const;
export const isActive = (status: string | null) => (ACTIVE_STATUSES as readonly string[]).includes(status ?? "saved");
