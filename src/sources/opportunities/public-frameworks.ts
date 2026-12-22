/**
 * Live frameworks: public framework agreements that are planned, open to bids, or already awarded, from
 * the notices the background sync has read.
 */
import { checkDeadline, fmtDate } from "@/core/opportunities/dates";
import { itemKey } from "@/core/opportunities/dedup";
import { fromSource, known, unknown } from "@/core/opportunities/fields";
import { awardValue } from "@/core/opportunities/market";
import type { SponsorQuery } from "@/core/opportunities/modules/sponsors";
import { fmtMoney, type Money } from "@/core/opportunities/money";
import { deadlineOf } from "@/core/opportunities/modules/tenders";
import type { Evidence, NormalizedItem } from "@/core/opportunities/types";
import { HOST } from "./find-a-tender";
import type { AwardRecord, Provider } from "./types";

const ID = "public-frameworks";

/** "1440 days" → "1440 days (about 4 years)", "2027-04-01 to 2031-03-31" → "1 Apr 2027 to 31 Mar 2031". */
const period = (v: unknown) =>
  String(v)
    .replace(/\b(\d+) days\b/, (all, d) => (Number(d) >= 360 ? `${all} (about ${Math.round(Number(d) / 36.5) / 10} years)` : all))
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => fmtDate(d));

function fromNotice(n: NormalizedItem, planned: boolean): NormalizedItem {
  const f = n.fields;
  const notice = f.framework.evidence[0];
  return {
    ...n,
    module: "sponsors",
    provider: ID,
    key: itemKey("sponsors", { name: n.key, extra: "framework" }),
    fields: {
      frameworkStage: known(planned ? "planned" : "open", { ...notice, quote: planned ? "Planning notice" : "Tender notice" }),
      frameworkBuyer: f.buyer,
      industry: f.category,
      geography: f.geography,
      frameworkScope: f.summary,
      frameworkDeadline: f.deadline?.state === "known" ? f.deadline : (f.participationDeadline ?? f.deadline),
      frameworkValue: f.budget?.state === "known" ? known(`${fmtMoney(f.budget.value as Money)} (estimated maximum)`, f.budget.evidence) : unknown("Not published"),
      frameworkPeriod: f.contractPeriod?.state === "known" ? known([f.contractPeriod.value].flat().map(period).join("; "), f.contractPeriod.evidence) : unknown("Not published"),
      frameworkSuppliers: unknown("Not appointed yet"),
    },
  };
}

function fromAwards(rows: AwardRecord[], now: Date): NormalizedItem {
  const [r] = rows;
  const ev = (quote: string | null, x = r): Evidence => ({ kind: "published", provider: ID, sourceUrl: x.noticeUrl, retrievedAt: now.toISOString(), publishedAt: x.publishedAt, quote, label: "Contract award notice" });
  const suppliers = [...new Set(rows.map((x) => x.supplier))].sort();
  const cats = [...new Set(rows.flatMap((x) => x.cpv))].slice(0, 12);
  const regions = [...new Set(rows.flatMap((x) => x.regions))];
  const ends = rows.map((x) => x.endsOn).filter((x): x is string => !!x).sort().at(-1);
  const values = [...new Set(rows.filter((x) => x.value !== null).map(awardValue))];
  const title = rows.length > 1 ? r.title.split(": ")[0] : r.title;
  return {
    module: "sponsors",
    key: itemKey("sponsors", { name: itemKey("tenders", { id: r.ocid }), extra: "framework" }),
    provider: ID,
    mode: "live",
    title,
    subtitle: r.buyer,
    sourceUrl: r.noticeUrl,
    retrievedAt: now.toISOString(),
    publishedAt: r.publishedAt,
    links: [{ label: "Award notice on Find a Tender", url: r.noticeUrl, kind: "notice" }],
    fields: {
      frameworkStage: known("awarded", ev("Contract award notice")),
      frameworkBuyer: known(r.buyer, ev(r.buyer)),
      industry: fromSource(cats, ev(cats.join("; "))),
      geography: fromSource(regions, ev(regions.join("; "))),
      frameworkScope: fromSource(r.description, ev(r.description)),
      frameworkDeadline: unknown("Closed: suppliers are appointed"),
      frameworkValue: values.length ? known(values.slice(0, 6).join("; "), ev(values.join("; ")), undefined, "Usually a ceiling for all orders, not guaranteed work") : unknown("Not published"),
      frameworkPeriod: ends ? known(`Runs to ${fmtDate(ends)}`, ev(ends), ends) : unknown("End date not published"),
      frameworkEnds: ends ? known(ends, ev(ends)) : unknown("Not published"),
      frameworkSuppliers: known(suppliers, rows.slice(0, 5).map((x) => ev(x.supplier, x))),
    },
  };
}

export const publicFrameworks: Provider<SponsorQuery> = {
  id: ID,
  name: "Public frameworks (UK)",
  module: "sponsors",
  mode: "live",
  description: "Framework agreements published on Find a Tender: planned, open to bids, or awarded with the suppliers on them.",
  homepage: `https://${HOST}/`,
  licence: "Open Government Licence v3.0",
  licenceUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
  attribution: "Contains public sector information licensed under the Open Government Licence v3.0 (Find a Tender Service, Cabinet Office).",
  allowHosts: [],
  storagePolicy: "OGL v3.0: may be stored, adapted and redistributed with attribution.",
  coverage: () => "Framework agreements in the Find a Tender notices the background sync has read. A framework awarded before that period, or not marked as one by its buyer, doesn't appear.",
  coverageSummary: () => "Live = frameworks in published UK notices: planned, open to bids, or awarded with their suppliers.",
  available: () => ({ ok: true }),
  search: async (_q, io) => {
    const covered = await io.market?.covered();
    if (!covered) return { items: [], warnings: ["Nothing has been read yet, so this is not a real “no matches”. Start the first sync from the Sources page."], coverage: "No notices have been read yet. Start the first sync from the Sources page." };
    const [notices, awards] = await Promise.all([io.market!.frameworkNotices(), io.market!.awards({ frameworksOnly: true })]);
    const today = io.now.toISOString().slice(0, 10);
    const groups = new Map<string, AwardRecord[]>();
    for (const a of awards) groups.set(a.ocid, [...(groups.get(a.ocid) ?? []), a]);
    const awarded = [...groups.values()].map((rows) => fromAwards(rows, io.now)).filter((it) => !(typeof it.fields.frameworkEnds.value === "string" && it.fields.frameworkEnds.value < today));
    const known = notices.filter((n) => n.planned || checkDeadline(deadlineOf(n.item), io.now).status !== "passed").map((n) => fromNotice(n.item, n.planned));
    const keys = new Set(known.map((k) => k.key));
    return {
      items: [...known, ...awarded.filter((a) => !keys.has(a.key))],
      warnings: [],
      cached: true,
      coverage: `${known.length} planned or open and ${awarded.length} awarded frameworks in notices published ${fmtDate(covered.from.slice(0, 10))} to ${fmtDate(covered.to.slice(0, 10))}.`,
    };
  },
};
