/** Written response: the sections of a bid, drafted here and submitted by a person on the buyer's portal. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { responseAddAction, responseDeleteAction, responseSaveAction } from "../../../actions";
import { PendingButton, PrintButton } from "@/components/opportunities/client";
import { TenderBidTabs } from "@/components/opportunities/tender-tabs";
import { Chip, DemoBanner, EmptyState } from "@/components/opportunities/ui";
import { Flash, one, type SearchParams } from "@/components/ui";
import { suggestRecords } from "@/core/opportunities/library";
import { getChecklist } from "@/services/opportunities/checklist";
import { getItem, NotFoundError, toNormalized } from "@/services/opportunities/items";
import { listRecords } from "@/services/opportunities/library";
import { countWords, getResponse, SECTION_STATES } from "@/services/opportunities/response";
import { valueOf } from "@/core/opportunities/fields";
import { getCtx } from "@/services/request";

export const dynamic = "force-dynamic";

/** Required documents that are written, as opposed to certificates and forms. */
const WRITTEN = /statement|proposal|method|programme|plan\b|approach|response|experience|case stud|social value|strategy|narrative|quality/i;

export default async function ResponsePage({ params, searchParams }: { params: Promise<{ module: string; id: string }>; searchParams: SearchParams }) {
  const { module, id } = await params;
  if (module !== "tenders") notFound();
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
  const [sections, records, checklist] = await Promise.all([getResponse(ctx, id), listRecords(ctx), getChecklist(ctx, id)]);
  const it = toNormalized(row);
  const asked = [((valueOf(it.fields.requiredDocuments) as string[] | string | null) ?? []), checklist.map((c) => c.text)].flat(2);
  const have = new Set(sections.map((s) => s.title.toLowerCase()));
  const fromNotice = [...new Set(asked)].filter((t) => WRITTEN.test(t) && !have.has(t.trim().slice(0, 500).toLowerCase()));
  const texts = records.filter((r) => r.body.trim());
  const back = `/opportunities/tenders/${id}/response${searchId ? `?search=${encodeURIComponent(searchId)}` : ""}`;
  const done = sections.filter((s) => s.state === "done").length;

  return (
    <div style={{ maxWidth: "960px" }}>
      <Flash sp={sp} />
      <p className="small muted no-print" style={{ margin: 0 }}>
        <Link href="/opportunities/board">Bid board</Link> / <span aria-current="page">Written response</span>
      </p>
      <div className="op-head" style={{ marginTop: ".35rem" }}>
        <div style={{ flex: "1 1 24rem", minWidth: 0 }}>
          <h1>{row.title}</h1>
          {row.subtitle && <span className="muted">{row.subtitle}</span>}
        </div>
        {sections.length > 0 && (
          <div className="row no-print">
            <a className="button small" href={`/opportunities/tenders/${id}/response/export`} download>
              Download text (.md)
            </a>
            <PrintButton />
          </div>
        )}
      </div>
      <TenderBidTabs module={module} id={id} active="response" searchId={searchId} counts={{}} />
      {row.mode === "demo" && <DemoBanner />}
      {sections.length === 0 ? (
        <EmptyState title="Plan the written part of the bid" icon="tenders">
          <p>Add the questions from the tender pack, then draft each answer here. Text from your company library can be dropped in and adapted.</p>
        </EmptyState>
      ) : (
        <p>
          <strong>
            {done} of {sections.length} sections final
          </strong>{" "}
          <span className="muted">· {sections.reduce((n, s) => n + countWords(s.body), 0).toLocaleString("en-GB")} words</span>
        </p>
      )}
      {sections.map((s, i) => {
        const words = countWords(s.body);
        const over = s.wordLimit !== null && words > s.wordLimit;
        const state = SECTION_STATES.find((x) => x.id === s.state)!;
        const suggested = suggestRecords(s.title, texts);
        const options = [...suggested, ...texts.filter((t) => !suggested.includes(t))];
        return (
          <section key={s.id} className="op-panel" aria-labelledby={`s-${s.id}`}>
            <div className="op-line">
              <h2 id={`s-${s.id}`} style={{ fontSize: "1.1rem" }}>
                {i + 1}. {s.title}
              </h2>
              <Chip tone={state.tone}>{state.label}</Chip>
            </div>
            <div className="print-only" style={{ whiteSpace: "pre-wrap" }}>
              {s.body || "Not written yet."}
            </div>
            <form action={responseSaveAction.bind(null, id, s.id)} className="stack no-print">
              <input type="hidden" name="back" value={back} />
              <label>
                <span className="sr-only">Answer to {s.title}</span>
                <textarea key={s.updatedAt} name="body" rows={s.body ? 12 : 5} maxLength={30000} defaultValue={s.body} />
              </label>
              <p className={`small ${over ? "op-over" : "muted"}`} style={{ margin: 0 }}>
                {words.toLocaleString("en-GB")} words{s.wordLimit !== null ? ` of ${s.wordLimit.toLocaleString("en-GB")} allowed${over ? `: ${words - s.wordLimit} too many` : ""}` : ""} when last saved
              </p>
              <div className="row" style={{ alignItems: "flex-end" }}>
                <label>
                  State
                  <select name="state" defaultValue={s.state}>
                    {SECTION_STATES.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Word limit
                  <input name="wordLimit" inputMode="numeric" defaultValue={s.wordLimit ?? ""} style={{ width: "7rem" }} />
                </label>
                {options.length > 0 && (
                  <label style={{ flex: "1 1 12rem" }}>
                    Add from library when saving
                    <select name="insert" defaultValue="">
                      <option value="">Nothing</option>
                      {options.map((r) => (
                        <option key={r.id} value={r.id}>
                          {suggested.includes(r) ? "Suggested: " : ""}
                          {r.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <PendingButton className="primary" pending="Saving…">
                  Save
                </PendingButton>
              </div>
            </form>
            <form action={responseDeleteAction.bind(null, id, s.id)} className="no-print" style={{ marginTop: ".5rem" }}>
              <input type="hidden" name="back" value={back} />
              <PendingButton className="small" confirm={`Remove “${s.title.slice(0, 80)}” and its text?`}>
                Remove section
              </PendingButton>
            </form>
          </section>
        );
      })}
      <div className="op-two no-print" style={{ marginTop: "var(--space-3)" }}>
        <section className="op-panel" aria-labelledby="add-h">
          <h2 id="add-h" style={{ fontSize: "1.05rem" }}>
            Add a question
          </h2>
          <form action={responseAddAction.bind(null, id)} className="stack">
            <input type="hidden" name="back" value={back} />
            <label>
              Question or section title
              <input name="title" required maxLength={500} />
            </label>
            <label>
              Word limit <span className="hint">(optional)</span>
              <input name="wordLimit" inputMode="numeric" />
            </label>
            <PendingButton>Add</PendingButton>
          </form>
        </section>
        <section className="op-panel" aria-labelledby="start-h">
          <h2 id="start-h" style={{ fontSize: "1.05rem" }}>
            Start from
          </h2>
          {fromNotice.length > 0 && (
            <form action={responseAddAction.bind(null, id)} className="stack">
              <input type="hidden" name="back" value={back} />
              <input type="hidden" name="from" value="notice" />
              {fromNotice.map((t) => (
                <input key={t} type="hidden" name="titles" value={t} />
              ))}
              <p className="small" style={{ margin: 0 }}>
                Written items this tender asks for:
              </p>
              <ul className="small" style={{ margin: 0 }}>
                {fromNotice.slice(0, 6).map((t) => (
                  <li key={t}>{t}</li>
                ))}
                {fromNotice.length > 6 && <li className="muted">and {fromNotice.length - 6} more</li>}
              </ul>
              <PendingButton>Add {fromNotice.length === 1 ? "it" : `all ${fromNotice.length}`}</PendingButton>
            </form>
          )}
          <form action={responseAddAction.bind(null, id)} className="stack" style={{ marginTop: fromNotice.length ? "var(--space-3)" : 0 }}>
            <input type="hidden" name="back" value={back} />
            <input type="hidden" name="from" value="outline" />
            <p className="small muted" style={{ margin: 0 }}>
              A general outline with six common sections. It isn&apos;t from this notice, so follow the tender pack where it differs.
            </p>
            <PendingButton>Add the general outline</PendingButton>
          </form>
        </section>
      </div>
    </div>
  );
}
