/**
 * BOQ (Bill of Quantities) & Costing Summary — SF Technical.
 * Deterministic rollup: Direct Cost + Preliminaries + Contingency + Overhead + Markup on Cost + Tax.
 * Unpriced lines and mixed-currency items are NEVER silently treated as zero or converted.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { TenderBidTabs } from "@/components/opportunities/tender-tabs";
import { Banner, Chip } from "@/components/opportunities/ui";
import { Flash, one, type SearchParams } from "@/components/ui";
import { formatCurrencyAmount, lineTotal } from "@/core/opportunities/costing";
import { isModuleId } from "@/core/opportunities/types";
import { getBoq } from "@/services/opportunities/boq";
import { effectiveStatus, getChecklist } from "@/services/opportunities/checklist";
import { getDocuments } from "@/services/opportunities/documents";
import { getItem, NotFoundError } from "@/services/opportunities/items";
import { getQuotes } from "@/services/opportunities/quotes";
import { getCtx } from "@/services/request";
import {
  boqAddAction,
  boqDeleteAction,
  boqImportCsvAction,
  boqLoadSampleAction,
  boqRateAction,
  costingSettingsAction,
} from "../../../actions";

export const dynamic = "force-dynamic";

export default async function BoqPage({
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

  const [boq, checklist, docs, quotes] = await Promise.all([
    getBoq(ctx, id),
    getChecklist(ctx, id),
    getDocuments(ctx, id),
    getQuotes(ctx, id),
  ]);

  const { items, settings, summary, isSampleTemplate } = boq;
  const back = `/opportunities/${module}/${id}/boq${searchId ? `?search=${encodeURIComponent(searchId)}` : ""}`;
  const detailHref = `/opportunities/${module}/${id}${searchId ? `?search=${encodeURIComponent(searchId)}` : ""}`;
  const fmt = (n: number | null, cur = settings.currency) => formatCurrencyAmount(n, cur);

  return (
    <div style={{ maxWidth: "1060px" }}>
      <Flash sp={sp} />
      <p className="small muted" style={{ margin: 0 }}>
        <Link href="/opportunities/tenders">Tenders &amp; Contracts</Link> /{" "}
        <Link href={detailHref}>{row.title.slice(0, 60)}{row.title.length > 60 ? "…" : ""}</Link> /{" "}
        <span aria-current="page">BOQ &amp; Costing</span>
      </p>
      <div className="spread" style={{ alignItems: "center" }}>
        <div>
          <h1 style={{ marginTop: ".35rem" }}>{row.title}</h1>
          {row.subtitle && <p className="muted" style={{ marginTop: 0 }}>{row.subtitle}</p>}
        </div>
        {items.length > 0 && (
          <a href={`/opportunities/${module}/${id}/boq/export`} className="button small" download>
            Export BOQ CSV
          </a>
        )}
      </div>

      <TenderBidTabs
        module={module}
        id={id}
        active="boq"
        searchId={searchId}
        counts={{
          checklist: checklist.length ? `${checklist.filter((c) => ["met", "na"].includes(effectiveStatus(c))).length}/${checklist.length}` : undefined,
          docs: docs.length ? `${docs.filter((d) => d.status === "ready").length}/${docs.length}` : undefined,
          boq: String(items.length),
          quotes: quotes.length ? String(quotes.length) : undefined,
        }}
      />

      {isSampleTemplate && (
        <Banner tone="demo" title="Sample BOQ template loaded">
          <p style={{ margin: ".15rem 0 0" }}>
            These 5 civil-engineering lines are an illustrative starter template — replace quantities and rates with actual tender figures before pricing any bid.
          </p>
        </Banner>
      )}

      {summary.warnings.length > 0 && items.length > 0 && (
        <Banner tone="warn" title={summary.isComplete ? "Ready to review" : "Incomplete costing — check before quoting"}>
          <ul>
            {summary.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Banner>
      )}

      {/* ── Costing KPI Summary ── */}
      <div className="tiles" style={{ marginBottom: "var(--space-3)" }}>
        <div className="tile checking">
          <div className="t">Direct Cost (Priced)</div>
          <div className="n" style={{ fontSize: "1.55rem" }}>{fmt(summary.directCost)}</div>
          <div className="d">{summary.pricedCount} of {summary.totalLines} lines priced</div>
        </div>
        <div className="tile hold">
          <div className="t">Total Cost (Incl. Prelims/Risk/OH)</div>
          <div className="n" style={{ fontSize: "1.55rem" }}>{fmt(summary.totalCost)}</div>
          <div className="d">Prelims {settings.preliminariesPct}% · Cont. {settings.contingencyPct}% · OH {settings.overheadPct}%</div>
        </div>
        <div className="tile ready">
          <div className="t">Net Bid Price (Ex-Tax)</div>
          <div className="n" style={{ fontSize: "1.55rem" }}>{fmt(summary.netBidPrice)}</div>
          <div className="d">Markup on cost: {settings.profitMarkupPct}% ({fmt(summary.profitMarkup)})</div>
        </div>
        <div className="tile">
          <div className="t">Gross Bid Price (Incl. Tax)</div>
          <div className="n" style={{ fontSize: "1.55rem" }}>{fmt(summary.grossBidPrice)}</div>
          <div className="d">Tax/VAT {settings.taxPct}%: {fmt(summary.tax)}</div>
        </div>
      </div>

      {/* ── BOQ Table ── */}
      <section className="op-panel">
        <div className="spread" style={{ alignItems: "center", marginBottom: ".6rem" }}>
          <h2 style={{ margin: 0 }}>Bill of Quantities ({items.length} lines)</h2>
          {items.length === 0 && (
            <form action={boqLoadSampleAction.bind(null, id)}>
              <input type="hidden" name="back" value={back} />
              <button type="submit" className="small">Load sample engineering BOQ</button>
            </form>
          )}
        </div>

        {items.length === 0 ? (
          <p className="muted">
            No BOQ lines yet. Add items manually below, paste CSV lines, or load the 5-line sample engineering template to explore costing.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Ref</th>
                  <th>Section</th>
                  <th>Description</th>
                  <th>Qty</th>
                  <th>Unit</th>
                  <th>Unit Rate ({settings.currency})</th>
                  <th>Line Total</th>
                  <th>Source</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => {
                  const total = lineTotal(it);
                  const mixed = it.currency.toUpperCase() !== settings.currency.toUpperCase();
                  return (
                    <tr key={it.id}>
                      <td className="mono">{it.itemRef}</td>
                      <td><Chip>{it.section}</Chip></td>
                      <td className="wrap">
                        <strong>{it.description}</strong>
                        {it.notes && <div className="muted small">{it.notes}</div>}
                      </td>
                      <td className="mono">{it.quantity}</td>
                      <td>{it.unit}</td>
                      <td>
                        <form action={boqRateAction.bind(null, id, it.id)} className="inline" style={{ alignItems: "center", gap: ".3rem", flexWrap: "nowrap" }}>
                          <input type="hidden" name="back" value={back} />
                          <input
                            name="targetRate"
                            type="number"
                            step="0.01"
                            min="0"
                            defaultValue={it.targetRate ?? ""}
                            placeholder="Unpriced"
                            style={{ width: "110px", padding: ".25rem .4rem" }}
                            aria-label={`Rate for ${it.itemRef}`}
                          />
                          <button type="submit" className="small">Set</button>
                        </form>
                      </td>
                      <td className="mono">
                        {mixed ? (
                          <Chip tone="warn">{it.currency} (excluded)</Chip>
                        ) : total === null ? (
                          <Chip tone="warn">Unpriced</Chip>
                        ) : (
                          fmt(total, it.currency)
                        )}
                      </td>
                      <td className="small muted">
                        {it.sourceQuoteSupplier ? (
                          <>Quote: <strong>{it.sourceQuoteSupplier}</strong></>
                        ) : (
                          "Manual"
                        )}
                      </td>
                      <td>
                        <form action={boqDeleteAction.bind(null, id, it.id)}>
                          <input type="hidden" name="back" value={back} />
                          <button type="submit" className="small danger">×</button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ── Costing Breakdown & Percentages ── */}
      <div className="grid cols-2" style={{ marginTop: "var(--space-3)" }}>
        <section className="op-panel">
          <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Costing &amp; Markup Settings</h2>
          <form action={costingSettingsAction.bind(null, id)} className="stack">
            <input type="hidden" name="back" value={back} />
            <div className="fields">
              <label>
                Base currency
                <select name="currency" defaultValue={settings.currency}>
                  <option value="GBP">GBP (£)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="USD">USD ($)</option>
                </select>
              </label>
              <label>
                Preliminaries (%)
                <input name="preliminariesPct" type="number" step="0.1" min="0" max="100" defaultValue={settings.preliminariesPct} />
              </label>
              <label>
                Risk contingency (%)
                <input name="contingencyPct" type="number" step="0.1" min="0" max="100" defaultValue={settings.contingencyPct} />
              </label>
              <label>
                Overhead recovery (%)
                <input name="overheadPct" type="number" step="0.1" min="0" max="100" defaultValue={settings.overheadPct} />
              </label>
              <label>
                Profit markup on cost (%)
                <input name="profitMarkupPct" type="number" step="0.1" min="0" max="100" defaultValue={settings.profitMarkupPct} />
              </label>
              <label>
                VAT / Tax (%)
                <input name="taxPct" type="number" step="0.1" min="0" max="100" defaultValue={settings.taxPct} />
              </label>
            </div>
            <label>
              Commercial assumptions / notes
              <textarea name="notes" rows={2} defaultValue={settings.notes} maxLength={1000} placeholder="e.g. Provisional sums excluded; prices valid 90 days." />
            </label>
            <div>
              <button type="submit" className="primary small">Recalculate costing</button>
            </div>
          </form>
        </section>

        <section className="op-panel">
          <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Costing Working (Deterministic)</h2>
          <dl className="kv small">
            <dt>Direct BOQ cost</dt>
            <dd className="mono">{fmt(summary.directCost)}</dd>
            <dt>+ Preliminaries ({settings.preliminariesPct}%)</dt>
            <dd className="mono">{fmt(summary.preliminaries)}</dd>
            <dt>= Subtotal before risk</dt>
            <dd className="mono">{fmt(summary.subtotalBeforeRisk)}</dd>
            <dt>+ Risk contingency ({settings.contingencyPct}%)</dt>
            <dd className="mono">{fmt(summary.contingency)}</dd>
            <dt>+ Overheads ({settings.overheadPct}%)</dt>
            <dd className="mono">{fmt(summary.overhead)}</dd>
            <dt>= <strong>Total cost</strong></dt>
            <dd className="mono"><strong>{fmt(summary.totalCost)}</strong></dd>
            <dt>+ Markup on cost ({settings.profitMarkupPct}%)</dt>
            <dd className="mono">{fmt(summary.profitMarkup)}</dd>
            <dt>= <strong>Net bid (ex-tax)</strong></dt>
            <dd className="mono"><strong>{fmt(summary.netBidPrice)}</strong></dd>
            <dt>+ Tax / VAT ({settings.taxPct}%)</dt>
            <dd className="mono">{fmt(summary.tax)}</dd>
            <dt>= <strong>Gross bid (inc-tax)</strong></dt>
            <dd className="mono"><strong>{fmt(summary.grossBidPrice)}</strong></dd>
          </dl>
          <p className="muted small" style={{ marginTop: ".75rem" }}>
            Markup is applied sequentially on cost (preliminaries on direct cost → contingency → overhead → profit markup on total cost).
          </p>
        </section>
      </div>

      {/* ── Add BOQ Item & CSV Import ── */}
      <div className="grid cols-2" style={{ marginTop: "var(--space-3)" }}>
        <section className="op-panel">
          <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Add BOQ line item</h2>
          <form action={boqAddAction.bind(null, id)} className="stack">
            <input type="hidden" name="back" value={back} />
            <div className="fields">
              <label>
                Section / Trade
                <input name="section" required maxLength={120} placeholder="e.g. Earthworks & Drainage" />
              </label>
              <label>
                Item ref
                <input name="itemRef" maxLength={40} placeholder="e.g. B-03" />
              </label>
              <label className="full">
                Description
                <input name="description" required maxLength={500} placeholder="e.g. Lay 300mm concrete drainage pipe" />
              </label>
              <label>
                Quantity
                <input name="quantity" type="number" step="0.01" min="0" required defaultValue="1" />
              </label>
              <label>
                Unit
                <input name="unit" maxLength={24} defaultValue="m" placeholder="m, m2, m3, nr, lump sum" />
              </label>
              <label>
                Unit rate (leave blank if unpriced)
                <input name="targetRate" type="number" step="0.01" min="0" placeholder="e.g. 85.00" />
              </label>
              <label>
                Currency
                <select name="currency" defaultValue={settings.currency}>
                  <option value="GBP">GBP</option>
                  <option value="EUR">EUR</option>
                  <option value="USD">USD</option>
                </select>
              </label>
            </div>
            <label>
              Notes
              <input name="notes" maxLength={500} placeholder="Optional specification reference" />
            </label>
            <div>
              <button type="submit" className="primary small">Add BOQ line</button>
            </div>
          </form>
        </section>

        <section className="op-panel">
          <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Import BOQ from CSV</h2>
          <form action={boqImportCsvAction.bind(null, id)} className="stack">
            <input type="hidden" name="back" value={back} />
            <p className="muted small" style={{ margin: 0 }}>
              Paste CSV rows with header: <code>Section,Ref,Description,Unit,Qty,Rate,Currency,Notes</code>. Blank rates remain unpriced.
            </p>
            <textarea
              name="csv"
              rows={7}
              required
              placeholder={"Section,Ref,Description,Unit,Qty,Rate,Currency,Notes\nSurfacing,C-02,Thermoplastic road marking,m,1200,4.50,GBP,White edge lines\nKerbing,K-01,Precast concrete kerb HB2,m,450,,GBP,Pending supplier quote"}
              className="mono"
              style={{ fontSize: ".82rem" }}
            />
            <div>
              <button type="submit" className="small">Import CSV lines</button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
