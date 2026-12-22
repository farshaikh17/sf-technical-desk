/**
 * Evidence-backed requirements checklist for a tender item — SF Technical.
 * Supports status tracking (Pending / Met / Missing / N/A), optional evidence reference
 * (certificate ID, document ref, or note), and 1-click import from published notice fields.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { TenderBidTabs } from "@/components/opportunities/tender-tabs";
import { Banner, Chip } from "@/components/opportunities/ui";
import { Flash, one, type SearchParams } from "@/components/ui";
import { isModuleId } from "@/core/opportunities/types";
import { valueOf } from "@/core/opportunities/fields";
import { getBoq } from "@/services/opportunities/boq";
import { CHECKLIST_STATUSES, effectiveStatus, getChecklist } from "@/services/opportunities/checklist";
import { getDocuments } from "@/services/opportunities/documents";
import { getItem, NotFoundError, toNormalized } from "@/services/opportunities/items";
import { listRecords } from "@/services/opportunities/library";
import { suggestRecords, usable, validity } from "@/core/opportunities/library";
import { deadlineOf } from "@/core/opportunities/modules/tenders";
import { getQuotes } from "@/services/opportunities/quotes";
import { getCtx } from "@/services/request";
import { checklistAddAction, checklistDeleteAction, checklistImportAction, checklistUpdateAction, checklistUseRecordAction } from "../../../actions";

export const dynamic = "force-dynamic";

export default async function ChecklistPage({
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

  const it = toNormalized(row);
  const [checklist, docs, boq, quotes, records] = await Promise.all([
    getChecklist(ctx, id),
    getDocuments(ctx, id),
    getBoq(ctx, id),
    getQuotes(ctx, id),
    listRecords(ctx),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const closes = (module === "tenders" ? deadlineOf(it)?.date : null) ?? null;

  const metCount = checklist.filter((c) => {
    const st = effectiveStatus(c);
    return st === "met" || st === "na";
  }).length;
  const missingCount = checklist.filter((c) => effectiveStatus(c) === "missing").length;
  const total = checklist.length;

  const eligRaw = valueOf(it.fields.eligibility);
  const docsRaw = valueOf(it.fields.requiredDocuments);
  const importCandidates: string[] = [
    ...(Array.isArray(eligRaw) ? eligRaw.map(String) : typeof eligRaw === "string" ? [eligRaw] : []),
    ...(Array.isArray(docsRaw) ? docsRaw.map(String) : typeof docsRaw === "string" ? [docsRaw] : []),
  ].filter(Boolean);

  const back = `/opportunities/${module}/${id}/checklist${searchId ? `?search=${encodeURIComponent(searchId)}` : ""}`;
  const detailHref = `/opportunities/${module}/${id}${searchId ? `?search=${encodeURIComponent(searchId)}` : ""}`;

  return (
    <div style={{ maxWidth: "960px" }}>
      <Flash sp={sp} />
      <p className="small muted" style={{ margin: 0 }}>
        <Link href="/opportunities/tenders">Tenders &amp; Contracts</Link> /{" "}
        <Link href={detailHref}>{row.title.slice(0, 60)}{row.title.length > 60 ? "…" : ""}</Link> /{" "}
        <span aria-current="page">Requirements checklist</span>
      </p>
      <h1 style={{ marginTop: ".35rem" }}>{row.title}</h1>
      {row.subtitle && <p className="muted" style={{ marginTop: 0 }}>{row.subtitle}</p>}

      <TenderBidTabs
        module={module}
        id={id}
        active="checklist"
        searchId={searchId}
        counts={{
          checklist: `${metCount}/${total}`,
          docs: docs.length ? `${docs.filter((d) => d.status === "ready").length}/${docs.length}` : undefined,
          boq: boq.items.length ? String(boq.items.length) : undefined,
          quotes: quotes.length ? String(quotes.length) : undefined,
        }}
      />

      {total > 0 && (
        <Banner
          tone={missingCount > 0 ? "bad" : metCount === total ? "ok" : "info"}
          title={`${metCount} of ${total} requirements met / N/A${missingCount > 0 ? ` · ${missingCount} missing / gap` : ""}`}
        >
          <p style={{ margin: ".15rem 0 0" }}>
            Record certificate IDs, policy dates, or document references as evidence for every compliance item.
          </p>
        </Banner>
      )}

      <section className="op-panel">
        <h2 style={{ marginTop: 0 }}>Compliance &amp; Eligibility Requirements</h2>
        {checklist.length === 0 ? (
          <p className="muted">No requirements on this checklist yet. Add one below or import from the tender&apos;s published fields.</p>
        ) : (
          <ul className="plain">
            {checklist.map((item) => {
              const st = effectiveStatus(item);
              const meta = CHECKLIST_STATUSES.find((s) => s.id === st) ?? CHECKLIST_STATUSES[0];
              const suggested = suggestRecords(item.text, records);
              return (
                <li key={item.id} style={{ padding: ".8rem 0" }}>
                  <div className="spread" style={{ gap: ".75rem", alignItems: "center" }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <span style={{ fontWeight: 600 }}>{item.text}</span>{" "}
                      <Chip tone={meta.tone}>{meta.label}</Chip>
                    </div>
                    <form action={checklistDeleteAction.bind(null, id, item.id)}>
                      <input type="hidden" name="back" value={back} />
                      <button type="submit" className="small danger" aria-label={`Remove "${item.text.slice(0, 40)}"`}>
                        Remove
                      </button>
                    </form>
                  </div>
                  <form
                    action={checklistUpdateAction.bind(null, id, item.id)}
                    className="inline"
                    style={{ marginTop: ".5rem", alignItems: "center" }}
                  >
                    <input type="hidden" name="back" value={back} />
                    <label style={{ width: "170px" }}>
                      <span className="sr-only">Status</span>
                      <select name="status" defaultValue={st}>
                        {CHECKLIST_STATUSES.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ flex: "1 1 240px" }}>
                      <span className="sr-only">Evidence reference</span>
                      <input
                        type="text"
                        name="evidence"
                        defaultValue={item.evidence ?? ""}
                        maxLength={500}
                        placeholder="Evidence ref (e.g. CHAS #12345 exp. 2027-06, Section 3.2)"
                      />
                    </label>
                    <button type="submit" className="small">
                      Update
                    </button>
                  </form>
                  {st !== "met" && st !== "na" && suggested.length > 0 && (
                    <div className="row small" style={{ marginTop: ".5rem" }}>
                      <span className="muted">From your library:</span>
                      {suggested.map((r) => {
                        const v = validity(r.expiresOn, today, closes);
                        return usable(v) ? (
                          <form key={r.id} action={checklistUseRecordAction.bind(null, id, item.id, r.id)}>
                            <input type="hidden" name="back" value={back} />
                            <button type="submit" className="small">
                              Use {r.title}
                            </button>
                          </form>
                        ) : (
                          <Link key={r.id} href={`/opportunities/library?edit=${r.id}#form`} className="op-over">
                            {r.title} {v === "expired" ? "has expired" : "expires before the deadline"}
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="grid cols-2" style={{ marginTop: "var(--space-3)" }}>
        <section className="op-panel">
          <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Add a requirement</h2>
          <form action={checklistAddAction.bind(null, id)} className="stack">
            <input type="hidden" name="back" value={back} />
            <label>
              Requirement
              <input type="text" name="text" required maxLength={500} placeholder="e.g. ISO 9001 quality management certificate" />
            </label>
            <div>
              <button type="submit" className="primary small">
                Add requirement
              </button>
            </div>
          </form>
        </section>

        <section className="op-panel">
          <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Import from tender fields</h2>
          {importCandidates.length > 0 ? (
            <form action={checklistImportAction.bind(null, id)} className="stack">
              <input type="hidden" name="back" value={back} />
              {importCandidates.map((c, i) => (
                <input key={i} type="hidden" name="texts" value={c} />
              ))}
              <p className="small muted" style={{ margin: 0 }}>
                Pulls published eligibility &amp; required document clauses into this checklist (duplicates skipped):
              </p>
              <ul className="small" style={{ margin: 0, paddingLeft: "1.2rem" }}>
                {importCandidates.slice(0, 5).map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
                {importCandidates.length > 5 && <li className="muted">…plus {importCandidates.length - 5} more</li>}
              </ul>
              <div>
                <button type="submit" className="small">
                  Import all ({importCandidates.length})
                </button>
              </div>
            </form>
          ) : (
            <p className="muted small">No eligibility or required document clauses were published on this notice.</p>
          )}
        </section>
      </div>
    </div>
  );
}
