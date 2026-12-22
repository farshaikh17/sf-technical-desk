/** Company library: the certificates, insurance, policies, case studies and answers reused in bids. */
import Link from "next/link";
import { recordDeleteAction, recordSaveAction } from "../actions";
import { PendingButton } from "@/components/opportunities/client";
import { Banner, Chip, EmptyState } from "@/components/opportunities/ui";
import { Flash, one, type SearchParams } from "@/components/ui";
import { evidenceLine, RECORD_KINDS, validity, type Validity } from "@/core/opportunities/library";
import type { Tone } from "@/core/opportunities/module";
import { listRecords, needsRenewal } from "@/services/opportunities/library";
import { getCtx } from "@/services/request";

export const dynamic = "force-dynamic";

const VALIDITY: Record<Validity, [string, Tone] | null> = {
  expired: ["Expired", "bad"],
  expires_first: ["Expires too soon", "bad"],
  expiring: ["Expires within 60 days", "warn"],
  valid: ["In date", "ok"],
  no_date: null,
};

export default async function LibraryPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const records = await listRecords(ctx);
  const today = new Date().toISOString().slice(0, 10);
  const renew = needsRenewal(records, today);
  const editing = records.find((r) => r.id === one(sp.edit)) ?? null;
  return (
    <>
      <Flash sp={sp} />
      <h1>Company library</h1>
      <p className="intro">Keep what every bid asks for in one place. Matching records are suggested as evidence on each tender&apos;s checklist and as text for its written response.</p>
      {renew.length > 0 && (
        <Banner tone="warn" title={`${renew.length} record${renew.length === 1 ? " needs" : "s need"} renewing`}>
          <ul>
            {renew.map((r) => (
              <li key={r.id}>
                <Link href={`/opportunities/library?edit=${r.id}#form`}>{evidenceLine(r)}</Link>
              </li>
            ))}
          </ul>
        </Banner>
      )}
      <div className="op-detail">
        <div>
          {records.length === 0 && (
            <EmptyState title="Your library is empty" icon="library">
              <p>Start with your insurance and accreditations, because nearly every notice asks for them.</p>
            </EmptyState>
          )}
          {RECORD_KINDS.map((k) => {
            const own = records.filter((r) => r.kind === k.id);
            if (!own.length) return null;
            return (
              <section key={k.id} className="op-panel" aria-labelledby={`kind-${k.id}`}>
                <h2 id={`kind-${k.id}`}>{k.plural}</h2>
                <ul className="plain">
                  {own.map((r) => {
                    const v = VALIDITY[validity(r.expiresOn, today)];
                    const line = evidenceLine(r);
                    return (
                      <li key={r.id}>
                        <div className="op-line">
                          <strong>{r.title}</strong>
                          {v && <Chip tone={v[1]}>{v[0]}</Chip>}
                        </div>
                        {line !== r.title && <div className="muted small">{line.charAt(r.title.length + 2).toUpperCase() + line.slice(r.title.length + 3)}</div>}
                        {r.body && <p className="op-clamp">{r.body}</p>}
                        <div className="row">
                          <Link className="small" href={`/opportunities/library?edit=${r.id}#form`}>
                            Edit
                          </Link>
                          <form action={recordDeleteAction.bind(null, r.id)}>
                            <PendingButton className="small" confirm={`Delete “${r.title}” from the library?`}>
                              Delete
                            </PendingButton>
                          </form>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
        <aside className="op-side">
          <section className="op-panel" id="form" aria-labelledby="form-h">
            <h2 id="form-h" style={{ fontSize: "1.05rem" }}>
              {editing ? "Edit record" : "Add a record"}
            </h2>
            <form key={editing?.id ?? "new"} action={recordSaveAction.bind(null, editing?.id ?? null)} className="stack">
              <label>
                Kind
                <select name="kind" defaultValue={editing?.kind ?? "certificate"}>
                  {RECORD_KINDS.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Name
                <input name="title" required maxLength={200} defaultValue={editing?.title} placeholder="e.g. ISO 9001, Public liability insurance" />
              </label>
              <label>
                Issued by
                <input name="issuer" maxLength={200} defaultValue={editing?.issuer ?? ""} />
              </label>
              <label>
                Number or reference
                <input name="reference" maxLength={200} defaultValue={editing?.reference ?? ""} />
              </label>
              <label>
                Expires on
                <input name="expiresOn" type="date" defaultValue={editing?.expiresOn ?? ""} />
              </label>
              <div className="op-pair">
                <label>
                  Amount covered
                  <input name="amount" inputMode="decimal" defaultValue={editing?.amount ?? ""} placeholder="Insurance only" />
                </label>
                <label>
                  Currency
                  <input name="currency" maxLength={3} defaultValue={editing?.currency ?? "GBP"} />
                </label>
              </div>
              <label>
                Text
                <textarea name="body" rows={6} maxLength={20000} defaultValue={editing?.body} placeholder="The case study or answer you reuse in bids, or notes" />
              </label>
              <label>
                Words that ask for this
                <input name="keywords" maxLength={500} defaultValue={editing?.keywords.join(", ")} placeholder="e.g. quality management, QMS" />
                <span className="hint">When a requirement contains one of these, this record is suggested.</span>
              </label>
              <div className="row">
                <PendingButton className="primary" pending="Saving…">
                  {editing ? "Save changes" : "Add to library"}
                </PendingButton>
                {editing && <Link href="/opportunities/library">Cancel</Link>}
              </div>
            </form>
          </section>
        </aside>
      </div>
    </>
  );
}
