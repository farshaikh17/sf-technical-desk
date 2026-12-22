import { notFound } from "next/navigation";
import { watchOpenAction, watchSeenAction } from "../../actions";
import { PendingButton } from "@/components/opportunities/client";
import { DeadlineChip } from "@/components/opportunities/readiness";
import { Chip, EmptyState, ExtLink, ScoreRing } from "@/components/opportunities/ui";
import { BackLink, Flash, type SearchParams } from "@/components/ui";
import { checkDeadline, fmtDate } from "@/core/opportunities/dates";
import { deadlineOf, tenderQuery, tenders } from "@/core/opportunities/modules/tenders";
import { NotFoundError } from "@/services/opportunities/items";
import { watchMatches, type WatchMatch } from "@/services/opportunities/watches";
import { getCtx } from "@/services/request";

export const dynamic = "force-dynamic";

/** Most older matches listed under the new ones. */
const SHOW = 100;

function Match({ watchId, m, now }: { watchId: string; m: WatchMatch; now: Date }) {
  const { item } = m;
  const open = watchOpenAction.bind(null, watchId, item.key);
  return (
    <li className="op-card">
      <ScoreRing match={m.match} />
      <div style={{ minWidth: 0 }}>
        <div className="row" style={{ gap: ".35rem", marginBottom: ".25rem" }}>
          {m.isNew && <Chip tone="ok">New</Chip>}
          <DeadlineChip check={checkDeadline(deadlineOf(item), now)} />
        </div>
        <h3>{item.title}</h3>
        {item.subtitle && <div className="sub">{item.subtitle}</div>}
        <dl className="facts">
          {(["budget", "geography"] as const).map((k) => {
            const text = tenders.formatField(k, item.fields[k]);
            return (
              <div key={k}>
                <dt>{tenders.fieldLabels[k]}</dt>
                <dd className={text === "Unknown" ? "op-unknown" : undefined}>{text}</dd>
              </div>
            );
          })}
          <div>
            <dt>Published</dt>
            <dd>{fmtDate(item.publishedAt)}</dd>
          </div>
        </dl>
        {m.match.reasons.length > 0 && <p className="why">{m.match.reasons.slice(0, 2).join(" ")}</p>}
        <div className="actions">
          <form action={open} className="row">
            <PendingButton className="small primary" pending="Opening…">
              Details &amp; evidence
            </PendingButton>
          </form>
          <form action={open}>
            <input type="hidden" name="save" value="1" />
            <PendingButton className="small" pending="Saving…">
              Save to bid board
            </PendingButton>
          </form>
          {item.sourceUrl && <ExtLink href={item.sourceUrl}>Source</ExtLink>}
        </div>
      </div>
    </li>
  );
}

export default async function WatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const ctx = await getCtx();
  const now = new Date();
  let found;
  try {
    found = await watchMatches(ctx, id, now);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { watch, matches } = found;
  const fresh = matches.filter((m) => m.isNew);
  const older = matches.filter((m) => !m.isNew);
  const about = tenders.describeQuery(tenderQuery.parse(watch.query));
  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/opportunities/watches">All watches</BackLink>
      <div className="op-head">
        <div>
          <h1>{watch.name}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {about !== watch.name && `${about} · `}
            {fresh.length} new, {matches.length} open in total
          </p>
        </div>
        {fresh.length > 0 && (
          <form action={watchSeenAction.bind(null, id)}>
            <input type="hidden" name="back" value={`/opportunities/watches/${id}`} />
            <input type="hidden" name="until" value={now.toISOString()} />
            <PendingButton>Mark all as seen</PendingButton>
          </form>
        )}
      </div>
      {matches.length === 0 ? (
        <EmptyState title="No open notice matches yet" icon="bell">
          <p>This watch checks every notice the background sync reads, so new ones will appear here.</p>
        </EmptyState>
      ) : (
        <>
          {fresh.length > 0 && (
            <>
              <h2>New</h2>
              <ol className="op-results">
                {fresh.map((m) => (
                  <Match key={m.item.key} watchId={id} m={m} now={now} />
                ))}
              </ol>
            </>
          )}
          {older.length > 0 && (
            <>
              <h2>Seen before, still open</h2>
              <ol className="op-results">
                {older.slice(0, SHOW).map((m) => (
                  <Match key={m.item.key} watchId={id} m={m} now={now} />
                ))}
              </ol>
              {older.length > SHOW && <p className="muted">The best {SHOW} of {older.length} are shown. Narrow the watch to see fewer.</p>}
            </>
          )}
        </>
      )}
    </>
  );
}
