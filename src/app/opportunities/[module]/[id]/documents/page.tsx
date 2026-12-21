/**
 * Tender Pack Documents tracker — SF Technical.
 * Tracks ITT packs, specifications, BOQs, drawings, addenda, and submission forms.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { TenderBidTabs } from "@/components/opportunities/tender-tabs";
import { Banner, Chip } from "@/components/opportunities/ui";
import { Flash, one, type SearchParams } from "@/components/ui";
import { valueOf } from "@/core/opportunities/fields";
import { isModuleId } from "@/core/opportunities/types";
import { getBoq } from "@/services/opportunities/boq";
import { effectiveStatus, getChecklist } from "@/services/opportunities/checklist";
import { DOCUMENT_CATEGORIES, DOCUMENT_STATUSES, getDocuments } from "@/services/opportunities/documents";
import { getItem, NotFoundError, toNormalized } from "@/services/opportunities/items";
import { getQuotes } from "@/services/opportunities/quotes";
import { getCtx } from "@/services/request";
import { documentAddAction, documentDeleteAction, documentImportAction, documentStatusAction } from "../../../actions";

export const dynamic = "force-dynamic";

export default async function DocumentsPage({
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
  const [docs, checklist, boq, quotes] = await Promise.all([
    getDocuments(ctx, id),
    getChecklist(ctx, id),
    getBoq(ctx, id),
    getQuotes(ctx, id),
  ]);

  const asList = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? [v] : []).filter(Boolean);
  const reqDocs = asList(valueOf(it.fields.requiredDocuments));
  const attachments = asList(valueOf(it.fields.attachments));
  const readyCount = docs.filter((d) => d.status === "ready").length;
  const neededCount = docs.filter((d) => d.status === "needed").length;
  const back = `/opportunities/${module}/${id}/documents${searchId ? `?search=${encodeURIComponent(searchId)}` : ""}`;
  const detailHref = `/opportunities/${module}/${id}${searchId ? `?search=${encodeURIComponent(searchId)}` : ""}`;

  return (
    <div style={{ maxWidth: "960px" }}>
      <Flash sp={sp} />
      <p className="small muted" style={{ margin: 0 }}>
        <Link href="/opportunities/tenders">Tenders &amp; Contracts</Link> /{" "}
        <Link href={detailHref}>{row.title.slice(0, 60)}{row.title.length > 60 ? "…" : ""}</Link> /{" "}
        <span aria-current="page">Documents</span>
      </p>
      <h1 style={{ marginTop: ".35rem" }}>{row.title}</h1>
      {row.subtitle && <p className="muted" style={{ marginTop: 0 }}>{row.subtitle}</p>}

      <TenderBidTabs
        module={module}
        id={id}
        active="documents"
        searchId={searchId}
        counts={{
          checklist: checklist.length ? `${checklist.filter((c) => ["met", "na"].includes(effectiveStatus(c))).length}/${checklist.length}` : undefined,
          docs: `${readyCount}/${docs.length}`,
          boq: boq.items.length ? String(boq.items.length) : undefined,
          quotes: quotes.length ? String(quotes.length) : undefined,
        }}
      />

      {docs.length > 0 && (
        <Banner
          tone={neededCount > 0 ? "warn" : readyCount === docs.length ? "ok" : "info"}
          title={`${readyCount} of ${docs.length} documents ready${neededCount > 0 ? ` · ${neededCount} still needed` : ""}`}
        >
          <p style={{ margin: ".15rem 0 0" }}>
            Track metadata, revisions, and source references only — never upload or commit confidential client files to git.
          </p>
        </Banner>
      )}

      <section className="op-panel">
        <h2 style={{ marginTop: 0 }}>Tender Pack Register</h2>
        {docs.length === 0 ? (
          <p className="muted">No documents tracked yet. Add one below or import listed attachments and required documents from the notice.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Category</th>
                  <th>Version</th>
                  <th>Status</th>
                  <th>Source / Notes</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((doc) => {
                  const meta = DOCUMENT_STATUSES.find((s) => s.id === doc.status) ?? DOCUMENT_STATUSES[0];
                  return (
                    <tr key={doc.id}>
                      <td><strong>{doc.name}</strong></td>
                      <td><Chip>{doc.category}</Chip></td>
                      <td className="mono">{doc.version || "—"}</td>
                      <td>
                        <form action={documentStatusAction.bind(null, id, doc.id)} className="inline" style={{ alignItems: "center", gap: ".35rem" }}>
                          <input type="hidden" name="back" value={back} />
                          <select name="status" defaultValue={doc.status} aria-label={`Status for ${doc.name}`} style={{ padding: ".25rem .4rem", fontSize: ".88em" }}>
                            {DOCUMENT_STATUSES.map((s) => (
                              <option key={s.id} value={s.id}>{s.label}</option>
                            ))}
                          </select>
                          <button type="submit" className="small">Save</button>
                        </form>
                        <div style={{ marginTop: ".25rem" }}><Chip tone={meta.tone}>{meta.label}</Chip></div>
                      </td>
                      <td className="small">
                        {doc.sourceRef && /^https?:\/\//i.test(doc.sourceRef) ? (
                          <a href={doc.sourceRef} target="_blank" rel="noopener noreferrer">{doc.sourceRef}</a>
                        ) : (
                          doc.sourceRef
                        )}
                        {doc.notes && <div className="muted">{doc.notes}</div>}
                      </td>
                      <td>
                        <form action={documentDeleteAction.bind(null, id, doc.id)}>
                          <input type="hidden" name="back" value={back} />
                          <button type="submit" className="small danger">Remove</button>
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

      <div className="grid cols-2" style={{ marginTop: "var(--space-3)" }}>
        <section className="op-panel">
          <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Add a document</h2>
          <form action={documentAddAction.bind(null, id)} className="stack">
            <input type="hidden" name="back" value={back} />
            <label>
              Document name
              <input name="name" required maxLength={300} placeholder="e.g. Addendum No. 2 — drainage layout" />
            </label>
            <div className="fields">
              <label>
                Category
                <select name="category" defaultValue="Specification">
                  {DOCUMENT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label>
                Status
                <select name="status" defaultValue="needed">
                  {DOCUMENT_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
              <label>
                Version / Rev
                <input name="version" maxLength={40} placeholder="e.g. Rev B" />
              </label>
              <label>
                Portal link / file ref
                <input name="sourceRef" maxLength={1000} placeholder="https://… or SharePoint ref" />
              </label>
            </div>
            <label>
              Notes
              <input name="notes" maxLength={1000} placeholder="e.g. Review before pricing BOQ section B" />
            </label>
            <div>
              <button type="submit" className="primary small">Add document</button>
            </div>
          </form>
        </section>

        <section className="op-panel">
          <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Import from tender notice</h2>
          {reqDocs.length + attachments.length > 0 ? (
            <form action={documentImportAction.bind(null, id)} className="stack">
              <input type="hidden" name="back" value={back} />
              {attachments.map((a, i) => <input key={`a-${i}`} type="hidden" name="attachments" value={a} />)}
              {reqDocs.map((d, i) => <input key={`d-${i}`} type="hidden" name="requiredDocs" value={d} />)}
              <p className="small muted" style={{ margin: 0 }}>
                Imports {attachments.length} attachment{attachments.length === 1 ? "" : "s"} (as <em>Received</em>) and {reqDocs.length} required submission document{reqDocs.length === 1 ? "" : "s"} (as <em>Needed</em>):
              </p>
              <ul className="small" style={{ margin: 0, paddingLeft: "1.2rem" }}>
                {attachments.map((a, i) => <li key={`al-${i}`}>{a} <span className="muted">(attachment)</span></li>)}
                {reqDocs.map((d, i) => <li key={`dl-${i}`}>{d} <span className="muted">(required)</span></li>)}
              </ul>
              <div>
                <button type="submit" className="small">Import all ({attachments.length + reqDocs.length})</button>
              </div>
            </form>
          ) : (
            <p className="muted small">No attachments or required documents were published on this notice.</p>
          )}
        </section>
      </div>
    </div>
  );
}
