/**
 * Bid summary: one page a director can read before deciding, and print or save as PDF. Everything on
 * it comes from the notice or from what the team recorded; gaps are shown as gaps.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { decisionAction } from "../../../actions";
import { activeBrand } from "@/brand/brands";
import { fmtWhen } from "@/components/format";
import { PendingButton, PrintButton } from "@/components/opportunities/client";
import { DeadlineChip, ReadinessSteps } from "@/components/opportunities/readiness";
import { TenderBidTabs } from "@/components/opportunities/tender-tabs";
import { Banner, Chip, DemoBanner } from "@/components/opportunities/ui";
import { Flash, one, type SearchParams } from "@/components/ui";
import { formatCurrencyAmount } from "@/core/opportunities/costing";
import { moduleDef } from "@/core/opportunities/modules";
import { NotFoundError, listNotes, toNormalized } from "@/services/opportunities/items";
import { getBoq } from "@/services/opportunities/boq";
import { CHECKLIST_STATUSES, effectiveStatus, getChecklist } from "@/services/opportunities/checklist";
import { DOCUMENT_STATUSES, getDocuments } from "@/services/opportunities/documents";
import { getQuotes } from "@/services/opportunities/quotes";
import { getBoardEntry } from "@/services/opportunities/board";
import { getCtx } from "@/services/request";
import type { MatchResult } from "@/core/opportunities/types";

export const dynamic = "force-dynamic";

const FACTS = ["buyer", "reference", "deadline", "participationDeadline", "clarificationDeadline", "budget", "geography", "contractPeriod", "submissionMethod"];

export default async function SummaryPage({ params, searchParams }: { params: Promise<{ module: string; id: string }>; searchParams: SearchParams }) {
  const { module, id } = await params;
  if (module !== "tenders") notFound();
  const sp = await searchParams;
  const searchId = one(sp.search);
  const ctx = await getCtx();
  let entry;
  try {
    entry = await getBoardEntry(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { item, readiness, decision, check } = entry;
  if (item.module !== "tenders") notFound();
  const [checklist, docs, boq, quotes, notes] = await Promise.all([getChecklist(ctx, id), getDocuments(ctx, id), getBoq(ctx, id), getQuotes(ctx, id), listNotes(ctx, id)]);
  const it = toNormalized(item);
  const def = moduleDef("tenders");
  const match = item.lastMatch as unknown as MatchResult | null;
  const back = `/opportunities/tenders/${id}/summary${searchId ? `?search=${encodeURIComponent(searchId)}` : ""}`;
  const money = (n: number) => formatCurrencyAmount(n, boq.summary.currency);
  const flags = match?.flags ?? [];
  const selected = quotes.filter((q) => q.status === "selected");

  return (
    <article className="op-summary">
      <Flash sp={sp} />
      <p className="small muted no-print" style={{ margin: 0 }}>
        <Link href="/opportunities/board">Bid board</Link> / <span aria-current="page">Bid summary</span>
      </p>
      <p className="print-only small">
        {activeBrand().appName} · Bid summary · {fmtWhen(new Date().toISOString())} · Internal
      </p>
      <div className="op-head" style={{ marginTop: ".35rem" }}>
        <div style={{ minWidth: 0, flex: "1 1 24rem" }}>
          <h1>{item.title}</h1>
          <div className="row" style={{ marginTop: ".35rem" }}>
            {item.subtitle && <span className="muted">{item.subtitle}</span>}
            <DeadlineChip check={check} />
          </div>
        </div>
        <PrintButton />
      </div>
      <div className="no-print">
        <TenderBidTabs
          module="tenders"
          id={id}
          active="summary"
          searchId={searchId}
          counts={{
            checklist: checklist.length ? `${checklist.filter((c) => ["met", "na"].includes(effectiveStatus(c))).length}/${checklist.length}` : undefined,
            docs: docs.length ? `${docs.filter((d) => d.status === "ready").length}/${docs.length}` : undefined,
            boq: boq.items.length ? String(boq.items.length) : undefined,
            quotes: quotes.length ? String(quotes.length) : undefined,
          }}
        />
      </div>
      {item.mode === "demo" && <DemoBanner />}

      <section className="op-panel" aria-labelledby="ready-h">
        <h2 id="ready-h">
          {readiness.ready ? "Ready to submit" : `${readiness.doneCount} of ${readiness.steps.length} steps done`}
        </h2>
        <ReadinessSteps id={id} readiness={readiness} detail />
        {readiness.ready && <p>Everything recorded here is complete. Submit the bid yourself on the buyer&apos;s portal, then mark it as submitted on the board.</p>}
      </section>

      <section className="op-panel" aria-labelledby="decision-h">
        <h2 id="decision-h">Go / no-go</h2>
        {decision ? (
          <>
            <p>
              <Chip tone={decision.value === "bid" ? "ok" : "neutral"}>{decision.value === "bid" ? "Bid" : "No bid"}</Chip> <span className="muted small">Recorded {fmtWhen(decision.at)}</span>
            </p>
            {decision.reason && <p style={{ whiteSpace: "pre-wrap" }}>{decision.reason}</p>}
            <form action={decisionAction.bind(null, id)} className="no-print">
              <input type="hidden" name="back" value={back} />
              <input type="hidden" name="decision" value="reopen" />
              <PendingButton className="small">Reopen decision</PendingButton>
            </form>
          </>
        ) : (
          <>
            <p className="print-only">Not decided yet.</p>
            <form action={decisionAction.bind(null, id)} className="stack no-print">
              <input type="hidden" name="back" value={back} />
              <label>
                Reason <span className="hint">(required for no bid)</span>
                <textarea name="reason" rows={2} maxLength={1000} placeholder="e.g. Strong fit with our drainage work, and the programme suits spring." />
              </label>
              <div className="row">
                <button type="submit" name="decision" value="bid" className="primary">
                  Bid
                </button>
                <button type="submit" name="decision" value="no_bid">
                  No bid
                </button>
                <span className="muted small">Bid moves it to Preparing. No bid moves it to Dismissed.</span>
              </div>
            </form>
          </>
        )}
      </section>

      <div className="op-two">
        <section className="op-panel" aria-labelledby="facts-h">
          <h2 id="facts-h">Key facts</h2>
          <dl className="kv">
            {FACTS.filter((k) => it.fields[k] && (it.fields[k].state !== "unknown" || ["deadline", "budget"].includes(k))).map((k) => (
              <div key={k} style={{ display: "contents" }}>
                <dt>{def.fieldLabels[k]}</dt>
                <dd className={it.fields[k].state === "conflict" ? "op-conflict" : it.fields[k].state === "unknown" ? "op-unknown" : undefined}>{def.formatField(k, it.fields[k])}</dd>
              </div>
            ))}
          </dl>
          {item.sourceUrl && (
            <p className="small" style={{ overflowWrap: "anywhere" }}>
              Notice: <a href={item.sourceUrl} target="_blank" rel="noreferrer noopener">{item.sourceUrl}</a>
            </p>
          )}
        </section>

        <section className="op-panel" aria-labelledby="price-h">
          <h2 id="price-h">Price</h2>
          {boq.items.length ? (
            <>
              {(!boq.summary.isComplete || boq.isSampleTemplate) && (
                <Banner tone="warn" title="Not a final price">
                  <ul>
                    {boq.isSampleTemplate && <li>Based on the sample BOQ, not this tender&apos;s quantities.</li>}
                    {boq.summary.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </Banner>
              )}
              <dl className="kv num">
                <dt>Direct cost</dt>
                <dd>{money(boq.summary.directCost)}</dd>
                <dt>Total cost</dt>
                <dd>{money(boq.summary.totalCost)}</dd>
                <dt>Markup ({boq.settings.profitMarkupPct}%)</dt>
                <dd>{money(boq.summary.profitMarkup)}</dd>
                <dt>
                  <strong>Net bid price</strong>
                </dt>
                <dd>
                  <strong>{money(boq.summary.netBidPrice)}</strong>
                </dd>
                <dt>Including tax ({boq.settings.taxPct}%)</dt>
                <dd>{money(boq.summary.grossBidPrice)}</dd>
              </dl>
            </>
          ) : (
            <p className="muted">Not priced yet.</p>
          )}
          {quotes.length > 0 && (
            <p className="small">
              {quotes.length} supplier quote{quotes.length === 1 ? "" : "s"} recorded{selected.length ? `; selected: ${selected.map((q) => q.supplierName).join(", ")}` : ""}.
            </p>
          )}
        </section>
      </div>

      {(match?.reasons.length || flags.length) ? (
        <div className="op-two">
          <section className="op-panel" aria-labelledby="for-h">
            <h2 id="for-h">Why it fits</h2>
            {match!.reasons.length ? <ul>{match!.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : <p className="muted">No matches with your company profile.</p>}
          </section>
          <section className="op-panel" aria-labelledby="risk-h">
            <h2 id="risk-h">Check first</h2>
            {flags.length ? <ul>{flags.map((r) => <li key={r}>{r}</li>)}</ul> : <p className="muted">Nothing flagged.</p>}
          </section>
        </div>
      ) : null}

      <div className="op-two">
        <section className="op-panel" aria-labelledby="req-h">
          <h2 id="req-h">Requirements</h2>
          {checklist.length ? (
            <ul className="plain">
              {checklist.map((c) => {
                const s = CHECKLIST_STATUSES.find((x) => x.id === effectiveStatus(c))!;
                return (
                  <li key={c.id}>
                    <div className="op-line">
                      <span>{c.text}</span>
                      <Chip tone={s.tone}>{s.label}</Chip>
                    </div>
                    {c.evidence && <div className="muted small">{c.evidence}</div>}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">None listed yet.</p>
          )}
        </section>
        <section className="op-panel" aria-labelledby="docs-h">
          <h2 id="docs-h">Documents</h2>
          {docs.length ? (
            <ul className="plain">
              {docs.map((d) => {
                const s = DOCUMENT_STATUSES.find((x) => x.id === d.status)!;
                return (
                  <li key={d.id} className="op-line">
                    <span>
                      {d.name}
                      {d.version && <span className="muted small"> · {d.version}</span>}
                    </span>
                    <Chip tone={s.tone}>{s.label}</Chip>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">None tracked yet.</p>
          )}
        </section>
      </div>

      {notes.length > 0 && (
        <section className="op-panel" aria-labelledby="notes-h">
          <h2 id="notes-h">Notes</h2>
          <ul className="op-notes">
            {notes.map((n) => (
              <li key={n.id}>
                <time dateTime={n.createdAt}>{fmtWhen(n.createdAt)}</time>
                {n.body}
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
