/**
 * Live suppliers: firms named as winners in published UK contract awards. Shows what each has actually
 * been appointed to do, for whom and for how much. It says nothing about price, capacity or quality,
 * so those stay unknown.
 */
import { itemKey } from "@/core/opportunities/dedup";
import { fromSource, known, unknown } from "@/core/opportunities/fields";
import { awardValue, byOrg, leftOut, pounds, type OrgSummary } from "@/core/opportunities/market";
import type { SupplierQuery, WonWork } from "@/core/opportunities/modules/suppliers";
import { phrases } from "@/core/opportunities/text";
import type { Evidence, NormalizedItem } from "@/core/opportunities/types";
import { fmtDate } from "@/core/opportunities/dates";
import { HOST } from "./find-a-tender";
import type { AwardRecord, Provider } from "./types";

const ID = "award-suppliers";
const LABEL = "Contract award notice";

function toItem(o: OrgSummary, now: Date, period: string): NormalizedItem {
  const newest = o.rows[0];
  const ev = (r: AwardRecord, quote: string | null): Evidence => ({ kind: "published", provider: ID, sourceUrl: r.noticeUrl, retrievedAt: now.toISOString(), publishedAt: r.publishedAt, quote, label: LABEL });
  const counted = (quote: string): Evidence => ({ kind: "computed", provider: ID, sourceUrl: newest.noticeUrl, retrievedAt: now.toISOString(), publishedAt: newest.publishedAt, quote, label: `Counted from ${o.awards} award${o.awards === 1 ? "" : "s"} published ${period}` });
  const work: WonWork[] = o.rows.slice(0, 8).map((r) => ({ title: r.title, buyer: r.buyer, date: r.publishedAt.slice(0, 10), value: awardValue(r), url: r.noticeUrl, about: [...r.cpv, r.description?.slice(0, 400) ?? ""].join(". ") }));
  const cats = [...new Set(o.rows.flatMap((r) => r.cpv))].slice(0, 12);
  const town = (o.place ?? "").split(",").map((x) => x.trim()).filter(Boolean).join(", ");
  const place = [...new Set([town, o.region])].filter(Boolean).join(", ");
  const total = o.valued ? [`${pounds(o.value)} across ${o.valued} contract${o.valued === 1 ? "" : "s"}`, leftOut(o)].filter(Boolean).join("; ") : null;
  return {
    module: "suppliers",
    key: itemKey("suppliers", { name: o.name, extra: o.companyNumber ?? o.region }),
    provider: ID,
    mode: "live",
    title: o.name,
    subtitle: place || null,
    sourceUrl: newest.noticeUrl,
    retrievedAt: now.toISOString(),
    publishedAt: newest.publishedAt,
    links: [
      { label: `Newest award: ${newest.title.slice(0, 90)}`, url: newest.noticeUrl, kind: "source" },
      ...(o.companyNumber ? [{ label: "Companies House record", url: `https://find-and-update.company-information.service.gov.uk/company/${encodeURIComponent(o.companyNumber)}`, kind: "source" as const }] : []),
      ...(o.url ? [{ label: "Website given in the notice", url: o.url, kind: "website" as const }] : []),
    ],
    fields: {
      location: fromSource(place || null, ev(newest, place)),
      companyNumber: o.companyNumber ? known(o.companyNumber, ev(newest, o.companyNumber)) : unknown("Not given in the notices"),
      size: o.scale ? known(o.scale === "sme" ? "Small or medium-sized (SME)" : "Large", ev(newest, o.scale)) : unknown("Not given in the notices"),
      wonWork: known(work, o.rows.slice(0, 8).map((r) => ev(r, r.title))),
      awardCount: known(o.awards, counted(`${o.awards} awards`), String(o.awards)),
      awardTotal: total ? known(total, counted(total)) : unknown("Only frameworks, shared awards or unpublished values"),
      publicBuyers: known(o.partners.slice(0, 15), counted(o.partners.slice(0, 15).join("; "))),
      products: fromSource(cats, ev(newest, cats.join("; "))),
      certifications: unknown("Not part of award notices: ask the supplier for certificates"),
      leadTime: unknown("Not published: ask the supplier"),
      pricing: unknown("Not published: ask for a quotation"),
      website: o.url ? known(o.url, ev(newest, o.url)) : unknown("Not given in the notices"),
      lastChecked: known(now.toISOString().slice(0, 10), counted("Read by the background sync")),
    },
  };
}

export const awardSuppliers: Provider<SupplierQuery> = {
  id: ID,
  name: "Public contract winners (UK)",
  module: "suppliers",
  mode: "live",
  description: "Firms named as suppliers in contract awards on Find a Tender, with the work they won, the buyers and the published values.",
  homepage: `https://${HOST}/`,
  licence: "Open Government Licence v3.0",
  licenceUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
  attribution: "Contains public sector information licensed under the Open Government Licence v3.0 (Find a Tender Service, Cabinet Office).",
  allowHosts: [],
  storagePolicy: "OGL v3.0: may be stored, adapted and redistributed with attribution. Contact people in the notices are not stored.",
  coverage: () => "UK firms that won a public contract published on Find a Tender during the period the background sync has read. Firms with only private work, and subcontractors, don't appear. Winning a contract is not a quality check.",
  coverageSummary: () => "Live = UK firms named in published public contract awards. They have won this kind of work, but nothing here vouches for their quality or price.",
  available: () => ({ ok: true }),
  search: async (q, io) => {
    const covered = await io.market?.covered();
    if (!covered) return { items: [], warnings: ["Nothing has been read yet, so this is not a real “no matches”. Start the first sync from the Sources page."], coverage: "No contract awards have been read yet. Start the first sync from the Sources page." };
    const rows = await io.market!.awards({ phrases: [...phrases(q.product ?? ""), ...q.capabilities] });
    const period = `${fmtDate(covered.from.slice(0, 10))} to ${fmtDate(covered.to.slice(0, 10))}`;
    const region = q.region?.toLowerCase();
    const orgs = byOrg(rows, "supplier").filter((o) => !region || `${o.place} ${o.region}`.toLowerCase().includes(region) || /^(uk|united kingdom|gb|great britain)$/.test(region));
    return {
      items: orgs.slice(0, 400).map((o) => toItem(o, io.now, period)),
      warnings: [],
      cached: true,
      coverage: `${orgs.length.toLocaleString("en-GB")} firms won matching work in awards published ${period}.`,
    };
  },
};
