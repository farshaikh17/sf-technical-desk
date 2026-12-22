/** One buyer or supplier: everything published about it in the award history. */
import { notFound } from "next/navigation";
import { AwardsTable, OrgRanking } from "@/components/opportunities/market";
import { ExtLink } from "@/components/opportunities/ui";
import { BackLink } from "@/components/ui";
import { byOrg, figures, leftOut, pounds } from "@/core/opportunities/market";
import { fmtDate } from "@/core/opportunities/dates";
import { awardCoverage, coverageText, findAwards } from "@/services/opportunities/market";
import { getCtx } from "@/services/request";

export const dynamic = "force-dynamic";

export default async function OrgPage({ params }: { params: Promise<{ side: string; key: string }> }) {
  const { side, key: raw } = await params;
  if (side !== "buyer" && side !== "supplier") notFound();
  let key: string;
  try {
    key = decodeURIComponent(raw);
  } catch {
    notFound();
  }
  const ctx = await getCtx();
  const [rows, covered] = await Promise.all([findAwards(ctx.db, side === "buyer" ? { buyerKey: key } : { supplierKey: key }), awardCoverage(ctx.db)]);
  if (!rows.length) notFound();
  const [org] = byOrg(rows, side);
  const other = side === "buyer" ? "supplier" : "buyer";
  const partners = byOrg(rows, other);
  const f = figures(rows);
  const cats = [...new Set(org.rows.flatMap((r) => r.cpv))];
  return (
    <>
      <BackLink href="/opportunities/market">Market</BackLink>
      <p className="op-eyebrow muted small" style={{ margin: 0 }}>
        {side === "buyer" ? "Buyer" : "Supplier"}
      </p>
      <h1>{org.name}</h1>
      <p className="muted">
        {[org.place, org.region, org.scale === "sme" ? "Small or medium-sized" : org.scale === "large" ? "Large" : null].filter(Boolean).join(" · ")}
      </p>
      <p className="row">
        {org.companyNumber && <ExtLink href={`https://find-and-update.company-information.service.gov.uk/company/${encodeURIComponent(org.companyNumber)}`}>Companies House</ExtLink>}
        {org.url && <ExtLink href={org.url}>Website</ExtLink>}
      </p>
      <dl className="op-stats">
        {[
          [String(org.awards), side === "buyer" ? "Contracts awarded" : "Contracts won"],
          [String(partners.length), side === "buyer" ? "Suppliers appointed" : "Buyers"],
          [org.valued ? pounds(org.value) : "–", org.valued ? ["Published value", leftOut(org)].filter(Boolean).join("; ") : "No contract value to add up"],
          [f.withBids ? String(f.medianBids) : "–", f.withBids ? `Bids per contract (median of ${f.withBids})` : "Bid numbers not published"],
          [fmtDate(org.latest), "Latest award"],
        ].map(([n, label]) => (
          <div key={label} className="op-stat">
            <dd className="n">{n}</dd>
            <dt className="t">{label}</dt>
          </div>
        ))}
      </dl>
      <div className="op-two">
        <section className="op-panel" aria-labelledby="partners-h">
          <h2 id="partners-h">{side === "buyer" ? "Who it appoints" : "Who it works for"}</h2>
          <OrgRanking side={other} orgs={partners.slice(0, 12)} empty="None published." />
        </section>
        <section className="op-panel" aria-labelledby="cats-h">
          <h2 id="cats-h">Kinds of work</h2>
          {cats.length ? (
            <ul>
              {cats.slice(0, 15).map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">No categories published.</p>
          )}
        </section>
      </div>
      <section className="op-section" aria-labelledby="awards-h">
        <h2 id="awards-h">Contracts</h2>
        <AwardsTable rows={(side === "buyer" ? rows : org.rows)} max={100} caption={`Contracts of ${org.name}`} show={other} />
        {(side === "buyer" ? rows : org.rows).length > 100 && <p className="muted small">Up to 100 of the newest are shown.</p>}
      </section>
      <p className="muted small">{coverageText(covered)} The figures say nothing about quality of work.</p>
    </>
  );
}
