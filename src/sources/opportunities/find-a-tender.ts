/**
 * Live tenders: UK Find a Tender Service (FTS) public OCDS API.
 *
 *   https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?updatedFrom=…&limit=100
 *
 * Keyless, read-only, published by the Cabinet Office under the Open Government Licence v3.0
 * (reuse and storage allowed with attribution).
 *
 * Coverage — what one search actually reads:
 *  - The API has no keyword, region or deadline search. The app reads every release (all notice
 *    types) updated in the last OPP_FTS_LOOKBACK_DAYS days (default 3), newest first, up to
 *    OPP_FTS_MAX_PAGES pages of 100 (default 20 = 2,000 releases), then filters locally.
 *  - It deliberately does NOT use `stages=tender`: in October 2026 that filter returned only notices
 *    under the old EU-derived regulations (legal basis 32014L00xx) and left out Procurement Act 2023
 *    notices (legal basis 2023/54), which are most new UK tenders. The docs describe `stages` as a
 *    coarse filter only.
 *  - A contracting process is kept only if its newest release in the window is a tender, tender
 *    update or cancellation — so a process that has moved on to award/contract isn't shown as open.
 *    Its tender releases in the window are read together: an update often repeats only what changed.
 *  - When the background sync (services/opportunities/sync.ts) has read further than that, a search
 *    only reads what was updated since.
 *  - Open notices found by the sync or any search are remembered until they close (services/opportunities/
 *    tender-index.ts), so coverage grows beyond the window with use. A tender published before the
 *    first search and not updated since is still NOT seen. Notices published only
 *    on Contracts Finder or devolved portals, and private-sector RFPs, are not included. (Procurement
 *    Act notices marked "below threshold" do appear on Find a Tender and are included.)
 * Pages are cached for 30 minutes to respect the service.
 */
import { z } from "zod";
import { parseDeadline } from "@/core/opportunities/dates";
import { itemKey, mergeOlder } from "@/core/opportunities/dedup";
import { fromSource, known, unknown } from "@/core/opportunities/fields";
import type { Money } from "@/core/opportunities/money";
import { postcodeRegion } from "@/core/opportunities/uk-regions";
import type { TenderQuery } from "@/core/opportunities/modules/tenders";
import type { Evidence, Link, NormalizedItem } from "@/core/opportunities/types";
import { ProviderError, type Provider } from "./types";

export const HOST = "www.find-tender.service.gov.uk";
export const BASE = `https://${HOST}/api/1.0/ocdsReleasePackages`;
export const PAGE_SIZE = 100;
export const ID = "find-a-tender";

const envInt = (name: string, d: number, lo: number, hi: number) => {
  const n = Math.round(Number(process.env[name]));
  return Number.isFinite(n) && n >= lo && n <= hi ? n : d;
};
/** Days of updates read per search (1–14). */
export const lookbackDays = () => envInt("OPP_FTS_LOOKBACK_DAYS", 3, 1, 14);
/** Pages of 100 releases read per search (1–50). */
export const maxPages = () => envInt("OPP_FTS_MAX_PAGES", 20, 1, 50);

/** One line, always visible before a live search. */
export function coverageSummary(): string {
  return `Live = Find a Tender notices updated in the last ${lookbackDays()} day${lookbackDays() === 1 ? "" : "s"} plus open ones found by earlier searches — not every open UK tender.`;
}

/** Plain statement of coverage, shown before a live search and next to its results. */
export function coverageStatement(): string {
  return `Find a Tender (UK public sector: Procurement Act 2023 notices, including those marked below threshold, plus older-regime notices still being updated). Each live search reads notices updated in the last ${lookbackDays()} day${lookbackDays() === 1 ? "" : "s"} (newest first, at most ${(maxPages() * PAGE_SIZE).toLocaleString("en-GB")} releases), adds still-open notices found by earlier searches, and filters them here. Tenders no search has read, notices published only on Contracts Finder or devolved portals (e.g. Public Contracts Scotland, Sell2Wales, eTendersNI), private-sector RFPs and other countries are not included.`;
}

export const TENDER_TAGS = new Set(["tender", "tenderUpdate", "tenderAmendment", "tenderCancellation"]);

/** Which service a release came from: the same data standard, different addresses. */
export interface ReleaseSource {
  id: string;
  name: string;
  noticeUrl: (r: ReleaseT) => string;
}
const FTS: ReleaseSource = { id: ID, name: "Find a Tender", noticeUrl: (r) => `https://${HOST}/Notice/${encodeURIComponent(r.id)}` };

/** UK NUTS level-1 codes → region names (deterministic lookup, so "Scotland" finds UKM… notices). */
export const NUTS1: Record<string, string> = {
  UKC: "North East England",
  UKD: "North West England",
  UKE: "Yorkshire and the Humber",
  UKF: "East Midlands",
  UKG: "West Midlands",
  UKH: "East of England",
  UKI: "London",
  UKJ: "South East England",
  UKK: "South West England",
  UKL: "Wales",
  UKM: "Scotland",
  UKN: "Northern Ireland",
};

export const region = (code: string | undefined | null) => {
  if (!code) return null;
  const name = NUTS1[code.slice(0, 3).toUpperCase()];
  return name ? `${code} (${name})` : code === "UK" ? "United Kingdom" : code;
};

export const Value = z.object({ amount: z.number().nullish(), amountGross: z.number().nullish(), currency: z.string().nullish() }).partial();
const Selection = z
  .object({
    description: z.string().nullish(),
    criteria: z.array(z.object({ type: z.string().nullish(), description: z.string().nullish(), minimum: z.string().nullish() }).partial()).nullish(),
  })
  .partial();
const Period = z.object({ startDate: z.string().nullish(), endDate: z.string().nullish(), durationInDays: z.number().nullish() }).partial();
const Lot = z
  .object({
    title: z.string().nullish(),
    description: z.string().nullish(),
    value: Value.nullish(),
    contractPeriod: Period.nullish(),
    selectionCriteria: Selection.nullish(),
    suitability: z.object({ sme: z.boolean().nullish(), vcse: z.boolean().nullish() }).partial().nullish(),
  })
  .partial();
export const Release = z
  .object({
    ocid: z.string(),
    id: z.string(),
    date: z.string().nullish(),
    tag: z.array(z.string()).nullish(),
    buyer: z.object({ name: z.string().nullish() }).partial().nullish(),
    parties: z
      .array(
        z
          .object({
            name: z.string().nullish(),
            roles: z.array(z.string()).nullish(),
            address: z.object({ region: z.string().nullish(), locality: z.string().nullish(), countryName: z.string().nullish() }).partial().nullish(),
          })
          .partial(),
      )
      .nullish(),
    tender: z
      .object({
        title: z.string().nullish(),
        description: z.string().nullish(),
        status: z.string().nullish(),
        mainProcurementCategory: z.string().nullish(),
        procurementMethodDetails: z.string().nullish(),
        classification: z.object({ id: z.string().nullish(), description: z.string().nullish() }).partial().nullish(),
        additionalClassifications: z.array(z.object({ description: z.string().nullish() }).partial()).nullish(),
        techniques: z.object({ hasFrameworkAgreement: z.boolean().nullish() }).partial().nullish(),
        communication: z.object({ futureNoticeDate: z.string().nullish() }).partial().nullish(),
        suitability: z.object({ sme: z.boolean().nullish(), vcse: z.boolean().nullish() }).partial().nullish(),
        items: z
          .array(
            z
              .object({
                additionalClassifications: z.array(z.object({ description: z.string().nullish() }).partial()).nullish(),
                deliveryAddresses: z.array(z.object({ region: z.string().nullish(), postalCode: z.string().nullish(), countryName: z.string().nullish() }).partial()).nullish(),
              })
              .partial(),
          )
          .nullish(),
        lots: z.array(Lot).nullish(),
        value: Value.nullish(),
        tenderPeriod: z.object({ endDate: z.string().nullish() }).partial().nullish(),
        enquiryPeriod: z.object({ endDate: z.string().nullish() }).partial().nullish(),
        /** Two-stage procedures: when to ask to take part. */
        expressionOfInterestDeadline: z.string().nullish(),
        contractPeriod: Period.nullish(),
        submissionMethod: z.array(z.string()).nullish(),
        submissionMethodDetails: z.string().nullish(),
        eligibilityCriteria: z.string().nullish(),
        selectionCriteria: Selection.nullish(),
        documents: z.array(z.object({ id: z.union([z.string(), z.number()]).nullish(), format: z.string().nullish(), documentType: z.string().nullish(), title: z.string().nullish(), url: z.string().nullish() }).partial()).nullish(),
      })
      .partial()
      .nullish()
      .default({}),
  })
  .passthrough();
export type ReleaseT = z.infer<typeof Release>;

export const Package = z.object({ releases: z.array(z.unknown()), links: z.object({ next: z.string().nullish() }).partial().nullish() }).passthrough();

export const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.map((x) => x?.trim()).filter((x): x is string => !!x))];

type ValueT = z.infer<typeof Value>;

/** Published amounts, before VAT where the notice gives both. 0 or less is a placeholder, not a budget. */
export function moneyOf(v: ValueT | null | undefined): { money: Money; vat: string } | null {
  const net = typeof v?.amount === "number" && v.amount > 0 ? v.amount : null;
  const gross = typeof v?.amountGross === "number" && v.amountGross > 0 ? v.amountGross : null;
  const n = net ?? gross;
  if (!v || n === null) return null;
  const vat = net === null ? "including VAT" : gross !== null && gross !== net ? `excluding VAT; ${gross} including VAT` : "";
  return { money: { raw: `${n} ${v.currency ?? ""}`.trim(), currency: v.currency ?? null, min: n, max: n, qualifier: "exact" }, vat };
}

function criteriaOf(s: z.infer<typeof Selection> | null | undefined): string[] {
  return uniq([
    s?.description,
    ...(s?.criteria ?? []).map((c) => {
      const text = uniq([c.description, c.minimum && `Minimum: ${c.minimum}`]).join(" ");
      return text ? `${c.type ? `${c.type}: ` : ""}${text}` : null;
    }),
  ]);
}

function periodText(p: z.infer<typeof Period> | null | undefined): string | null {
  const from = p?.startDate?.slice(0, 10);
  const to = p?.endDate?.slice(0, 10);
  const days = p?.durationInDays ? `${p.durationInDays} days` : "";
  const dates = from && to ? `${from} to ${to}` : from ? `from ${from}` : to ? `until ${to}` : "";
  return dates && days ? `${dates} (${days})` : dates || days || null;
}

const byLot = (lots: z.infer<typeof Lot>[], of: (l: z.infer<typeof Lot>) => string[]) => {
  const all = lots.map((l) => of(l));
  const same = all.every((x) => x.join("\n") === all[0]?.join("\n"));
  return same ? (all[0] ?? []) : lots.flatMap((l, i) => all[i].map((x) => `${l.title?.trim() || `Lot ${i + 1}`}: ${x}`));
};

/** One contracting process from its tender releases, newest first: what the newest leaves out comes from the ones before it. */
export function normalizeProcess(releases: ReleaseT[], now: Date, source: ReleaseSource = FTS): NormalizedItem {
  return releases.slice(1).reduce((it, r) => mergeOlder(it, normalizeRelease(r, now, source)), normalizeRelease(releases[0], now, source));
}

export function normalizeRelease(r: ReleaseT, now: Date, source: ReleaseSource = FTS): NormalizedItem {
  const t = r.tender ?? {};
  const noticeUrl = source.noticeUrl(r);
  const publishedAt = r.date ?? null;
  const ev = (quote: string | null, label = "Notice data (OCDS)"): Evidence => ({
    kind: "published",
    provider: source.id,
    sourceUrl: noticeUrl,
    retrievedAt: now.toISOString(),
    publishedAt,
    quote: quote ? quote.slice(0, 1200) : null,
    label,
  });
  const buyerParty = r.parties?.find((p) => p.roles?.includes("buyer"));
  const buyer = r.buyer?.name ?? buyerParty?.name ?? null;
  // "Everywhere" is published as a list of countries and continents: keep only the United Kingdom from it.
  const country = (d: { countryName?: string | null }, all: { countryName?: string | null }[]) =>
    all.some((x) => /rest of the world/i.test(x.countryName ?? "")) && !/united kingdom/i.test(d.countryName ?? "") ? null : d.countryName;
  const geography = uniq([
    region(buyerParty?.address?.region),
    buyerParty?.address?.locality,
    buyerParty?.address?.countryName,
    ...(t.items ?? []).flatMap((i) => (i.deliveryAddresses ?? []).flatMap((d, _, all) => [region(d.region), postcodeRegion(d.postalCode), d.region ? null : country(d, all)])),
  ]);
  const categories = uniq([t.classification?.description, ...(t.additionalClassifications ?? []).map((c) => c.description), ...(t.items ?? []).flatMap((i) => (i.additionalClassifications ?? []).map((c) => c.description))]);
  const deadlineRaw = t.tenderPeriod?.endDate ?? null;
  const deadline = parseDeadline(deadlineRaw);
  const clarRaw = t.enquiryPeriod?.endDate ?? null;
  const clar = parseDeadline(clarRaw);
  const eoiRaw = t.expressionOfInterestDeadline ?? null;
  const eoi = parseDeadline(eoiRaw);
  const lots = t.lots ?? [];
  // A single lot's value is the contract's value; several lots' values are listed with the scope instead.
  const value = moneyOf(t.value) ?? (lots.length === 1 ? moneyOf(lots[0].value) : null);
  const zeroValue = !value && [t.value?.amount, t.value?.amountGross].some((n) => typeof n === "number" && n <= 0);
  const eligibility = uniq([t.eligibilityCriteria, ...criteriaOf(t.selectionCriteria), ...byLot(lots, (l) => criteriaOf(l.selectionCriteria))]);
  const suitable = byLot(lots.length ? lots : [{ suitability: t.suitability }], (l) => {
    const who = [l.suitability?.sme && "Small and medium-sized enterprises", l.suitability?.vcse && "Voluntary, community and social enterprises"].filter(Boolean);
    return who.length ? [who.join("; ")] : [];
  });
  const period = uniq([periodText(t.contractPeriod), ...byLot(lots, (l) => uniq([periodText(l.contractPeriod)]))]);
  // A cancellation notice often carries no status, or a misleading "complete".
  const cancelled = (r.tag ?? []).includes("tenderCancellation");
  const status = cancelled && !/cancel|withdraw|unsuccessful/i.test(t.status ?? "") ? "cancelled" : (t.status ?? null);
  const statusQuote = cancelled ? uniq(["Cancellation notice", t.status && `status: ${t.status}`]).join(", ") : status;
  const docs = (t.documents ?? []).filter((d) => d.url && /^https:\/\//i.test(d.url));
  const scope = uniq(
    lots.map((l) => {
      const v = lots.length > 1 ? moneyOf(l.value) : null;
      return [[l.title, l.description].filter(Boolean).join(": "), v && `Lot value: ${v.money.raw}${v.vat ? ` (${v.vat})` : ""}`].filter(Boolean).join("\n");
    }),
  ).join("\n\n");
  const submission = uniq([...(t.submissionMethod ?? []).map((s) => s.replace(/([a-z])([A-Z])/g, "$1 $2")), t.submissionMethodDetails]).join(" — ");
  const links: Link[] = [
    { label: `Original notice on ${source.name}`, url: noticeUrl, kind: "notice" },
    ...docs.map((d) => ({ label: docLabel(d), url: d.url!, kind: "attachment" as const })),
    ...(t.submissionMethodDetails && /^https?:\/\//i.test(t.submissionMethodDetails) ? [{ label: "Submission portal", url: t.submissionMethodDetails, kind: "submission" as const }] : []),
  ];
  return {
    module: "tenders",
    key: itemKey("tenders", { id: r.ocid }),
    provider: source.id,
    mode: "live",
    title: t.title ?? "(untitled notice)",
    subtitle: buyer,
    sourceUrl: noticeUrl,
    retrievedAt: now.toISOString(),
    publishedAt,
    links,
    fields: {
      buyer: fromSource(buyer, ev(buyer)),
      reference: known(r.id, ev(r.id)),
      noticeStatus: fromSource(status, ev(statusQuote), statusQuote, `As listed by ${source.name} on ${now.toISOString().slice(0, 10)}`),
      opportunityType: fromSource(t.mainProcurementCategory, ev(t.mainProcurementCategory ?? null)),
      procedure: fromSource(t.procurementMethodDetails, ev(t.procurementMethodDetails ?? null)),
      framework: t.techniques?.hasFrameworkAgreement ? known("Yes: suppliers are appointed to a framework, then receive or compete for orders", ev("hasFrameworkAgreement: true")) : unknown("Not marked as a framework"),
      category: fromSource(categories, ev(categories.join(", "))),
      geography: fromSource(geography, ev(geography.join(", "), "Notice data (OCDS) — NUTS codes with region names added")),
      summary: fromSource(t.description, ev(t.description ?? null)),
      scope: scope ? known(scope, ev(scope)) : unknown("No lot details published"),
      publishedOn: publishedAt ? known(publishedAt.slice(0, 10), ev(publishedAt), publishedAt) : unknown(),
      deadline: deadline ? known(deadline, ev(deadline.raw), deadline.raw, deadline.notes.join("; ") || undefined) : unknown("Deadline not published in the notice data"),
      participationDeadline: eoi
        ? known(eoi, ev(eoi.raw), eoi.raw, ["Ask to take part by this date; the date for the full tender comes later", ...eoi.notes].join("; "))
        : unknown(),
      clarificationDeadline: clar ? known(clar, ev(clar.raw), clar.raw, clar.notes.join("; ") || undefined) : unknown(),
      budget: value
        ? known(value.money, ev(value.money.raw), value.money.raw, `Estimated value as published${value.vat ? ` (${value.vat})` : ""} — not a guaranteed amount`)
        : unknown(zeroValue ? "Published as 0 — treated as not stated" : "Budget not published"),
      eligibility: eligibility.length ? known(eligibility, ev(eligibility.join("\n"))) : unknown("Not published in the notice data — read the full notice"),
      suitableFor: suitable.length ? known(suitable, ev(suitable.join("\n"))) : unknown("Not stated"),
      contractPeriod: period.length ? known(period, ev(period.join("\n"))) : unknown("Not stated"),
      requiredDocuments: unknown("Not listed in the notice data — usually in the tender pack"),
      submissionMethod: submission ? known(submission, ev(submission)) : unknown("Not stated"),
      attachments: docs.length ? known(docs.map(docLabel), ev(docs.map((d) => d.url).join("\n"), "Notice documents")) : unknown("No documents linked in the notice data"),
    },
  };
}

/** Notices often leave the title out, so name a file by its type, number and format: "Bidding documents A-27275 (PDF)". */
function docLabel(d: { id?: string | number | null; title?: string | null; documentType?: string | null; format?: string | null }): string {
  if (d.title?.trim()) return d.title.trim();
  const type = (d.documentType ?? "document").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  const format = /pdf/i.test(d.format ?? "") ? "PDF" : /word/i.test(d.format ?? "") ? "Word" : /sheet|excel/i.test(d.format ?? "") ? "Excel" : /zip/i.test(d.format ?? "") ? "ZIP" : null;
  return `${type.charAt(0).toUpperCase()}${type.slice(1)}${d.id ? ` ${d.id}` : ""}${format ? ` (${format})` : ""}`;
}

/** Start of the update window, in whole hours (keeps the cache key stable within an hour). */
function windowStart(now: Date, synced: Date | null): string {
  const from = new Date(Math.max(now.getTime() - lookbackDays() * 86_400_000, synced?.getTime() ?? 0));
  from.setUTCMinutes(0, 0, 0);
  return from.toISOString().slice(0, 19);
}

function firstUrl(from: string): string {
  const p = new URLSearchParams({ limit: String(PAGE_SIZE), updatedFrom: from });
  return `${BASE}?${p}`;
}

export const findATender: Provider<TenderQuery> = {
  id: ID,
  name: "Find a Tender (UK)",
  module: "tenders",
  mode: "live",
  description: "UK public-sector tender notices from the Cabinet Office's Find a Tender Service OCDS API (Procurement Act 2023 and older-regime notices).",
  coverage: coverageStatement,
  coverageSummary,
  homepage: "https://www.find-tender.service.gov.uk/",
  licence: "Open Government Licence v3.0",
  licenceUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
  attribution: "Contains public sector information licensed under the Open Government Licence v3.0 (Find a Tender Service, Cabinet Office).",
  allowHosts: [HOST],
  cacheTtlMs: 30 * 60_000,
  storagePolicy: "OGL v3.0: may be stored, adapted and redistributed with attribution. Exports include the attribution line.",
  available: () => (process.env.OPP_LIVE_FIND_A_TENDER === "off" ? { ok: false, reason: "Switched off by OPP_LIVE_FIND_A_TENDER=off" } : { ok: true }),
  search: async (_q, io) => {
    const warnings: string[] = [];
    // Every release read, per contracting process.
    const processes = new Map<string, ReleaseT[]>();
    // Notices already read in the background don't need reading again.
    const synced = io.index?.syncedTo ? await io.index.syncedTo() : null;
    const since = windowStart(io.now, synced);
    let url: string | undefined = firstUrl(since);
    let pages = 0;
    let read = 0;
    let invalid = 0;
    let allCached = true;
    const limit = maxPages();
    while (url && pages < limit) {
      const cacheKey = `opp:fts:v2:${url}`;
      let body = await io.cache.get(cacheKey, 30 * 60_000);
      if (!body) {
        allCached = false;
        body = await io.getJson(url);
        await io.cache.set(cacheKey, body);
      }
      const pkg = Package.safeParse(body);
      if (!pkg.success) throw new ProviderError("Find a Tender sent data in an unexpected format.");
      for (const raw of pkg.data.releases) {
        read++;
        const r = Release.safeParse(raw);
        if (!r.success) {
          invalid++;
          continue;
        }
        const same = processes.get(r.data.ocid);
        if (same) same.push(r.data);
        else processes.set(r.data.ocid, [r.data]);
      }
      pages++;
      const next = pkg.data.links?.next ?? undefined;
      url = next && next.startsWith(`https://${HOST}/`) ? next : undefined;
    }
    const atTender = (r: ReleaseT) => (r.tag ?? []).some((t) => TENDER_TAGS.has(t));
    const time = (r: ReleaseT) => Date.parse(r.date ?? "") || 0;
    // The newest release, whatever its type, says which stage the process has reached.
    const tenders = [...processes.values()]
      .map((rs) => rs.sort((a, b) => time(b) - time(a)))
      .filter((rs) => atTender(rs[0]))
      .map((rs) => rs.filter(atTender));
    const movedOn = processes.size - tenders.length;
    const capped = !!url;
    if (capped)
      warnings.push(
        `Stopped after ${read.toLocaleString("en-GB")} releases (${pages} pages, the per-search limit) — older notices in the ${lookbackDays()}-day window weren't read, so results are incomplete.`,
      );
    if (invalid) warnings.push(`${invalid} release${invalid > 1 ? "s" : ""} had an unexpected format and were skipped.`);
    const coverage = `Read ${read.toLocaleString("en-GB")} releases updated since ${since.replace("T", " ").slice(0, 16)} UTC${capped ? " (stopped at the page limit)" : " (the whole window)"}; ${tenders.length} were open-stage tender notices, ${movedOn} processes were at another stage (planning, award or contract) and were left out.`;
    const fresh = tenders.map((rs) => normalizeProcess(rs, io.now));
    if (!io.index) return { items: fresh, warnings, cached: allCached, coverage };

    const before = new Map((await io.index.open()).map((it) => [it.key, it]));
    const readKeys = new Set([...processes.keys()].map((ocid) => itemKey("tenders", { id: ocid })));
    // An update often repeats only what changed: fill it in from what was known.
    const items = fresh.map((it) => {
      const old = before.get(it.key);
      return old ? mergeOlder(it, old) : it;
    });
    const isCancelled = (it: NormalizedItem) => it.fields.noticeStatus?.value === "cancelled";
    const open = items.filter((it) => !isCancelled(it));
    const openKeys = new Set(open.map((it) => it.key));
    await io.index.update(open, [...readKeys].filter((k) => before.has(k) && !openKeys.has(k)));
    const earlier = [...before.values()].filter((it) => !readKeys.has(it.key));
    return {
      items: [...items, ...earlier],
      warnings,
      cached: allCached,
      coverage: `${coverage} ${earlier.length ? `Added ${earlier.length.toLocaleString("en-GB")} still-open notice${earlier.length === 1 ? "" : "s"} read earlier (as they stood when last read).` : "No earlier notices to add yet: coverage grows as you search."}`,
    };
  },
};
