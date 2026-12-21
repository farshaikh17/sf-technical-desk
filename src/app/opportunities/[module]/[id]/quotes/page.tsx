/**
 * Supplier Quotations tracker & comparison — SF Technical.
 * Strictly records quotes entered by the user (NEVER sends RFQs or contacts suppliers).
 * Supports linking quotes to BOQ lines, flagging expired quotes, highlighting lowest valid quotes,
 * and 1-click "Apply rate to BOQ" (same currency only — no conversion).
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { TenderBidTabs } from "@/components/opportunities/tender-tabs";
import { Banner, Chip } from "@/components/opportunities/ui";
import { Flash, one, type SearchParams } from "@/components/ui";
import { formatCurrencyAmount } from "@/core/opportunities/costing";
import { isModuleId } from "@/core/opportunities/types";
import { getBoq } from "@/services/opportunities/boq";
import { effectiveStatus, getChecklist } from "@/services/opportunities/checklist";
import { getDocuments } from "@/services/opportunities/documents";
import { getItem, NotFoundError } from "@/services/opportunities/items";
import { getQuotes, lowestQuoteIds, QUOTE_STATUSES } from "@/services/opportunities/quotes";
import { getCtx } from "@/services/request";
import { quoteAddAction, quoteApplyToBoqAction, quoteDeleteAction, quoteStatusAction } from "../../../actions";

export const dynamic = "force-dynamic";

export default async function QuotesPage({
  params,
  searchParams,
}: {
  params: Promise<{ module: string; id: string }>;
  searchParams: SearchParams;
}) {
  const { module, id } = await params;
  if (!isModuleId(module)) notFound();
  const sp = await searchParams;
  const searchId = one(sp.search);
  const ctx = await getCtx();

  let row;
  try {
    row = await getItem(ctx, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  if (row.module !== module) notFound();

  const [quotes, boq, checklist, docs] = await Promise.all([
    getQuotes(ctx, id),
    getBoq(ctx, id),
    getChecklist(ctx, id),
    getDocuments(ctx, id),
  ]);

  const lowest = lowestQuoteIds(quotes, boq.settings.currency);
  const todayIso = new Date().toISOString().slice(0, 10);
  const boqMap = new Map(boq.items.map((b) => [b.id, b]));
  const back = `/opportunities/${module}/${id}/quotes${searchId ? `?search=${encodeURIComponent(searchId)}` : ""}`;
  const detailHref = `/opportunities/${module}/${id}${searchId ? `?search=${encodeURIComponent(searchId)}` : ""}`;

  return (
    <div style={{ maxWidth: "1060px" }}>
      <Flash sp={sp} />
      <p className="small muted" style={{ margin: 0 }}>
        <Link href="/opportunities/tenders">Tenders &amp; Contracts</Link> /{" "}
        <Link href={detailHref}>{row.title.slice(0, 60)}{row.title.length > 60 ? "…" : ""}</Link> /{" "}
        <span aria-current="page">Supplier Quotes</span>
      </p>
      <h1 style={{ marginTop: ".35rem" }}>{row.title}</h1>
      {row.subtitle && <p className="muted" style={{ marginTop: 0 }}>{row.subtitle}</p>}

      <TenderBidTabs
        module={module}
        id={id}
        active="quotes"
        searchId={searchId}
        counts={{
          checklist: checklist.length ? `${checklist.filter((c) => ["met", "na"].includes(effectiveStatus(c))).length}/${checklist.length}` : undefined,
          docs: docs.length ? `${docs.filter((d) => d.status === "ready").length}/${docs.length}` : undefined,
          boq: boq.items.length ? String(boq.items.length) : undefined,
          quotes: String(quotes.length),
        }}
      />

      <Banner tone="info" title="Record quotes only — never contacts suppliers">
        <p style={{ margin: ".15rem 0 0" }}>
          SF Technical Opportunity Desk never sends RFQs or emails suppliers. Record quotes you receive externally, compare prices in <strong>{boq.settings.currency}</strong>, and click <strong>Apply to BOQ</strong> to update your costing sheet.
        </p>
      </Banner>

      <section className="op-panel">
        <h2 style={{ marginTop: 0 }}>Recorded Supplier &amp; Subcontractor Quotations ({quotes.length})</h2>
        {quotes.length === 0 ? (
          <p className="muted">No quotations recorded yet. Add one below (optionally linked to a BOQ line item so you can compare rates side-by-side).</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th>Trade / BOQ Link</th>
                  <th>Quoted Rate / Total</th>
                  <th>Valid Until</th>
                  <th>Status</th>
                  <th>Evidence / Notes</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {quotes.map((q) => {
                  const linkedBoq = q.boqItemId ? boqMap.get(q.boqItemId) : undefined;
                  const expired = q.validUntil ? q.validUntil < todayIso : false;
                  const isLowest = lowest.has(q.id);
                  const meta = QUOTE_STATUSES.find((s) => s.id === q.status) ?? QUOTE_STATUSES[0];
                  const canApply = Boolean(linkedBoq && (q.unitRate !== null || q.totalAmount !== null));
                  return (
                    <tr key={q.id}>
                      <td>
                        <strong>{q.supplierName}</strong>
                        {q.reference && <div className="mono muted small">{q.reference}</div>}
                        {isLowest && <div style={{ marginTop: ".2rem" }}><Chip tone="ok">Lowest valid quote</Chip></div>}
                      </td>
                      <td className="small">
                        <div><Chip>{q.packageTrade}</Chip></div>
                        {linkedBoq ? (
                          <div className="muted" style={{ marginTop: ".25rem" }}>
                            BOQ: <code>{linkedBoq.itemRef}</code> ({linkedBoq.quantity} {linkedBoq.unit})
                          </div>
                        ) : (
                          <div className="muted">Unlinked</div>
                        )}
                      </td>
                      <td className="mono small">
                        {q.unitRate !== null && (
                          <div><strong>{formatCurrencyAmount(q.unitRate, q.currency)}</strong> / unit</div>
                        )}
                        {q.totalAmount !== null && (
                          <div>Total: {formatCurrencyAmount(q.totalAmount, q.currency)}</div>
                        )}
                        {q.unitRate === null && q.totalAmount === null && <span className="muted">Pending price</span>}
                        {q.currency.toUpperCase() !== boq.settings.currency.toUpperCase() && (
                          <div><Chip tone="warn">{q.currency} ≠ {boq.settings.currency}</Chip></div>
                        )}
                      </td>
                      <td className="small">
                        {q.validUntil ? (
                          <>
                            <span className="mono">{q.validUntil}</span>
                            {expired && <div style={{ marginTop: ".2rem" }}><Chip tone="bad">Expired</Chip></div>}
                          </>
                        ) : (
                          <span className="muted">Not stated</span>
                        )}
                      </td>
                      <td>
                        <form action={quoteStatusAction.bind(null, id, q.id)} className="inline" style={{ gap: ".3rem", alignItems: "center" }}>
                          <input type="hidden" name="back" value={back} />
                          <select name="status" defaultValue={q.status} aria-label={`Status for ${q.supplierName}`} style={{ padding: ".25rem .4rem", fontSize: ".88em" }}>
                            {QUOTE_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                          </select>
                          <button type="submit" className="small">Set</button>
                        </form>
                        <div style={{ marginTop: ".2rem" }}><Chip tone={meta.tone}>{meta.label}</Chip></div>
                      </td>
                      <td className="small muted wrap">{q.evidenceNote || "—"}</td>
                      <td>
                        <div className="stack" style={{ gap: ".35rem" }}>
                          {canApply && (
                            <form action={quoteApplyToBoqAction.bind(null, id, q.id)}>
                              <input type="hidden" name="back" value={back} />
                              <button type="submit" className="primary small">Apply to BOQ</button>
                            </form>
                          )}
                          <form action={quoteDeleteAction.bind(null, id, q.id)}>
                            <input type="hidden" name="back" value={back} />
                            <button type="submit" className="small danger">Remove</button>
                          </form>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="op-panel" style={{ marginTop: "var(--space-3)" }}>
        <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Record a supplier quotation</h2>
        <form action={quoteAddAction.bind(null, id)} className="stack">
          <input type="hidden" name="back" value={back} />
          <div className="fields">
            <label>
              Supplier / Subcontractor name
              <input name="supplierName" required maxLength={200} placeholder="e.g. Northern Surfacing Ltd" />
            </label>
            <label>
              Trade / Package
              <input name="packageTrade" required maxLength={120} placeholder="e.g. Asphalt Surfacing" />
            </label>
            <label>
              Link to BOQ line item (optional)
              <select name="boqItemId" defaultValue="">
                <option value="">— Not linked —</option>
                {boq.items.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.itemRef} — {b.description.slice(0, 55)} ({b.quantity} {b.unit})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Quote reference
              <input name="reference" maxLength={100} placeholder="e.g. NSQ-2026-441" />
            </label>
            <label>
              Currency
              <select name="currency" defaultValue={boq.settings.currency}>
                <option value="GBP">GBP</option>
                <option value="EUR">EUR</option>
                <option value="USD">USD</option>
              </select>
            </label>
            <label>
              Unit rate (per BOQ unit)
              <input name="unitRate" type="number" step="0.01" min="0" placeholder="e.g. 28.50" />
            </label>
            <label>
              Total amount (lump sum)
              <input name="totalAmount" type="number" step="0.01" min="0" placeholder="e.g. 91200" />
            </label>
            <label>
              Valid until
              <input name="validUntil" type="date" />
            </label>
            <label>
              Status
              <select name="status" defaultValue="received">
                {QUOTE_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </label>
          </div>
          <label>
            Evidence / inclusions / exclusions note
            <textarea name="evidenceNote" rows={2} maxLength={1000} placeholder="e.g. Email quote dated 20 Dec 2026. Includes binder & wearing course; excludes traffic management." />
          </label>
          <div>
            <button type="submit" className="primary small">Save quotation</button>
          </div>
        </form>
      </section>
    </div>
  );
}
