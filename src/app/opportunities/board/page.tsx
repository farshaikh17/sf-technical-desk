/** Bid board: every saved tender by stage, soonest deadline first, with what to do next. */
import Link from "next/link";
import { statusAction } from "../actions";
import { copyFor } from "@/brand/copy";
import { AutoSubmitSelect } from "@/components/opportunities/client";
import { DeadlineChip, ReadinessSteps } from "@/components/opportunities/readiness";
import { Banner, EmptyState, ModeChip } from "@/components/opportunities/ui";
import { Flash, type SearchParams } from "@/components/ui";
import { formatCurrencyAmount } from "@/core/opportunities/costing";
import { moduleDef } from "@/core/opportunities/modules";
import { isActive } from "@/core/opportunities/readiness";
import { getBoard, summariseBoard, type BoardEntry } from "@/services/opportunities/board";
import { getCtx } from "@/services/request";

export const dynamic = "force-dynamic";

function Card({ e }: { e: BoardEntry }) {
  const { item, readiness } = e;
  const active = isActive(item.status);
  const href = `/opportunities/tenders/${item.id}`;
  return (
    <li className="op-bid">
      <div className="top">
        <DeadlineChip check={e.check} />
        {(item.mode === "demo" || item.provider === "manual-intake") && <ModeChip mode={item.mode} provider={item.provider} />}
      </div>
      <h3>
        <Link href={href}>{item.title}</Link>
      </h3>
      {item.subtitle && <p className="sub">{item.subtitle}</p>}
      {active && <ReadinessSteps id={item.id} readiness={readiness} />}
      {active &&
        (readiness.next ? (
          <p className="next">
            <span className="muted">Next:</span> <Link href={`${href}/${readiness.next.page}`}>{readiness.next.action}</Link>
          </p>
        ) : (
          <p className="next ready">Ready for you to submit</p>
        ))}
      {!active && e.decision?.reason && <p className="sub">“{e.decision.reason}”</p>}
      <div className="foot">
        <form action={statusAction.bind(null, item.id)}>
          <input type="hidden" name="back" value="/opportunities/board" />
          <AutoSubmitSelect name="status" label={`Stage of ${item.title}`} hideLabel defaultValue={item.status ?? "saved"} options={moduleDef("tenders").statuses.map((s) => ({ value: s.id, label: s.label }))} />
          <noscript>
            <button type="submit" className="small">
              Save
            </button>
          </noscript>
        </form>
        {e.netPrice && <span className="price">{formatCurrencyAmount(e.netPrice.amount, e.netPrice.currency)}</span>}
      </div>
    </li>
  );
}

export default async function BoardPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const entries = await getBoard(ctx);
  const sum = summariseBoard(entries);
  const { mod } = copyFor();
  const statuses = moduleDef("tenders").statuses;
  const of = (id: string) => entries.filter((e) => (e.item.status ?? "saved") === id);
  const dismissed = of("dismissed");
  return (
    <>
      <Flash sp={sp} />
      <div className="op-head">
        <div>
          <h1>Bid board</h1>
          <p className="intro" style={{ margin: 0 }}>
            Every saved tender, soonest deadline first, with what each one still needs.
          </p>
        </div>
        <div className="row">
          <Link className="button small" href="/opportunities/results">
            Bid results
          </Link>
          {sum.active > 0 && (
            <a className="button small" href="/opportunities/board/calendar" download title="A calendar file with the published dates still ahead. Download it again after dates change.">
              Download deadlines (.ics)
            </a>
          )}
          <Link className="button small primary" href="/opportunities/tenders/manual">
            Add tender manually
          </Link>
        </div>
      </div>
      {sum.overdue > 0 && (
        <Banner tone="warn" title={`${sum.overdue} tender${sum.overdue === 1 ? " has" : "s have"} passed the deadline`}>
          <p style={{ margin: 0 }}>Mark each one as submitted, won, not won or dismissed to keep the board accurate.</p>
        </Banner>
      )}
      {entries.length === 0 ? (
        <EmptyState title="No tenders on the board yet" icon="board">
          <p>Save a tender from a search, or add one you received by email or PDF. It appears here with its deadline and next step.</p>
          <p style={{ marginTop: "var(--space-3)" }}>
            <Link className="button primary" href="/opportunities/tenders">
              Search {mod("tenders", "name").toLowerCase()}
            </Link>
          </p>
        </EmptyState>
      ) : (
        <>
          <div className="op-board">
            {statuses
              .filter((s) => s.id !== "dismissed")
              .map((s) => {
                const xs = of(s.id);
                return (
                  <section key={s.id} aria-labelledby={`col-${s.id}`}>
                    <h2 id={`col-${s.id}`}>
                      {s.label} <span className="muted">{xs.length}</span>
                    </h2>
                    {xs.length ? (
                      <ul>
                        {xs.map((e) => (
                          <Card key={e.item.id} e={e} />
                        ))}
                      </ul>
                    ) : (
                      <p className="none">None</p>
                    )}
                  </section>
                );
              })}
          </div>
          {dismissed.length > 0 && (
            <details className="op-dismissed">
              <summary>Dismissed ({dismissed.length})</summary>
              <ul className="op-board-list">
                {dismissed.map((e) => (
                  <Card key={e.item.id} e={e} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </>
  );
}
