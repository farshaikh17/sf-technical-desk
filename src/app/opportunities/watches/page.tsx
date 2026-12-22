/** Watches: saved tender searches, with how many notices are new for each. */
import Link from "next/link";
import { watchCreateAction, watchDeleteAction } from "../actions";
import { fmtWhen } from "@/components/format";
import { PendingButton } from "@/components/opportunities/client";
import { Banner, Chip, EmptyState } from "@/components/opportunities/ui";
import { Flash, type SearchParams } from "@/components/ui";
import { TENDER_TYPES, tenderQuery, tenders } from "@/core/opportunities/modules/tenders";
import { getProfile } from "@/services/opportunities/profile";
import { syncStates } from "@/services/opportunities/sync";
import { listWatches } from "@/services/opportunities/watches";
import { getCtx } from "@/services/request";

export const dynamic = "force-dynamic";

export default async function WatchesPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const [watches, syncs, profile] = await Promise.all([listWatches(ctx), syncStates(ctx.db), getProfile(ctx)]);
  const lastOk = syncs.map((s) => s.lastOkAt).filter((x): x is string => !!x).sort().at(-1);
  return (
    <>
      <Flash sp={sp} />
      <div className="op-head">
        <div>
          <h1>New matches</h1>
          <p className="intro" style={{ margin: 0 }}>
            Save a search once and see only the tenders that are new since you last looked.
          </p>
        </div>
        <span className="muted small">{lastOk ? `Sources last read ${fmtWhen(lastOk)}` : "Sources not read yet"}</span>
      </div>
      {!lastOk && (
        <Banner tone="info" title="No notices have been read yet">
          <p style={{ margin: 0 }}>
            Watches look at the notices the background sync reads. <Link href="/opportunities/sources">Start the first sync on the Sources page</Link>.
          </p>
        </Banner>
      )}
      <div className="op-detail">
        <div>
          {watches.length ? (
            <ul className="op-watch-list">
              {watches.map((w) => {
                const about = tenders.describeQuery(tenderQuery.parse(w.query));
                return (
                  <li key={w.id} className="op-panel">
                    <div className="op-line">
                      <h2>
                        <Link href={`/opportunities/watches/${w.id}`}>{w.name}</Link>
                      </h2>
                      <Chip tone={w.newCount ? "ok" : "neutral"}>{w.newCount ? `${w.newCount} new` : "Nothing new"}</Chip>
                    </div>
                    <div className="spread" style={{ alignItems: "center" }}>
                      <span className="muted small">
                        {about !== w.name && `${about} · `}Last looked {fmtWhen(w.seenUntil)}
                      </span>
                      <form action={watchDeleteAction.bind(null, w.id)}>
                        <PendingButton className="small" confirm={`Delete the watch “${w.name}”?`}>
                          Delete
                        </PendingButton>
                      </form>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState title="You aren't watching anything yet" icon="bell">
              <p>Describe the work you want to hear about, or press “Watch this search” on any live tender search.</p>
            </EmptyState>
          )}
        </div>
        <aside className="op-side">
          <section className="op-panel" aria-labelledby="add-h">
            <h2 id="add-h" style={{ fontSize: "1.05rem" }}>
              Add a watch
            </h2>
            <form action={watchCreateAction} className="stack">
              <input type="hidden" name="back" value="/opportunities/watches" />
              <label>
                Work
                <input name="keywords" maxLength={300} placeholder="e.g. drainage, road resurfacing" defaultValue={watches.length ? "" : profile.services.slice(0, 6).join(", ")} />
                <span className="hint">Separate with commas. Any one is enough.</span>
              </label>
              <label>
                Region
                <input name="geography" maxLength={200} placeholder="e.g. Yorkshire, Wales" />
              </label>
              <label>
                Buyer
                <input name="buyer" maxLength={200} placeholder="e.g. Leeds" />
              </label>
              <label>
                Type
                <select name="type">
                  {TENDER_TYPES.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Name <span className="hint">(optional)</span>
                <input name="name" maxLength={120} />
              </label>
              <PendingButton className="primary">Watch</PendingButton>
            </form>
          </section>
        </aside>
      </div>
    </>
  );
}
