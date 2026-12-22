/**
 * Live tenders: UK Contracts Finder (OCDS), mostly lower-value English notices that never reach Find a
 * Tender. Keyless and under the Open Government Licence, but the service allows only a few requests
 * every couple of minutes. So a search never calls it: the background sync reads it slowly
 * (services/opportunities/sync.ts) and searches use the open notices it has read.
 */
import type { TenderQuery } from "@/core/opportunities/modules/tenders";
import type { ReleaseSource } from "./find-a-tender";
import type { Provider } from "./types";

export const CF_HOST = "www.contractsfinder.service.gov.uk";
export const CF_ID = "contracts-finder";

const noticeOf = (raw: unknown) => {
  const docs = (raw as { tender?: { documents?: { documentType?: string | null; url?: string | null }[] | null } | null }).tender?.documents ?? [];
  const url = docs.find((d) => d.documentType === "tenderNotice")?.url;
  return url?.startsWith(`https://${CF_HOST}/`) ? url : null;
};

export const CONTRACTS_FINDER: ReleaseSource = {
  id: CF_ID,
  name: "Contracts Finder",
  // Release ids are "<notice uuid>-<number>".
  noticeUrl: (r) => noticeOf(r) ?? `https://${CF_HOST}/Notice/${encodeURIComponent(r.id.replace(/-\d+$/, ""))}`,
};

export const contractsFinderUrl = (from: Date, to: Date) =>
  `https://${CF_HOST}/Published/Notices/OCDS/Search?${new URLSearchParams({ publishedFrom: from.toISOString().slice(0, 19), publishedTo: to.toISOString().slice(0, 19), stages: "tender", limit: "100" })}`;

export const contractsFinder: Provider<TenderQuery> = {
  id: CF_ID,
  name: "Contracts Finder (UK)",
  module: "tenders",
  mode: "live",
  description: "Lower-value UK public-sector opportunities, mostly in England. Read in the background because the service limits how often it can be asked.",
  homepage: `https://${CF_HOST}/`,
  licence: "Open Government Licence v3.0",
  licenceUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
  attribution: "Contains public sector information licensed under the Open Government Licence v3.0 (Contracts Finder, Cabinet Office).",
  allowHosts: [CF_HOST],
  cacheTtlMs: 30 * 60_000,
  storagePolicy: "OGL v3.0: may be stored, adapted and redistributed with attribution. Exports include the attribution line.",
  coverage: () => "Contracts Finder: still-open notices the background sync has read. A search doesn't contact the service itself.",
  available: () => (process.env.OPP_LIVE_CONTRACTS_FINDER === "off" ? { ok: false, reason: "Switched off by OPP_LIVE_CONTRACTS_FINDER=off" } : { ok: true }),
  search: async (_q, io) => {
    const [items, to] = await Promise.all([io.index?.open() ?? [], io.index?.syncedTo?.() ?? null]);
    return {
      items,
      warnings: [],
      cached: true,
      coverage: to
        ? `${items.length.toLocaleString("en-GB")} open notices read in the background, up to ${to.toISOString().replace("T", " ").slice(0, 16)} UTC.`
        : "Nothing read yet: the background sync hasn't run. Start it from the Sources page.",
    };
  },
};
