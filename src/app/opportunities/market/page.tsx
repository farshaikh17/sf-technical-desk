/** Market: who buys, who wins, which contracts end soon and what is planned, from published awards. */
import Link from "next/link";
import { AwardsTable, OrgRanking } from "@/components/opportunities/market";
import { Banner, EmptyState, ExtLink } from "@/components/opportunities/ui";
import { one, type SearchParams } from "@/components/ui";
import { fmtDate } from "@/core/opportunities/dates";
import { pounds } from "@/core/opportunities/market";
import { phrases } from "@/core/opportunities/text";
import { coverageText, getMarket, MAX_AWARDS } from "@/services/opportunities/market";
import { getProfile } from "@/services/opportunities/profile";
import { getCtx } from "@/services/request";

export const dynamic = "force-dynamic";

export default async function MarketPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const profile = await getProfile(ctx);
  // First visit: start from the company's own services.
  const work = one(sp.work) ?? profile.services.join(", ");
  const region = (one(sp.region) ?? "").trim().slice(0, 100);
  const m = await getMarket(ctx.db, { phrases: phrases(work.slice(0, 500)), region: region || undefined });
  const f = m.figures;
  return (
    <>
      <h1>Market</h1>
      <p className="intro">Who buys your kind of work, who wins it, and which contracts are likely to come up again.</p>
      <form className="op-panel op-inline-form" method="get">
        <label>
          Work
          <input name="work" defaultValue={work} maxLength={500} placeholder="e.g. drainage, refurbishment (blank for everything)" />
        </label>
        <label>
          Region
          <input name="region" defaultValue={region} maxLength={100} placeholder="e.g. North West" />
        </label>
        <button type="submit" className="primary">
          Show
        </button>
      </form>
      <p className="muted small">
        {coverageText(m.covered)}
        {m.capped && ` Only the newest ${MAX_AWARDS.toLocaleString("en-GB")} matching awards are counted.`}
      </p>
      {!m.covered ? (
        <EmptyState title="No contract awards yet" icon="market">
          <p>
            The background sync collects them. <Link href="/opportunities/sources">Start the first sync on the Sources page</Link>.
          </p>
        </EmptyState>
      ) : f.awards === 0 && !m.planned.length ? (
        <EmptyState title="No published award matches" icon="market">
          <p>Try fewer or broader words, or leave the region blank.</p>
        </EmptyState>
      ) : (
        <>
          <dl className="op-stats">
            {[
              [f.awards.toLocaleString("en-GB"), "Contracts awarded"],
              [f.buyers.toLocaleString("en-GB"), "Buyers"],
              [f.suppliers.toLocaleString("en-GB"), "Winning firms"],
              [f.valued ? pounds(f.medianValue) : "–", f.valued ? `Typical value (median of ${f.valued})` : "Typical value not published"],
              [f.withBids ? String(f.medianBids) : "–", f.withBids ? `Bids per contract (median of ${f.withBids})` : "Bid numbers not published"],
            ].map(([n, label]) => (
              <div key={label} className="op-stat">
                <dd className="n">{n}</dd>
                <dt className="t">{label}</dt>
              </div>
            ))}
          </dl>
          <div className="op-two">
            <section className="op-panel" aria-labelledby="buyers-h">
              <h2 id="buyers-h">Who buys it</h2>
              <OrgRanking side="buyer" orgs={m.buyers.slice(0, 10)} empty="No buyers in this selection." />
            </section>
            <section className="op-panel" aria-labelledby="winners-h">
              <h2 id="winners-h">Who wins it</h2>
              <OrgRanking side="supplier" orgs={m.suppliers.slice(0, 10)} empty="No winners in this selection." />
            </section>
          </div>
          <section className="op-section" aria-labelledby="ending-h">
            <h2 id="ending-h">Contracts ending in the next 18 months</h2>
            <p className="muted small">These may be let again. The date is the published end date, and any extension would move it.</p>
            {m.ending.length ? <AwardsTable rows={m.ending} max={30} caption="Contracts ending soon" ends /> : <p className="muted">None with a published end date in that period.</p>}
            {m.ending.length > 30 && <p className="muted small">The first 30 are shown. Add a region or narrower words to see others.</p>}
          </section>
          <section className="op-section" aria-labelledby="planned-h">
            <h2 id="planned-h">Announced, not open yet</h2>
            {m.planned.length ? (
              <div className="op-panel">
              <ul className="plain">
                {m.planned.slice(0, 15).map((p) => (
                  <li key={p.key}>
                    {p.sourceUrl ? <ExtLink href={p.sourceUrl}>{p.title}</ExtLink> : p.title}
                    <div className="muted small">
                      {p.subtitle} · published {fmtDate(p.publishedAt)}
                    </div>
                  </li>
                ))}
              </ul>
              </div>
            ) : (
              <p className="muted">No planning notice matches.</p>
            )}
            {m.planned.length > 15 && <p className="muted small">The newest 15 of {m.planned.length} are shown.</p>}
          </section>
          {m.recent.length > 0 && (
            <section className="op-section" aria-labelledby="recent-h">
              <h2 id="recent-h">Latest awards</h2>
              <AwardsTable rows={m.recent} max={25} caption="Latest awards" />
            </section>
          )}
          <Banner tone="info" title="How to read this">
            <p style={{ margin: 0 }}>Totals add up published values of ordinary contracts only. Framework ceilings, values shared by several suppliers and unpublished values are left out, so real spending is higher.</p>
          </Banner>
        </>
      )}
    </>
  );
}
