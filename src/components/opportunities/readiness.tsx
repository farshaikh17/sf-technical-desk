/** Bid readiness, shared by the board, the overview and the bid summary. Server components. */
import Link from "next/link";
import type { DeadlineCheck } from "@/core/opportunities/dates";
import type { Tone } from "@/core/opportunities/module";
import type { Readiness, StepState } from "@/core/opportunities/readiness";
import { Chip } from "./ui";

const STATE_WORD: Record<StepState, string> = { done: "done", progress: "in progress", blocked: "blocked", todo: "not started" };
const STATE_MARK: Record<StepState, string> = { done: "✓", progress: "…", blocked: "!", todo: "" };

export function deadlineTone(status: DeadlineCheck["status"]): Tone {
  return status === "passed" ? "bad" : status === "open" ? "ok" : "warn";
}

export function DeadlineChip({ check }: { check: DeadlineCheck }) {
  return <Chip tone={deadlineTone(check.status)}>{check.label}</Chip>;
}

/** Four linked steps. The state is written out for screen readers and shown by mark as well as colour. */
export function ReadinessSteps({ id, readiness, detail = false }: { id: string; readiness: Readiness; detail?: boolean }) {
  return (
    <ol className={`op-steps${detail ? " detail" : ""}`} aria-label={`Bid readiness: ${readiness.doneCount} of ${readiness.steps.length} steps done`}>
      {readiness.steps.map((s) => (
        <li key={s.key} className={s.state}>
          <Link href={`/opportunities/tenders/${id}/${s.page}`} title={`${s.label}: ${s.detail}`}>
            <span className="mark" aria-hidden="true">
              {STATE_MARK[s.state]}
            </span>
            <span className="name">
              {s.label}
              <span className="sr-only"> — {STATE_WORD[s.state]}</span>
            </span>
            {detail && <span className="info">{s.detail}</span>}
          </Link>
        </li>
      ))}
    </ol>
  );
}
