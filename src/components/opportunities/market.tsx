/** Views over published contract awards, shared by the market pages and the tender detail page. */
import Link from "next/link";
import { awardValue, leftOut, pounds, type OrgSummary } from "@/core/opportunities/market";
import { fmtDate } from "@/core/opportunities/dates";
import type { ContractAwardRow } from "@/db/schema";
import { Chip, ExtLink } from "./ui";

export const orgHref = (side: "buyer" | "supplier", key: string) => `/opportunities/market/${side}/${encodeURIComponent(key)}`;

export function AwardsTable({ rows, caption, show = "both", ends = false, max }: { max?: number; rows: ContractAwardRow[]; caption: string; show?: "both" | "buyer" | "supplier"; ends?: boolean }) {
  // One line per award: suppliers sharing it are named together.
  const seen = new Map<string, { first: ContractAwardRow; suppliers: ContractAwardRow[] }>();
  for (const r of rows) {
    const id = show === "buyer" ? r.key : `${r.ocid}|${r.awardId}`;
    const g = seen.get(id);
    if (g) g.suppliers.push(r);
    else seen.set(id, { first: r, suppliers: [r] });
  }
  const awards = [...seen.values()].slice(0, max);
  return (
    <div className="table-wrap">
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Contract</th>
            {show !== "supplier" && <th scope="col">Buyer</th>}
            {show !== "buyer" && <th scope="col">Supplier</th>}
            <th scope="col">Value</th>
            <th scope="col">{ends ? "Ends" : "Published"}</th>
          </tr>
        </thead>
        <tbody>
          {awards.map(({ first: r, suppliers }) => (
            <tr key={r.key}>
              <td className="wrap">
                <ExtLink href={r.noticeUrl}>{r.title}</ExtLink> {r.framework && <Chip tone="info">Framework</Chip>}
              </td>
              {show !== "supplier" && (
                <td className="wrap">
                  <Link href={orgHref("buyer", r.buyerKey)}>{r.buyer}</Link>
                </td>
              )}
              {show !== "buyer" && (
                <td className="wrap">
                  {suppliers.slice(0, 3).map((s, i) => (
                    <span key={s.key}>
                      {i > 0 && ", "}
                      <Link href={orgHref("supplier", s.supplierKey)}>{s.supplier}</Link>
                    </span>
                  ))}
                  {Math.max(r.supplierCount, suppliers.length) > 3 && <span className="muted"> and {Math.max(r.supplierCount, suppliers.length) - 3} more</span>}
                </td>
              )}
              <td>{r.value === null ? <span className="op-unknown">Not published</span> : awardValue(r)}</td>
              <td style={{ whiteSpace: "nowrap" }}>{fmtDate(ends ? r.endsOn : r.publishedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Organisations ranked by number of awards, with a bar that compares them. */
export function OrgRanking({ side, orgs, empty }: { side: "buyer" | "supplier"; orgs: OrgSummary[]; empty: string }) {
  if (!orgs.length) return <p className="muted">{empty}</p>;
  const most = orgs[0].awards;
  return (
    <ol className="op-rank">
      {orgs.map((o) => (
        <li key={o.key}>
          <div className="op-line">
            <Link href={orgHref(side, o.key)}>{o.name}</Link>
            <span className="num">
              {o.awards} award{o.awards === 1 ? "" : "s"}
            </span>
          </div>
          <div className="op-bar" aria-hidden="true">
            <i style={{ width: `${Math.round((o.awards / most) * 100)}%` }} />
          </div>
          <div className="muted small">{o.valued ? [pounds(o.value), leftOut(o)].filter(Boolean).join(" · ") : "No contract value to add up"}</div>
        </li>
      ))}
    </ol>
  );
}
