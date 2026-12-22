/** Bid results: win rate, reasons and pipeline, counted from what the team recorded. */
import Link from "next/link";
import { DemoBanner, EmptyState } from "@/components/opportunities/ui";
import { BackLink, one, type SearchParams } from "@/components/ui";
import { formatCurrencyAmount } from "@/core/opportunities/costing";
import type { Totals } from "@/core/opportunities/outcomes";
import { getBoard } from "@/services/opportunities/board";
import { statsFor } from "@/services/opportunities/outcome";
import { getCtx } from "@/services/request";

export const dynamic = "force-dynamic";

function Money({ label, totals, count, note }: { label: string; totals: Totals; count: number; note: string }) {
  const priced = totals.reduce((n, t) => n + t.count, 0);
  return (
    <>
      <dt>{label}</dt>
      <dd>
        {totals.length ? totals.map((t) => formatCurrencyAmount(t.amount, t.currency)).join(" + ") : "–"}
        {count > priced && (
          <div className="muted small">
            {count - priced} of {count} {note}
          </div>
        )}
      </dd>
    </>
  );
}

export default async function ResultsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const board = await getBoard(ctx);
  const demos = board.filter((e) => e.item.mode === "demo");
  const demo = one(sp.data) === "demo";
  const entries = demo ? demos : board.filter((e) => e.item.mode !== "demo");
  const s = statsFor(entries);
  const lessons = entries.filter((e) => e.outcome?.lesson).sort((a, b) => b.outcome!.at.localeCompare(a.outcome!.at));
  const most = Math.max(1, ...s.reasons.map((r) => r.count));
  const preparing = entries.filter((e) => e.item.status === "preparing").length;
  return (
    <>
      <BackLink href="/opportunities/board">Bid board</BackLink>
      <div className="op-head">
        <div>
          <h1>Bid results</h1>
          <p className="intro" style={{ margin: 0 }}>
            What you bid for, what you won, and why.
          </p>
        </div>
        {demos.length > 0 && (
          <nav className="op-seg" aria-label="Which tenders to count">
            <Link href="/opportunities/results" aria-current={demo ? undefined : "true"}>
              Real tenders
            </Link>
            <Link href="/opportunities/results?data=demo" aria-current={demo ? "true" : undefined}>
              Demo tenders
            </Link>
          </nav>
        )}
      </div>
      {demo && <DemoBanner />}
      {s.won + s.lost + s.waiting + s.bid + s.noBid === 0 ? (
        <EmptyState title="Nothing to count yet" icon="market">
          <p>Decide on a tender, mark it as submitted, then record the result on its bid summary. The figures here build up from that.</p>
        </EmptyState>
      ) : (
        <>
          <dl className="op-stats">
            {[
              [s.winRate === null ? "–" : `${Math.round(s.winRate * 100)}%`, s.winRate === null ? "Win rate: no result yet" : "Win rate"],
              [String(s.won), "Won"],
              [String(s.lost), "Not won"],
              [String(s.waiting), "Waiting for a result"],
              [`${s.bid} / ${s.noBid}`, "Decided to bid / not to bid"],
            ].map(([n, label]) => (
              <div key={label} className="op-stat">
                <dd className="n">{n}</dd>
                <dt className="t">{label}</dt>
              </div>
            ))}
          </dl>
          <p className="muted small">Win rate is won out of won and not won, leaving out tenders the buyer cancelled.{s.won + s.lost < 10 && s.winRate !== null ? " With this few results, one bid changes it a lot." : ""}</p>
          <div className="op-two">
            <section className="op-panel" aria-labelledby="money-h">
              <h2 id="money-h">Value</h2>
              <dl className="kv num">
                <Money label="Won" totals={s.wonValue} count={s.won} note="have no value recorded" />
                <Money label="Waiting for a result" totals={s.waitingValue} count={s.waiting} note="have no complete price" />
                <Money label="Being prepared" totals={s.preparingValue} count={preparing} note="have no complete price" />
              </dl>
            </section>
            <section className="op-panel" aria-labelledby="why-h">
              <h2 id="why-h">Why bids weren&apos;t won</h2>
              {s.reasons.length ? (
                <ul className="op-rank">
                  {s.reasons.map((r) => (
                    <li key={r.label}>
                      <div className="op-line">
                        <span>{r.label}</span>
                        <span className="num">{r.count}</span>
                      </div>
                      <div className="op-bar" aria-hidden="true">
                        <i style={{ width: `${(r.count / most) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No lost bids recorded.</p>
              )}
            </section>
          </div>
          {s.buyers.length > 0 && (
            <section className="op-section" aria-labelledby="buyers-h">
              <h2 id="buyers-h">By buyer</h2>
              <div className="table-wrap">
                <table>
                  <caption className="sr-only">Results by buyer</caption>
                  <thead>
                    <tr>
                      <th scope="col">Buyer</th>
                      <th scope="col">Won</th>
                      <th scope="col">Not won</th>
                      <th scope="col">Waiting</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.buyers.map((b) => (
                      <tr key={b.buyer}>
                        <td className="wrap">{b.buyer}</td>
                        <td>{b.won}</td>
                        <td>{b.lost}</td>
                        <td>{b.waiting}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {lessons.length > 0 && (
            <section className="op-section" aria-labelledby="lessons-h">
              <h2 id="lessons-h">Feedback and lessons</h2>
              <div className="op-panel">
              <ul className="plain">
                {lessons.map((e) => (
                  <li key={e.item.id}>
                    <Link href={`/opportunities/tenders/${e.item.id}/summary`}>{e.item.title}</Link> <span className="muted small">{e.outcome!.result === "won" ? "Won" : "Not won"}</span>
                    <p style={{ margin: ".2rem 0 0", whiteSpace: "pre-wrap" }}>{e.outcome!.lesson}</p>
                  </li>
                ))}
              </ul>
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}
