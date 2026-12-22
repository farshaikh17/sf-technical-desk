/** Background sync, awards, market figures, watches, company library, written response, outcomes and site check. */
import { beforeAll, describe, expect, it } from "vitest";
import { evidenceLine, suggestRecords, validity } from "@/core/opportunities/library";
import { outcomeStats } from "@/core/opportunities/outcomes";
import { contractAwards, liveTenders, oppWatches } from "@/db/schema";
import { getBoard, getBoardEntry } from "@/services/opportunities/board";
import { setDecision } from "@/services/opportunities/decision";
import { listSaved, NotFoundError, searchResults, toNormalized } from "@/services/opportunities/items";
import { deleteRecord, listRecords, saveRecord } from "@/services/opportunities/library";
import { createManualTender as createManual, type ManualTenderInput } from "@/services/opportunities/manual";
import { buyerHistory, getMarket } from "@/services/opportunities/market";
import { handleMcpJsonRpc } from "@/services/opportunities/mcp";
import { clearOutcome, setOutcome, statsFor } from "@/services/opportunities/outcome";
import { addSections, countWords, deleteSection, getResponse, toMarkdown, updateSection } from "@/services/opportunities/response";
import { runSearch } from "@/services/opportunities/search";
import { siteReport } from "@/services/opportunities/site";
import { FEEDS, runSync, syncStates } from "@/services/opportunities/sync";
import { syncNow } from "@/services/opportunities/background";
import { createWatch, deleteWatch, getWatch, listWatches, markSeen, newMatchCount, openMatch, refreshWatches, watchMatches } from "@/services/opportunities/watches";
import { ensureWorkspace, type Ctx } from "@/services/context";
import { normalizeRelease } from "@/sources/opportunities/find-a-tender";
import { checkSite } from "@/sources/opportunities/site-check";
import { testCtx } from "./helpers";

beforeAll(() => {
  process.env.BRAND = "sf-technical";
});

const createManualTender = (ctx: Ctx, over: Partial<ManualTenderInput>) =>
  createManual(ctx, { title: "", buyer: "", reference: "", sourceUrl: "", geography: "", summary: "", categories: "", opportunityType: "works", deadline: "", budget: "", eligibility: "", requiredDocuments: "", submissionMethod: "", ...over } as ManualTenderInput);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = new Date();
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

const buyer = { id: "B1", name: "Leeds City Council", address: { region: "UKE42", countryName: "United Kingdom" }, roles: ["buyer"] };
const tender = (id: string, title: string, date = at(-2 * HOUR), cpv = "Drainage works") => ({
  ocid: `ocds-${id}`,
  id: `${id}-2026`,
  date,
  tag: ["tender"],
  parties: [buyer],
  buyer: { id: "B1", name: buyer.name },
  tender: { id, title, description: `${title} works`, status: "active", tenderPeriod: { endDate: at(20 * DAY) }, items: [{ additionalClassifications: [{ scheme: "CPV", description: cpv }], deliveryAddresses: [{ region: "UKE42" }] }] },
});
const award = (id: string, supplier: string, amount: number | null, over: Record<string, unknown> = {}) => ({
  ocid: `ocds-aw-${id}`,
  id: `aw-${id}-2026`,
  date: at(-3 * HOUR),
  tag: ["award"],
  parties: [buyer, { id: `S-${supplier}`, name: supplier, roles: ["supplier"], address: { locality: "Leeds", region: "UKE42" }, details: { scale: "sme" } }],
  buyer: { id: "B1", name: buyer.name },
  tender: { id, title: `Drainage repairs ${id}`, description: "Drainage and sewer works", items: [{ additionalClassifications: [{ scheme: "CPV", description: "Drainage works" }], deliveryAddresses: [{ region: "UKE42" }] }], ...over },
  awards: [{ id: `a-${id}`, status: "active", suppliers: [{ id: `S-${supplier}`, name: supplier }], ...(amount === null ? {} : { value: { amount, currency: "GBP" } }), contractPeriod: { startDate: at(-10 * DAY), endDate: at(200 * DAY) } }],
});

/** Serves releases for whichever time window is asked for. */
const service = (releases: { date: string }[]) => async (url: string) => {
  const q = new URL(url).searchParams;
  const from = Date.parse(`${q.get("updatedFrom")}Z`);
  const to = Date.parse(`${q.get("updatedTo")}Z`);
  return { releases: releases.filter((r) => Date.parse(r.date) >= from && Date.parse(r.date) <= to) };
};
const fts = FEEDS.filter((f) => f.awards);
const sync = (ctx: Ctx, releases: { date: string }[], now = NOW) => runSync(ctx.db, { now, feeds: fts, getJson: service(releases) });

describe("notice documents", () => {
  it("names untitled files so they can be told apart", () => {
    const r = tender("t1", "Drainage renewal");
    const documents = [{ id: "A-1", documentType: "biddingDocuments", url: "https://example.com/1", format: "application/pdf" }, { title: "Drawings", url: "https://example.com/2" }];
    const it = normalizeRelease({ ...r, tender: { ...r.tender, documents } }, NOW);
    expect(it.links.filter((l) => l.kind === "attachment").map((l) => l.label)).toEqual(["Bidding documents A-1 (PDF)", "Drawings"]);
  });
});

describe("background sync and market", () => {
  it("stores open notices and awards once, and says how far it has read", async () => {
    const ctx = await testCtx();
    const data = [tender("t1", "Drainage renewal"), award("1", "Pipeworks Ltd", 100_000), award("2", "Pipeworks Ltd", 300_000), award("3", "Other Civils Ltd", null)];
    const [r] = await sync(ctx, data);
    expect(r).toMatchObject({ ok: true, error: null });
    await sync(ctx, data, new Date(NOW.getTime() + HOUR));
    expect(await ctx.db.select().from(contractAwards)).toHaveLength(3);
    expect(await ctx.db.select().from(liveTenders)).toHaveLength(1);
    const [s] = await syncStates(ctx.db);
    expect(s.coveredFrom < at(-3 * HOUR)).toBe(true);
    expect(s.lastError).toBeNull();
  });

  it("keeps what it had when the source fails, and records why", async () => {
    const ctx = await testCtx();
    await sync(ctx, [award("1", "Pipeworks Ltd", 100_000)]);
    const [r] = await runSync(ctx.db, { now: new Date(NOW.getTime() + HOUR), feeds: fts, getJson: async () => Promise.reject(new Error("The provider answered 500")) });
    expect(r.ok).toBe(false);
    expect((await syncStates(ctx.db))[0].lastError).toContain("500");
    expect(await ctx.db.select().from(contractAwards)).toHaveLength(1);
  });

  it("counts awards and values without inventing the missing ones", async () => {
    const ctx = await testCtx();
    await sync(ctx, [award("1", "Pipeworks Ltd", 100_000), award("2", "Pipeworks Ltd (1, 2)", 300_000), award("3", "Other Civils Ltd", null)]);
    const m = await getMarket(ctx.db, { phrases: ["drainage"] }, NOW);
    expect(m.figures).toMatchObject({ awards: 3, buyers: 1, suppliers: 2, valued: 2, medianValue: 200_000 });
    expect(m.suppliers[0]).toMatchObject({ name: "Pipeworks Ltd", awards: 2, value: 400_000 });
    expect(m.ending).toHaveLength(3);
    expect((await getMarket(ctx.db, { phrases: ["catering"] }, NOW)).figures.awards).toBe(0);
  });

  it("finds suppliers from awards and shows a tender's buyer history", async () => {
    const ctx = await testCtx();
    const empty = await runSearch(ctx, "suppliers", { mode: "live", product: "drainage" });
    expect(empty.status).toBe("partial");
    await sync(ctx, [tender("t1", "Drainage renewal"), award("1", "Pipeworks Ltd", 100_000)]);
    const out = await runSearch(ctx, "suppliers", { mode: "live", product: "drainage" });
    const res = await searchResults(ctx, out.searchId);
    expect(res!.rows.map((r) => r.item.title)).toEqual(["Pipeworks Ltd"]);

    const w = await createWatch(ctx, { keywords: "drainage" });
    const id = await openMatch(ctx, w.id, (await watchMatches(ctx, w.id)).matches[0].item.key);
    const entry = await getBoardEntry(ctx, id);
    const h = await buyerHistory(ctx.db, toNormalized(entry.item));
    expect(h).toMatchObject({ name: "Leeds City Council", awards: 1 });
    expect(h!.suppliers[0].name).toBe("Pipeworks Ltd");
  });

  it("lets only a person start a sync, once a minute", async () => {
    const ctx = await testCtx();
    const deps = { now: NOW, feeds: fts, getJson: service([tender("t1", "Drainage renewal")]) };
    await expect(syncNow({ ...ctx, actor: { kind: "system", process: "mcp" } }, deps)).rejects.toThrow();
    expect(await syncNow(ctx, deps)).toMatch(/notices read/);
    await expect(syncNow(ctx, deps)).rejects.toThrow(/less than a minute/);
  });
});

describe("watches", () => {
  it("counts only what appeared since it was last looked at, and not old notices read late", async () => {
    const ctx = await testCtx();
    await sync(ctx, [tender("t1", "Drainage renewal"), tender("t2", "School catering", undefined, "Catering services")]);
    const w = await createWatch(ctx, { keywords: "drainage" }, "", new Date(NOW.getTime() + 60_000));
    expect((await watchMatches(ctx, w.id)).matches.map((m) => [m.item.title, m.isNew])).toEqual([["Drainage renewal", false]]);

    const later = new Date(NOW.getTime() + 2 * HOUR);
    await sync(ctx, [tender("t3", "Drainage upgrade", at(HOUR))], later);
    // Read now, but published long ago: the sync working back through history.
    const [old] = await ctx.db.select().from(liveTenders).limit(1);
    const item = { ...(old.item as object), key: "old-1", title: "Drainage of an old notice", publishedAt: at(-40 * DAY) };
    await ctx.db.insert(liveTenders).values({ ...old, key: "old-1", item, publishedAt: at(-40 * DAY), firstSeenAt: later.toISOString() });

    await refreshWatches(ctx.db, later);
    expect(await newMatchCount(ctx)).toBe(1);
    const { matches } = await watchMatches(ctx, w.id, later);
    expect(matches.filter((m) => m.isNew).map((m) => m.item.title)).toEqual(["Drainage upgrade"]);
    expect(matches[0].isNew).toBe(true);
  });

  it("marks as seen without ever moving into the future", async () => {
    const ctx = await testCtx();
    const w = await createWatch(ctx, { keywords: "drainage" }, "", new Date(NOW.getTime() - DAY));
    await ctx.db.update(oppWatches).set({ newCount: 4 });
    await markSeen(ctx, w.id, new Date("2999-01-01"));
    const seen = await getWatch(ctx, w.id);
    expect(seen.newCount).toBe(0);
    expect(Date.parse(seen.seenUntil)).toBeLessThanOrEqual(Date.now());
  });

  it("refuses empty and duplicate watches, and keeps workspaces apart", async () => {
    const ctx = await testCtx();
    await expect(createWatch(ctx, {})).rejects.toThrow(/at least a keyword/);
    const w = await createWatch(ctx, { keywords: "drainage" });
    await expect(createWatch(ctx, { keywords: "drainage" })).rejects.toThrow(/already watch/);
    await ensureWorkspace(ctx.db, "other");
    const other = { ...ctx, workspaceId: "other" };
    await expect(getWatch(other, w.id)).rejects.toThrow(NotFoundError);
    await expect(deleteWatch(other, w.id)).rejects.toThrow(NotFoundError);
    expect(await listWatches(other)).toEqual([]);
  });
});

describe("company library", () => {
  it("judges expiry against today and the date it is needed", () => {
    expect(validity(null, "2026-10-01")).toBe("no_date");
    expect(validity("2026-09-30", "2026-10-01")).toBe("expired");
    expect(validity("2026-10-20", "2026-10-01", "2026-11-01")).toBe("expires_first");
    expect(validity("2026-11-15", "2026-10-01", "2026-11-01")).toBe("expiring");
    expect(validity("2027-11-15", "2026-10-01", "2026-11-01")).toBe("valid");
  });

  it("suggests records that a requirement names, and nothing else", async () => {
    const ctx = await testCtx();
    await saveRecord(ctx, { kind: "certificate", title: "ISO 9001:2015", reference: "Q-1", issuer: "BSI", expiresOn: "2028-01-31" });
    await saveRecord(ctx, { kind: "insurance", title: "Public liability insurance", amount: "10000000", expiresOn: "2027-03-31" });
    await saveRecord(ctx, { kind: "case_study", title: "Canal towpath", body: "We rebuilt it.", keywords: "towpath, waterways" });
    const all = await listRecords(ctx);
    const names = (t: string) => suggestRecords(t, all).map((r) => r.title);
    expect(names("Bidders must hold ISO 9001 certification")).toEqual(["ISO 9001:2015"]);
    expect(names("Evidence of public liability insurance of £5m")).toEqual(["Public liability insurance"]);
    expect(names("Bidders must be registered in the UK")).toEqual([]);
    expect(evidenceLine(all.find((r) => r.kind === "insurance")!)).toBe("Public liability insurance, £10,000,000, valid to 31 Mar 2027");
  });

  it("validates, updates and deletes only the workspace's own records", async () => {
    const ctx = await testCtx();
    await expect(saveRecord(ctx, { kind: "certificate", title: "" })).rejects.toThrow();
    const r = await saveRecord(ctx, { kind: "policy", title: "Quality policy" });
    await saveRecord(ctx, { kind: "policy", title: "Quality policy 2026" }, r.id);
    await ensureWorkspace(ctx.db, "other");
    await expect(deleteRecord({ ...ctx, workspaceId: "other" }, r.id)).rejects.toThrow(/isn't in your library/);
    expect((await listRecords(ctx)).map((x) => x.title)).toEqual(["Quality policy 2026"]);
  });
});

describe("written response", () => {
  it("adds, drafts, limits and exports sections", async () => {
    const ctx = await testCtx();
    const id = await createManualTender(ctx, { title: "Culvert repair" });
    expect(await addSections(ctx, id, ["Method", "method", "Team"], "added", 5)).toBe(2);
    const [method, team] = await getResponse(ctx, id);
    await expect(updateSection(ctx, id, team.id, { state: "done" })).rejects.toThrow(/Write the section/);
    const s = await updateSection(ctx, id, method.id, { body: "We dig first.", append: "Then we line it.", state: "todo", wordLimit: 5 });
    expect(s).toMatchObject({ body: "We dig first.\n\nThen we line it.", state: "draft", wordLimit: 5 });
    expect(countWords(s.body)).toBe(7);
    const md = toMarkdown("Culvert repair", "Leeds", await getResponse(ctx, id));
    expect(md).toContain("Draft: 2 of 2 sections are not final");
    expect(md).toContain("## 1. Method\n\nWe dig first.");
    await deleteSection(ctx, id, team.id);
    expect(await getResponse(ctx, id)).toHaveLength(1);
  });
});

describe("outcomes", () => {
  const input = (status: string, over = {}) => ({ buyer: "Leeds", status, decision: "bid" as const, outcome: null, price: null, ...over });
  const lost = (reason: string) => ({ result: "lost", value: null, currency: null, winner: "", reason, lesson: "", by: "", at: "" }) as never;

  it("leaves cancelled tenders out of the win rate and never adds currencies together", () => {
    const s = outcomeStats([
      input("won", { price: { amount: 100, currency: "GBP" } }),
      input("won", { price: { amount: 50, currency: "EUR" } }),
      input("lost", { outcome: lost("price") }),
      input("lost", { outcome: lost("cancelled") }),
      input("submitted"),
    ]);
    expect(s.winRate).toBeCloseTo(2 / 3);
    expect(s.wonValue).toHaveLength(2);
    expect(s.waiting).toBe(1);
    expect(outcomeStats([]).winRate).toBeNull();
  });

  it("is recorded by people only, sets the stage, and can be taken back", async () => {
    const ctx = await testCtx();
    const id = await createManualTender(ctx, { title: "Culvert repair", buyer: "Leeds" });
    const mcp: Ctx = { ...ctx, actor: { kind: "system", process: "mcp" } };
    await expect(setOutcome(mcp, id, { result: "won" })).rejects.toThrow();
    await expect(setOutcome(ctx, id, { result: "maybe" })).rejects.toThrow(/Choose/);
    await setOutcome(ctx, id, { result: "won", value: 120_000, currency: "gbp", winner: "ignored", lesson: "Good programme" });
    let e = await getBoardEntry(ctx, id);
    expect(e.item.status).toBe("won");
    expect(e.outcome).toMatchObject({ value: 120_000, currency: "GBP", winner: "", reason: null });
    expect(statsFor(await getBoard(ctx)).wonValue).toEqual([{ currency: "GBP", amount: 120_000, count: 1 }]);
    // Reopening the go/no-go afterwards must not undo a result.
    await setDecision(ctx, id, "bid", "");
    expect((await getBoardEntry(ctx, id)).item.status).toBe("won");
    await clearOutcome(ctx, id);
    e = await getBoardEntry(ctx, id);
    expect([e.item.status, e.outcome]).toEqual(["submitted", null]);
  });
});

describe("site check", () => {
  const place = { status: 200, result: { postcode: "LS1 1UR", latitude: 53.8, longitude: -1.5, country: "England", region: "Yorkshire and The Humber", admin_district: "Leeds", admin_ward: "City", codes: { admin_district: "E08000035" } } };
  const answers = (over: Record<string, unknown> = {}) => async (url: string) => {
    const host = new URL(url).hostname;
    const all: Record<string, unknown> = {
      "api.postcodes.io": place,
      "environment.data.gov.uk": { items: [{ description: "River Aire", severity: "Flood alert", severityLevel: 3 }, { description: "Old", severity: "No longer in force", severityLevel: 4 }] },
      "www.planning.data.gov.uk": { entities: [{ entity: 1, dataset: "flood-risk-zone", name: "", "flood-risk-level": "3" }, { entity: 2, dataset: "conservation-area", name: "City Centre" }] },
      ...over,
    };
    if (all[host] instanceof Error || !all[host]) throw all[host] ?? new Error("no answer");
    return all[host];
  };

  it("reads the location, warnings in force and designations", async () => {
    const s = await checkSite("ls11ur", { getJson: answers(), now: NOW });
    expect(s.floods!.map((f) => f.area)).toEqual(["River Aire"]);
    expect(s.designations!.map((d) => [d.label, d.names])).toEqual([["Flood risk zone", ["Zone 3"]], ["Conservation area", ["City Centre"]]]);
    expect(s.gaps).toEqual([]);
  });

  it("shows a failed service as a gap, never as nothing found", async () => {
    const s = await checkSite("LS1 1UR", { getJson: answers({ "www.planning.data.gov.uk": new Error("down") }), now: NOW });
    expect(s.designations).toBeNull();
    expect(s.gaps[0]).toMatch(/Planning designations couldn't be read/);
    const scot = await checkSite("EH1 1AA", { getJson: answers({ "api.postcodes.io": { ...place, result: { ...place.result, country: "Scotland" } } }), now: NOW });
    expect([scot.floods, scot.designations]).toEqual([null, null]);
    expect(scot.gaps[0]).toContain("only checked for England");
  });

  it("explains bad postcodes and still answers without district figures", async () => {
    const ctx = await testCtx();
    await expect(siteReport(ctx, "nonsense")).rejects.toThrow(/full UK postcode/);
    await expect(checkSite("LS1 1UR", { now: NOW, getJson: async () => Promise.reject(Object.assign(new Error("The provider answered 404"), { status: 404 })) })).rejects.toThrow(/doesn't exist/);
    const r = await siteReport(ctx, "LS1 1UR", { getJson: answers() });
    expect([r.site.district, r.district]).toEqual(["Leeds", null]);
  });
});

describe("new MCP tools", () => {
  it("answer from the same data and can't record a result", async () => {
    const ctx = await testCtx();
    await sync(ctx, [tender("t1", "Drainage renewal"), award("1", "Pipeworks Ltd", 100_000)]);
    await createWatch(ctx, { keywords: "drainage" }, "", new Date(NOW.getTime() - 5 * HOUR));
    const mcp: Ctx = { ...ctx, actor: { kind: "system", process: "mcp" } };
    const call = async (name: string, args = {}) => {
      const r = (await handleMcpJsonRpc(mcp, { id: 1, method: "tools/call", params: { name, arguments: args } }))!.result as { content: { text: string }[]; isError?: boolean };
      expect(r.isError, r.content[0].text).toBeUndefined();
      return JSON.parse(r.content[0].text);
    };
    expect((await call("sf_search_suppliers", { keywords: "drainage" })).results[0].name).toBe("Pipeworks Ltd");
    expect((await call("sf_search_frameworks", { keywords: "drainage", mode: "demo" })).count).toBeGreaterThan(0);
    expect((await call("sf_get_market", { keywords: "drainage" })).suppliers[0]).toMatchObject({ name: "Pipeworks Ltd", publishedValueGBP: 100_000 });
    expect((await call("sf_list_new_matches"))[0].new).toHaveLength(1);
    expect(await call("sf_list_library")).toEqual([]);
    expect((await call("sf_get_results")).winRate).toBeNull();
    const id = await createManualTender(ctx, { title: "Culvert repair" });
    expect((await call("sf_get_buyer_history", { itemId: id })).awards).toBe(0);
    expect(await listSaved(ctx, { module: "tenders" })).toHaveLength(1);
  });
});
