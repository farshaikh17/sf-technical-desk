/** Opportunities services: search persistence, provenance, demo/live separation, isolation, export, safety. */
import { describe, expect, it } from "vitest";
import { ensureWorkspace } from "@/services/context";
import { moduleDef } from "@/core/opportunities/modules";
import { tenderQuery } from "@/core/opportunities/modules/tenders";
import { EMPTY_PROFILE } from "@/core/opportunities/module";
import type { NormalizedItem } from "@/core/opportunities/types";
import type { Ctx } from "@/services/context";
import { exportItems, DEMO_LABEL } from "@/services/opportunities/export";
import {
  addNote,
  addToList,
  createList,
  getItem,
  listNotes,
  listSaved,
  saveItem,
  searchResults,
  setStatus,
  toNormalized,
  unsaveItem,
} from "@/services/opportunities/items";
import { getProfile, saveProfile } from "@/services/opportunities/profile";
import { recentSearches, runSearch, SearchInputError } from "@/services/opportunities/search";
import { UsageLimitError } from "@/services/opportunities/usage";
import { unsupportedFigures, summarizeRecord } from "@/sources/opportunities/ai-enricher";
import { findATender, normalizeProcess, normalizeRelease } from "@/sources/opportunities/find-a-tender";
import { checkUrl, isPrivateAddress, safeGetText, UnsafeUrlError } from "@/sources/opportunities/safe-fetch";
import type { Provider } from "@/sources/opportunities/types";
import { toCsv } from "@/services/csv";
import { testCtx } from "./helpers";

const NOW = new Date("2026-10-09T10:00:00Z");

/** Two workspaces in one database (e.g. two organisations, should they ever share a database). */
async function twoSpaces(): Promise<{ owner: Ctx; anna: Ctx }> {
  const owner = await testCtx();
  await ensureWorkspace(owner.db, "ws-anna", "Anna's organisation");
  return { owner, anna: { db: owner.db, workspaceId: "ws-anna", actor: { kind: "human", id: "anna" } } };
}

/** A fake live provider: returns whatever it's given, or throws. */
function fakeLive(items: NormalizedItem[] | Error, id = "fake-live"): Provider<Record<string, unknown>> {
  return {
    id,
    name: "Fake live source",
    module: "tenders",
    mode: "live",
    description: "test",
    storagePolicy: "test",
    available: () => ({ ok: true }),
    search: async () => {
      if (items instanceof Error) throw items;
      return { items, warnings: [] };
    },
  };
}

describe("demo search end to end", () => {
  it("stores ranked results with field-level provenance, and labels everything demo", async () => {
    const ctx = await testCtx();
    await saveProfile(ctx, { services: "website design, accessibility", certifications: "Cyber Essentials" });
    const out = await runSearch(ctx, "tenders", { mode: "demo", keywords: "accessibility" }, { now: NOW });
    expect(out.status).toBe("complete");
    expect(out.resultCount).toBeGreaterThan(1);
    const res = (await searchResults(ctx, out.searchId))!;
    expect(res.search.mode).toBe("demo");
    expect(res.rows.every((r) => r.item.mode === "demo")).toBe(true);
    const top = res.rows[0];
    expect(top.match.components.length).toBeGreaterThan(3);
    // Provenance survives storage: every known field still has its evidence with source URL, provider and retrieval time.
    const it = toNormalized(top.item);
    for (const f of Object.values(it.fields)) {
      if (f.state === "unknown") continue;
      expect(f.evidence.length).toBeGreaterThan(0);
      for (const e of f.evidence) {
        expect(e.provider).toMatch(/^demo-/);
        expect(e.retrievedAt).toBe(NOW.toISOString());
      }
    }
    const deadline = it.fields.deadline;
    expect(deadline.raw).toBeTruthy();
    expect(deadline.evidence[0].quote).toBe(deadline.raw);
  });

  it("re-running a search updates items in place and keeps the user's status and notes", async () => {
    const ctx = await testCtx();
    const first = await runSearch(ctx, "suppliers", { mode: "demo", product: "tote bags" }, { now: NOW });
    const row = (await searchResults(ctx, first.searchId))!.rows[0].item;
    await setStatus(ctx, row.id, "evaluating");
    await addNote(ctx, row.id, "Ask for a sample in natural canvas");
    const second = await runSearch(ctx, "suppliers", { mode: "demo", product: "tote bags" }, { now: NOW });
    const again = (await searchResults(ctx, second.searchId))!.rows.find((r) => r.item.id === row.id)!;
    expect(again.item.status).toBe("evaluating");
    expect((await listNotes(ctx, row.id))[0].body).toMatch(/sample/);
  });

  it("a demo search with one failing source is partial and names it; all failing is a failed search with no results", async () => {
    const ctx = await testCtx();
    const partial = await runSearch(ctx, "sponsors", { mode: "demo", simulate: "one_source_fails" }, { now: NOW });
    expect(partial.status).toBe("partial");
    const p = (await searchResults(ctx, partial.searchId))!;
    expect((p.search.providers as { ok: boolean; error?: string }[]).filter((r) => !r.ok)[0].error).toMatch(/Simulated timeout/);
    expect(p.rows.length).toBeGreaterThan(0);
    const failed = await runSearch(ctx, "sponsors", { mode: "demo", simulate: "all_sources_fail" }, { now: NOW });
    expect(failed.status).toBe("failed");
    expect(failed.resultCount).toBe(0);
    expect(failed.error).toMatch(/No source answered/);
  });

  it("rejects invalid input with a plain message", async () => {
    const ctx = await testCtx();
    await expect(runSearch(ctx, "tenders", { mode: "demo", deadlineFrom: "next week" }, { now: NOW })).rejects.toBeInstanceOf(SearchInputError);
  });

  it("rate-limits searches per workspace per minute", async () => {
    const ctx = await testCtx();
    process.env.OPP_SEARCHES_PER_MINUTE = "2";
    try {
      await runSearch(ctx, "expansion", { mode: "demo" }, { now: NOW });
      await runSearch(ctx, "expansion", { mode: "demo" }, { now: NOW });
      await expect(runSearch(ctx, "expansion", { mode: "demo" }, { now: NOW })).rejects.toBeInstanceOf(UsageLimitError);
    } finally {
      delete process.env.OPP_SEARCHES_PER_MINUTE;
    }
  });
});

describe("demo and live never mix", () => {
  it("a failed live search records the failure and never substitutes demo results", async () => {
    const ctx = await testCtx();
    const out = await runSearch(ctx, "tenders", { mode: "live" }, { now: NOW, providers: [fakeLive(new Error("The provider answered 503"))] });
    expect(out.status).toBe("failed");
    expect(out.error).toMatch(/No demo data was used/);
    expect((await searchResults(ctx, out.searchId))!.rows).toEqual([]);
  });

  it("says that nothing has been read yet, rather than reporting no matches or using demo data", async () => {
    const ctx = await testCtx();
    const out = await runSearch(ctx, "suppliers", { mode: "live" }, { now: NOW });
    expect(out).toMatchObject({ status: "partial", resultCount: 0 });
    expect((await recentSearches(ctx, "suppliers"))[0].warnings.join(" ")).toMatch(/Nothing has been read yet/);
  });

  it("a provider that hands back records of the other mode has them dropped", async () => {
    const ctx = await testCtx();
    const demoItem = (await (await import("@/sources/opportunities/demo/tenders")).demoTenderPortal.search(tenderQuery.parse({}), { now: NOW, getJson: async () => ({}), cache: { get: async () => null, set: async () => {} } })).items[0];
    const out = await runSearch(ctx, "tenders", { mode: "live" }, { now: NOW, providers: [fakeLive([demoItem])] });
    expect(out.resultCount).toBe(0);
    expect((await recentSearches(ctx, "tenders"))[0].warnings.join(" ")).toMatch(/wrong kind were dropped/);
  });

  it("the same notice found in demo and live stays two separate records", async () => {
    const ctx = await testCtx();
    const live = normalizeRelease(SAMPLE_RELEASE, NOW);
    await runSearch(ctx, "tenders", { mode: "live", includeClosed: "on" }, { now: NOW, providers: [fakeLive([live])] });
    await runSearch(ctx, "tenders", { mode: "demo" }, { now: NOW });
    const liveRows = (await recentSearches(ctx, "tenders")).filter((s) => s.mode === "live");
    expect(liveRows).toHaveLength(1);
  });
});

describe("saved items, lists, statuses, export", () => {
  it("saves into named lists, tracks status, and exports with provenance and demo labels", async () => {
    const ctx = await testCtx();
    const out = await runSearch(ctx, "tenders", { mode: "demo" }, { now: NOW });
    const rows = (await searchResults(ctx, out.searchId))!.rows;
    const list = await createList(ctx, "tenders", "Q4 bids");
    await addToList(ctx, list.id, rows[0].item.id);
    await saveItem(ctx, rows[1].item.id, "preparing");
    await addNote(ctx, rows[0].item.id, "Call the buyer's procurement desk on Monday");
    expect((await getItem(ctx, rows[0].item.id)).status).toBe("saved");
    expect((await listSaved(ctx, { module: "tenders", listId: list.id })).map((r) => r.id)).toEqual([rows[0].item.id]);
    expect((await listSaved(ctx, { module: "tenders", status: "preparing" })).map((r) => r.id)).toEqual([rows[1].item.id]);
    await expect(createList(ctx, "tenders", "Q4 bids")).rejects.toThrow(/already have a list/);
    await expect(setStatus(ctx, rows[0].item.id, "won_the_lottery")).rejects.toThrow(/Unknown status/);

    const internal = await exportItems(ctx, "tenders", { listId: list.id }, "internal");
    expect(internal.demo).toBe(true);
    expect(internal.rows[0]["Data mode"]).toBe(DEMO_LABEL);
    expect(internal.rows[0]["Source URL"]).toMatch(/^https:\/\/notices\.demo-portal\.example\//);
    expect(internal.rows[0]["Retrieved at"]).toBe(NOW.toISOString());
    expect(String(internal.rows[0]["Submission deadline — original wording"])).toBeTruthy();
    expect(internal.rows[0].Notes).toMatch(/procurement desk/);
    const shared = await exportItems(ctx, "tenders", { listId: list.id }, "shared");
    expect(shared.rows[0]).not.toHaveProperty("Notes");
    expect(toCsv(shared.rows)).toContain(DEMO_LABEL);

    const all = await exportItems(ctx, "tenders", { searchId: out.searchId }, "shared");
    expect(all.rows).toHaveLength(rows.length);
    expect(all.rows[0]).toHaveProperty("Score (0–100, comparative)");

    await unsaveItem(ctx, rows[0].item.id);
    expect(await listSaved(ctx, { module: "tenders", listId: list.id })).toEqual([]);
  });

  it("automated actors can't record statuses that mean a person acted", async () => {
    const ctx = await testCtx();
    const out = await runSearch(ctx, "tenders", { mode: "demo" }, { now: NOW });
    const id = (await searchResults(ctx, out.searchId))!.rows[0].item.id;
    const bot: Ctx = { ...ctx, actor: { kind: "system", process: "test" } };
    await expect(setStatus(bot, id, "submitted")).rejects.toThrow();
    await expect(setStatus(ctx, id, "submitted")).resolves.toMatchObject({ status: "submitted" });
  });
});

describe("workspace isolation", () => {
  it("searches, items, lists, notes, profile and exports never cross workspaces", async () => {
    const { owner, anna } = await twoSpaces();
    await saveProfile(owner, { companyName: "Owner Ltd", services: "secret service line" });
    const out = await runSearch(owner, "tenders", { mode: "demo" }, { now: NOW });
    const item = (await searchResults(owner, out.searchId))!.rows[0].item;
    const list = await createList(owner, "tenders", "Owner list");
    await addToList(owner, list.id, item.id);
    await addNote(owner, item.id, "owner's private note");

    expect(await searchResults(anna, out.searchId)).toBeNull();
    await expect(getItem(anna, item.id)).rejects.toThrow(/not found/);
    await expect(saveItem(anna, item.id)).rejects.toThrow(/not found/);
    await expect(addNote(anna, item.id, "x")).rejects.toThrow(/not found/);
    await expect(addToList(anna, list.id, item.id)).rejects.toThrow(/not found/);
    expect(await listNotes(anna, item.id)).toEqual([]);
    expect(await listSaved(anna, { module: "tenders" })).toEqual([]);
    expect(await recentSearches(anna)).toEqual([]);
    expect((await getProfile(anna)).companyName).toBe("");
    await expect(exportItems(anna, "tenders", { searchId: out.searchId }, "internal")).rejects.toThrow(/not found/);
    await expect(exportItems(anna, "tenders", { listId: list.id }, "internal")).rejects.toThrow(/not found/);

    // Anna's own search of the same demo data creates her own rows.
    const hers = await runSearch(anna, "tenders", { mode: "demo" }, { now: NOW });
    const herItem = (await searchResults(anna, hers.searchId))!.rows[0].item;
    expect(herItem.id).not.toBe(item.id);
    expect((await getItem(owner, item.id)).savedAt).toBeTruthy();
  });
});

describe("network safety", () => {
  it("refuses private, loopback and link-local addresses, raw IPs, http, credentials and unlisted hosts", async () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.1", "172.20.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "151.101.1.69", "2a04:4e42::1"]) expect(isPrivateAddress(ip)).toBe(false);
    const allow = ["www.find-tender.service.gov.uk"];
    expect(() => checkUrl("http://www.find-tender.service.gov.uk/x", allow)).toThrow(UnsafeUrlError);
    expect(() => checkUrl("https://user:pw@www.find-tender.service.gov.uk/x", allow)).toThrow(UnsafeUrlError);
    expect(() => checkUrl("https://169.254.169.254/latest", ["169.254.169.254"])).toThrow(/Raw IP/);
    expect(() => checkUrl("https://evil.example/x", allow)).toThrow(/not an allowed host/);
    expect(() => checkUrl("https://www.find-tender.service.gov.uk:8443/x", allow)).toThrow(/port/);
    expect(checkUrl("https://www.find-tender.service.gov.uk/api", allow).hostname).toBe(allow[0]);
  });

  it("blocks hosts that resolve to private addresses and redirects to other hosts; retries are bounded", async () => {
    const allow = ["api.example.org"];
    await expect(safeGetText("https://api.example.org/x", { allowHosts: allow, lookup: async () => [{ address: "10.0.0.5" }], fetchImpl: (async () => new Response("{}")) as typeof fetch })).rejects.toThrow(/private/);
    // Workers' resolver mixes CNAME targets into the answers: hostnames are ignored, every IP is still checked.
    const cnames = (ip: string) => async () => [{ address: "alias.example.org." }, { address: ip }];
    await expect(safeGetText("https://api.example.org/x", { allowHosts: allow, lookup: cnames("93.184.216.34"), fetchImpl: (async () => new Response("ok")) as typeof fetch })).resolves.toMatchObject({ text: "ok" });
    await expect(safeGetText("https://api.example.org/x", { allowHosts: allow, lookup: cnames("10.0.0.5"), fetchImpl: (async () => new Response("ok")) as typeof fetch })).rejects.toThrow(/private/);
    await expect(safeGetText("https://api.example.org/x", { allowHosts: allow, lookup: async () => [{ address: "alias.example.org." }], fetchImpl: (async () => new Response("ok")) as typeof fetch })).rejects.toThrow(/private/);
    const redirect = (async () => new Response(null, { status: 302, headers: { location: "https://metadata.internal/" } })) as typeof fetch;
    await expect(safeGetText("https://api.example.org/x", { allowHosts: allow, lookup: async () => [{ address: "93.184.216.34" }], fetchImpl: redirect })).rejects.toThrow(/not an allowed host/);
    let calls = 0;
    const flaky = (async () => {
      calls++;
      return new Response("busy", { status: 503 });
    }) as typeof fetch;
    await expect(safeGetText("https://api.example.org/x", { allowHosts: allow, retries: 2, lookup: async () => [{ address: "93.184.216.34" }], fetchImpl: flaky, sleep: async () => {} })).rejects.toThrow(/503/);
    expect(calls).toBe(3);
    const big = (async () => new Response("x".repeat(100), { headers: { "content-length": "100" } })) as typeof fetch;
    await expect(safeGetText("https://api.example.org/x", { allowHosts: allow, maxBytes: 10, lookup: async () => [{ address: "93.184.216.34" }], fetchImpl: big })).rejects.toThrow(/larger/);
  });
});

const SAMPLE_RELEASE = {
  ocid: "ocds-test-000001",
  id: "000001-2026",
  date: "2026-10-01T09:00:00+01:00",
  tag: ["tender"],
  buyer: { name: "Example Borough Council" },
  parties: [{ name: "Example Borough Council", roles: ["buyer"], address: { region: "UKM75", countryName: "United Kingdom" } }],
  tender: {
    title: "Website accessibility audit",
    description: "An audit of the council website against WCAG 2.2 AA.",
    status: "active",
    mainProcurementCategory: "services",
    classification: { id: "72000000", description: "IT services" },
    value: { amount: 40000, currency: "GBP" },
    tenderPeriod: { endDate: "2026-11-02T12:00:00Z" },
    submissionMethod: ["electronicSubmission"],
    submissionMethodDetails: "https://portal.example.org/tenders",
    selectionCriteria: { criteria: [{ type: "suitability", description: "Cyber Essentials required." }] },
  },
};

describe("Find a Tender (live) normalisation", () => {
  it("maps OCDS fields with provenance, the OGL source link and region names, and leaves gaps unknown", () => {
    const it = normalizeRelease(SAMPLE_RELEASE, NOW);
    expect(it.mode).toBe("live");
    expect(it.sourceUrl).toBe("https://www.find-tender.service.gov.uk/Notice/000001-2026");
    expect(it.fields.geography.value).toContain("UKM75 (Scotland)");
    expect(it.fields.deadline.raw).toBe("2026-11-02T12:00:00Z");
    expect((it.fields.deadline.value as { instant: string }).instant).toBe("2026-11-02T12:00:00.000Z");
    expect(it.fields.budget.note).toMatch(/Estimated value/);
    expect(it.fields.requiredDocuments.state).toBe("unknown");
    expect(it.fields.eligibility.value).toEqual(["suitability: Cyber Essentials required."]);
    expect(it.fields.buyer.evidence[0]).toMatchObject({ provider: "find-a-tender", publishedAt: "2026-10-01T09:00:00+01:00", retrievedAt: NOW.toISOString() });
    expect(findATender.attribution).toMatch(/Open Government Licence/);
    const zero = normalizeRelease({ ...SAMPLE_RELEASE, tender: { ...SAMPLE_RELEASE.tender, value: { amount: 0, currency: "GBP" } } }, NOW);
    expect(zero.fields.budget).toMatchObject({ state: "unknown", note: expect.stringMatching(/Published as 0/) });
  });

  it("reads take-part deadlines, VAT-inclusive values, lot criteria, suitability and contract dates", () => {
    const it = normalizeRelease(
      {
        ...SAMPLE_RELEASE,
        tender: {
          title: "Two-stage works",
          expressionOfInterestDeadline: "2026-10-30T12:00:00Z",
          value: { amountGross: 120000, currency: "GBP" },
          lots: [{ title: "Lot A", contractPeriod: { startDate: "2027-01-01T00:00:00Z", endDate: "2029-01-01T00:00:00Z" }, selectionCriteria: { criteria: [{ type: "economic", description: "Turnover", minimum: "£1m" }] }, suitability: { sme: true } }],
        },
      },
      NOW,
    );
    expect(it.fields.deadline.state).toBe("unknown");
    expect(it.fields.participationDeadline.raw).toBe("2026-10-30T12:00:00Z");
    expect(it.fields.budget).toMatchObject({ value: { min: 120000 }, note: expect.stringMatching(/including VAT/) });
    expect(it.fields.eligibility.value).toEqual(["economic: Turnover Minimum: £1m"]);
    expect(it.fields.suitableFor.value).toEqual(["Small and medium-sized enterprises"]);
    expect(it.fields.contractPeriod.value).toEqual(["2027-01-01 to 2029-01-01"]);
    const def = moduleDef("tenders");
    expect(def.columns.find((c) => c.key === "deadline")!.text(it)).toMatch(/^Ask to take part by 30 Oct/);
    const q = tenderQuery.parse({});
    const later = { now: new Date("2026-11-05T00:00:00Z"), profile: EMPTY_PROFILE };
    expect(def.keep(it, q, later)).toBe(false);
  });

  it("a short update keeps what the notice said before, and a cancellation is labelled and unscored", async () => {
    const upd = { ...SAMPLE_RELEASE, id: "000009-2026", date: "2026-10-08T09:00:00Z", tag: ["tenderUpdate"], tender: { tenderPeriod: { endDate: "2026-11-20T12:00:00Z" } } };
    const it = normalizeProcess([upd, SAMPLE_RELEASE], NOW);
    expect(it.title).toBe("Website accessibility audit");
    expect(it.sourceUrl).toMatch(/000009-2026$/);
    expect(it.fields.deadline.raw).toBe("2026-11-20T12:00:00Z");
    expect(it.fields.budget.evidence[0].sourceUrl).toMatch(/000001-2026$/);
    for (const status of [undefined, "complete"]) {
      const gone = normalizeProcess([{ ...upd, tag: ["tenderCancellation"], tender: { status } }, SAMPLE_RELEASE], NOW);
      expect(gone.fields.noticeStatus.value).toBe("cancelled");
      const m = moduleDef("tenders").rank([gone], tenderQuery.parse({ keywords: "website" }), { now: NOW, profile: EMPTY_PROFILE })[0];
      expect(m).toMatchObject({ score: null, excluded: "Source status: cancelled" });
    }
  });

  it("searching again never replaces stored facts with gaps", async () => {
    const ctx = await testCtx();
    await runSearch(ctx, "tenders", { mode: "live" }, { now: NOW, providers: [fakeLive([normalizeRelease(SAMPLE_RELEASE, NOW)])] });
    const thin = normalizeRelease({ ...SAMPLE_RELEASE, id: "000009-2026", tag: ["tenderUpdate"], tender: { description: "Clarified scope" } }, NOW);
    // The keyword is only in the stored title: the record is still found.
    const out = await runSearch(ctx, "tenders", { mode: "live", keywords: "accessibility" }, { now: NOW, providers: [fakeLive([thin])] });
    const rows = (await searchResults(ctx, out.searchId))!.rows;
    expect(rows).toHaveLength(1);
    const item = toNormalized(rows[0].item);
    expect(item.title).toBe("Website accessibility audit");
    expect(item.fields.budget).toMatchObject({ state: "known", value: { min: 40000 } });
    expect(item.fields.summary.value).toBe("Clarified scope");
    const csv = await exportItems(ctx, "tenders", { searchId: out.searchId }, "shared");
    expect(csv.rows[0]["Source URL"]).toBe("https://www.find-tender.service.gov.uk/Notice/000009-2026");
    expect(csv.rows[0]["Notice reference"]).toBe("000009-2026");
  });

  it("reads every notice type (no stages filter), keeps only processes still at tender stage, caps pages, and caches", async () => {
    let fetched = 0;
    const urls: string[] = [];
    const store = new Map<string, unknown>();
    const legacy = { ...SAMPLE_RELEASE, tender: { ...SAMPLE_RELEASE.tender, legalBasis: { id: "32014L0024" } } };
    const pa2023 = { ...SAMPLE_RELEASE, tender: { ...SAMPLE_RELEASE.tender, legalBasis: { id: "2023/54", scheme: "UKPGA" } } };
    const page = (n: number) => ({
      releases: [
        { ...pa2023, ocid: `ocds-pa-${n}`, id: `pa-${n}` },
        { ...legacy, ocid: `ocds-legacy-${n}`, id: `lg-${n}` },
        // A process whose newest release is an award: must not be shown as open.
        { ...pa2023, ocid: `ocds-awarded-${n}`, id: `aw-${n}`, date: "2026-10-05T09:00:00Z", tag: ["award", "contract"] },
        { ...pa2023, ocid: `ocds-awarded-${n}`, id: `aw-old-${n}`, date: "2026-09-25T09:00:00Z", tag: ["tender"] },
        { ...pa2023, ocid: `ocds-plan-${n}`, id: `pl-${n}`, tag: ["planning"] },
        // Real notices carry nulls (e.g. lot descriptions); they must not be dropped as malformed.
        { ...pa2023, ocid: `ocds-null-${n}`, id: `nl-${n}`, tender: { ...pa2023.tender, lots: [{ title: "Lot 1", description: null }], value: null } },
      ],
      links: { next: `https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?cursor=${n + 1}` },
    });
    const io = {
      now: NOW,
      getJson: async (u: string) => {
        urls.push(u);
        return page(++fetched);
      },
      cache: { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: unknown) => void store.set(k, v) },
    };
    process.env.OPP_FTS_MAX_PAGES = "3";
    try {
      const res = await findATender.search(tenderQuery.parse({ mode: "live" }), io);
      expect(urls[0]).not.toMatch(/stages=/);
      expect(decodeURIComponent(urls[0])).toMatch(/updatedFrom=2026-10-06T10:00:00/); // default 3-day window
      expect(fetched).toBe(3);
      const ids = res.items.map((i) => i.fields.reference.value);
      expect(ids).toEqual(expect.arrayContaining(["pa-1", "lg-1", "pa-3", "lg-3", "nl-1"]));
      expect(ids.some((x) => String(x).startsWith("aw"))).toBe(false);
      expect(ids.some((x) => String(x).startsWith("pl"))).toBe(false);
      expect(res.items).toHaveLength(9);
      expect(res.warnings.join(" ")).not.toMatch(/unexpected format/);
      expect(res.warnings.join(" ")).toMatch(/per-search limit.*incomplete/);
      expect(res.coverage).toMatch(/Read 18 releases updated since 2026-10-06 10:00 UTC \(stopped at the page limit\); 9 were open-stage tender notices/);
      expect(findATender.coverage!()).toMatch(/last 3 days.*at most 300 releases.*not included/);
      fetched = 0;
      const again = await findATender.search(tenderQuery.parse({ mode: "live" }), io);
      expect(fetched).toBe(0);
      expect(again.cached).toBe(true);
    } finally {
      delete process.env.OPP_FTS_MAX_PAGES;
    }
  });

  it("an empty live result is recorded with its coverage, so the UI never presents it as 'nothing exists'", async () => {
    const ctx = await testCtx();
    const live = { ...fakeLive([]), search: async () => ({ items: [], warnings: [], coverage: "Read 900 releases updated since …" }), coverage: () => "Scope statement" };
    const out = await runSearch(ctx, "tenders", { mode: "live" }, { now: NOW, providers: [live] });
    expect(out).toMatchObject({ status: "complete", resultCount: 0 });
    const run = (await searchResults(ctx, out.searchId))!.search.providers[0] as { coverage: string; scope: string };
    expect(run.coverage).toMatch(/Read 900 releases/);
    expect(run.scope).toBe("Scope statement");
  });
});

describe("AI enrichment guard", () => {
  it("is off without explicit opt-in, and discards summaries that cite figures not in the source", async () => {
    delete process.env.OPP_AI_ENRICHMENT;
    expect(await summarizeRecord("anything")).toMatchObject({ ok: false, error: expect.stringMatching(/off/) });
    expect(unsupportedFigures("Budget is £85,000 and closes 10 November 2026.", "Budget: £85,000")).toEqual(["10 November 2026"]);
    const fake = {
      beta: {
        messages: {
          parse: async () => ({ stop_reason: "end_turn", model: "test-model", parsed_output: { summary: "Worth £2m and closes 2027-01-01.", keyPoints: [], caveats: [] } }),
        },
      },
    } as unknown as Parameters<typeof summarizeRecord>[1];
    expect(await summarizeRecord("Title: Thing", fake)).toMatchObject({ ok: false, error: expect.stringMatching(/figures not in the source/) });
    const good = {
      beta: { messages: { parse: async () => ({ stop_reason: "end_turn", model: "test-model", parsed_output: { summary: "A website audit for a council.", keyPoints: ["WCAG 2.2"], caveats: [] } }) } },
    } as unknown as Parameters<typeof summarizeRecord>[1];
    expect(await summarizeRecord("Title: Website audit WCAG 2.2", good)).toMatchObject({ ok: true, model: "test-model" });
  });

  it("sends no fallback models unless the administrator configures them, and bounds output tokens (mocked client — no real API call)", async () => {
    const calls: Record<string, unknown>[] = [];
    const spy = {
      beta: {
        messages: {
          parse: async (params: Record<string, unknown>) => {
            calls.push(params);
            return { stop_reason: "end_turn", model: "test-model", parsed_output: { summary: "A council website audit.", keyPoints: [], caveats: [] } };
          },
        },
      },
    } as unknown as Parameters<typeof summarizeRecord>[1];
    delete process.env.OPP_AI_FALLBACKS;
    delete process.env.OPP_AI_MAX_TOKENS;
    await summarizeRecord("Title: Website audit", spy);
    expect(calls[0]).not.toHaveProperty("fallbacks");
    expect(calls[0]).not.toHaveProperty("betas");
    expect(calls[0]).toMatchObject({ model: "claude-opus-5-5", max_tokens: 4000 });
    process.env.OPP_AI_FALLBACKS = "default";
    process.env.OPP_AI_MAX_TOKENS = "2000";
    await summarizeRecord("Title: Website audit", spy);
    expect(calls[1]).toMatchObject({ fallbacks: "default", betas: ["server-side-fallback-2026-07-01"], max_tokens: 2000 });
    process.env.OPP_AI_FALLBACKS = "claude-sonnet-5-5, not a model";
    await summarizeRecord("Title: Website audit", spy);
    expect(calls[2]).toMatchObject({ fallbacks: [{ model: "claude-sonnet-5-5" }], betas: ["server-side-fallback-2026-06-01"] });
    delete process.env.OPP_AI_FALLBACKS;
    delete process.env.OPP_AI_MAX_TOKENS;
    const { aiEnrichmentStatus } = await import("@/sources/opportunities/ai-enricher");
    expect(aiEnrichmentStatus()).toMatchObject({ enabled: false, fallbacks: "off", maxOutputTokens: 4000 });
  });
});
