/**
 * Requirements checklist for a tender item — SF Technical.
 * Lists saved requirements, lets the user tick them off, add new ones, and import from the tender's
 * published eligibility and documents fields. All checklist data is user_input; it never changes
 * evidence-backed fields.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { Banner } from "@/components/opportunities/ui";
import { Flash, one, type SearchParams } from "@/components/ui";
import { isModuleId } from "@/core/opportunities/types";
import { valueOf } from "@/core/opportunities/fields";
import { getItem, NotFoundError, toNormalized } from "@/services/opportunities/items";
import { getChecklist } from "@/services/opportunities/checklist";
import { getCtx } from "@/services/request";
import { checklistAddAction, checklistDeleteAction, checklistImportAction, checklistToggleAction } from "../../../actions";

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
  const checklist = await getChecklist(ctx, id);
  const done = checklist.filter((c) => c.done).length;
  const total = checklist.length;

  // Pre-populate import candidates from eligibility and requiredDocuments fields
  const eligRaw = valueOf(it.fields.eligibility);
  const docsRaw = valueOf(it.fields.requiredDocuments);
  const importCandidates: string[] = [
    ...(Array.isArray(eligRaw) ? eligRaw.map(String) : typeof eligRaw === "string" ? [eligRaw] : []),
    ...(Array.isArray(docsRaw) ? docsRaw.map(String) : typeof docsRaw === "string" ? [docsRaw] : []),
  ].filter(Boolean);

  const back = `/opportunities/${module}/${id}/checklist`;
  const detailHref = `/opportunities/${module}/${id}${one(sp.search) ? `?search=${one(sp.search)}` : ""}`;

  return (
    <div className="op-panel" style={{ maxWidth: "720px" }}>
      <Flash sp={sp} />
      <nav className="op-breadcrumb" aria-label="Breadcrumb">
        <Link href="/opportunities">Opportunities</Link>
        <span aria-hidden="true"> / </span>
        <Link href={`/opportunities/${module}`}>{module === "tenders" ? "Tenders & Contracts" : module}</Link>
        <span aria-hidden="true"> / </span>
        <Link href={detailHref}>{row.title.slice(0, 60)}{row.title.length > 60 ? "…" : ""}</Link>
        <span aria-hidden="true"> / </span>
        <span aria-current="page">Requirements checklist</span>
      </nav>

      <h1 style={{ marginTop: "var(--space-3)" }}>Requirements checklist</h1>
      <p className="muted" style={{ margin: "0 0 var(--space-3)" }}>
        <strong>{row.title}</strong>
        {row.subtitle && <> — {row.subtitle}</>}
      </p>

      {total > 0 && (
        <div className="op-banner info" role="status">
          <strong>
            {done} of {total} requirement{total !== 1 ? "s" : ""} ticked off
          </strong>
          {done === total && total > 0 && (
            <> — all requirements checked.</>
          )}
        </div>
      )}

      {/* ── Checklist ── */}
      {checklist.length === 0 ? (
        <p className="muted" style={{ marginTop: "var(--space-3)" }}>
          No requirements on this checklist yet. Add them below or import from the tender&apos;s published fields.
        </p>
      ) : (
        <ul className="op-checklist" style={{ marginTop: "var(--space-3)", padding: 0, listStyle: "none" }}>
          {checklist.map((item) => (
            <li
              key={item.id}
              className="op-checklist-item"
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "var(--space-2)",
                padding: "var(--space-2) 0",
                borderBottom: "1px solid var(--border)",
              }}
            >
              {/* Toggle */}
              <form
                action={checklistToggleAction.bind(null, id, item.id)}
                style={{ marginTop: ".1rem" }}
              >
                <input type="hidden" name="back" value={back} />
                <input type="hidden" name="done" value={item.done ? "0" : "1"} />
                <button
                  type="submit"
                  className="op-check-btn"
                  aria-label={item.done ? `Mark "${item.text.slice(0, 40)}" not done` : `Mark "${item.text.slice(0, 40)}" done`}
                  title={item.done ? "Mark as not done" : "Mark as done"}
                  style={{
                    background: item.done ? "var(--ok)" : "var(--surface-2)",
                    border: "2px solid " + (item.done ? "var(--ok)" : "var(--border)"),
                    borderRadius: "var(--radius-sm)",
                    width: "20px",
                    height: "20px",
                    cursor: "pointer",
                    flexShrink: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: item.done ? "var(--accent-text)" : "transparent",
                    fontSize: "12px",
                  }}
                >
                  ✓
                </button>
              </form>

              {/* Text */}
              <span
                style={{
                  flex: 1,
                  textDecoration: item.done ? "line-through" : "none",
                  color: item.done ? "var(--muted)" : "inherit",
                }}
              >
                {item.text}
              </span>

              {/* Delete */}
              <form action={checklistDeleteAction.bind(null, id, item.id)}>
                <input type="hidden" name="back" value={back} />
                <button
                  type="submit"
                  className="op-check-del"
                  aria-label={`Remove "${item.text.slice(0, 40)}"`}
                  title="Remove"
                  style={{
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    color: "var(--muted)",
                    fontSize: "16px",
                    lineHeight: 1,
                    padding: "2px 4px",
                  }}
                >
                  ×
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}

      {/* ── Add new item ── */}
      <section style={{ marginTop: "var(--space-4)" }}>
        <h2 style={{ fontSize: "1rem" }}>Add a requirement</h2>
        <form action={checklistAddAction.bind(null, id)} style={{ display: "flex", gap: "var(--space-2)" }}>
          <input type="hidden" name="back" value={back} />
          <input
            type="text"
            name="text"
            required
            maxLength={500}
            placeholder="e.g. ISO 9001 certification"
            className="op-input"
            style={{ flex: 1 }}
          />
          <button type="submit" className="primary">
            Add
          </button>
        </form>
      </section>

      {/* ── Import from tender fields ── */}
      {importCandidates.length > 0 && (
        <section style={{ marginTop: "var(--space-4)" }}>
          <h2 style={{ fontSize: "1rem" }}>Import from tender fields</h2>
          <p className="small muted">
            The following items come from the tender&apos;s published eligibility and document
            requirements. Items already on the checklist are skipped.
          </p>
          <form action={checklistImportAction.bind(null, id)}>
            <input type="hidden" name="back" value={back} />
            {importCandidates.map((c, i) => (
              <input key={i} type="hidden" name="texts" value={c} />
            ))}
            <ul className="small" style={{ marginBottom: "var(--space-2)" }}>
              {importCandidates.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
            <button type="submit" className="secondary">
              Import all ({importCandidates.length})
            </button>
          </form>
        </section>
      )}

      <p style={{ marginTop: "var(--space-4)" }}>
        <Link href={detailHref}>← Back to tender detail</Link>
      </p>
    </div>
  );
}
