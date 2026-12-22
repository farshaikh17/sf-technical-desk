/** Bid board, readiness, go/no-go, calendar, and the memory of open live notices. */
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { parseDeadline } from "@/core/opportunities/dates";
import { toIcs } from "@/core/opportunities/ics";
import { tenderQuery } from "@/core/opportunities/modules/tenders";
import { assessReadiness, type ReadinessInput } from "@/core/opportunities/readiness";
import type { NormalizedItem } from "@/core/opportunities/types";
import { liveTenders, sourceCache } from "@/db/schema";
import { ensureWorkspace, type Ctx } from "@/services/context";
import { calendarEntries, getBoard, getBoardEntry, summariseBoard } from "@/services/opportunities/board";
import { addBoqItem } from "@/services/opportunities/boq";
import { addChecklistItem } from "@/services/opportunities/checklist";
import { getDecision, setDecision } from "@/services/opportunities/decision";
import { addDocument } from "@/services/opportunities/documents";
import { getItem, setStatus } from "@/services/opportunities/items";
import { createManualTender, type ManualTenderInput } from "@/services/opportunities/manual";
import { handleMcpJsonRpc } from "@/services/opportunities/mcp";
import { MAX_RESULTS, runSearch } from "@/services/opportunities/search";
import { tenderIndex } from "@/services/opportunities/tender-index";
import { MAX_CACHE_BYTES, pruneCache, readCache, writeCache } from "@/services/source-cache";
import { findATender, normalizeRelease } from "@/sources/opportunities/find-a-tender";
import type { Provider } from "@/sources/opportunities/types";
import { testCtx } from "./helpers";

const NOW = new Date("2026-10-09T10:00:00Z");
const DAY = 86_400_000;

const manual = (over: Partial<ManualTenderInput> = {}): ManualTenderInput => ({
  title: "Culvert repair",
  buyer: "Example Council",
  reference: "",
  sourceUrl: "",
  geography: "",
  summary: "",
  categories: "",
  opportunityType: "",
  deadline: "2026-11-02T12:00:00Z",
  budget: "",
  eligibility: "",
  requiredDocuments: "",
  submissionMethod: "",
  ...over,
});

const release = (id: string, over: Record<string, unknown> = {}, tender: Record<string, unknown> = {}) => ({
  ocid: `ocds-${id}`,
  id: `${id}-2026`,
  date: "2026-10-08T09:00:00Z",
  tag: ["tender"],
  buyer: { name: "Example Borough Council" },
  parties: [{ name: "Example Borough Council", roles: ["buyer"] }],
  tender: { title: `Drainage works ${id}`, description: "Drainage", status: "active", value: { amount: 40000, currency: "GBP" }, tenderPeriod: { endDate: "2026-11-02T12:00:00Z" }, ...tender },
  ...over,
});

describe("bid readiness", () => {
  const complete: ReadinessInput = {
    decision: "bid",
    requirements: ["met", "na"],
    documents: ["ready"],
    pricing: { lines: 2, unpriced: 0, otherCurrency: 0, sample: false },
    quotes: [],
    today: "2026-10-09",
  };
  const state = (over: Partial<ReadinessInput>, key: string) => assessReadiness({ ...complete, ...over }).steps.find((s) => s.key === key)!;

  it("is ready only when all four steps are done", () => {
    expect(assessReadiness(complete)).toMatchObject({ ready: true, doneCount: 4, next: null });
    const empty = assessReadiness({ ...complete, decision: null, requirements: [], documents: [], pricing: { lines: 0, unpriced: 0, otherCurrency: 0, sample: false } });
    expect(empty).toMatchObject({ ready: false, doneCount: 0 });
    expect(empty.next?.key).toBe("decision");
  });

  it("blocks on missing requirements, the sample BOQ and expired selected quotes, and never calls unpriced work done", () => {
    expect(state({ requirements: ["met", "missing"] }, "requirements").state).toBe("blocked");
    expect(state({ requirements: ["met", "pending"] }, "requirements").state).toBe("progress");
    expect(state({ documents: ["ready", "needed"] }, "documents")).toMatchObject({ state: "progress", action: "Get 1 document" });
    expect(state({ pricing: { ...complete.pricing, sample: true } }, "pricing").state).toBe("blocked");
    expect(state({ pricing: { ...complete.pricing, unpriced: 1 } }, "pricing").state).toBe("progress");
    expect(state({ quotes: [{ status: "selected", validUntil: "2026-10-08" }] }, "pricing")).toMatchObject({ state: "blocked", page: "quotes" });
    expect(state({ quotes: [{ status: "selected", validUntil: "2026-10-09" }, { status: "received", validUntil: "2020-01-01" }] }, "pricing").state).toBe("done");
  });
});

describe("calendar file", () => {
  const entry = (raw: string, title = "Bid due") => ({ uid: "u1", title, deadline: parseDeadline(raw)!, description: "Council", url: null });

  it("uses a timed event only when the instant is known; otherwise an all-day event that says so", () => {
    const timed = toIcs("Deadlines", [entry("2026-11-02T12:00:00Z")], NOW);
    expect(timed).toContain("DTSTART:20261102T120000Z");
    const day = toIcs("Deadlines", [entry("2026-12-31")], NOW).replace(/\r\n /g, "");
    expect(day).toContain("DTSTART;VALUE=DATE:20261231");
    expect(day).toContain("DTEND;VALUE=DATE:20270101");
    expect(day).toMatch(/not published: check the original notice/);
  });

  it("escapes text, folds at 75 bytes and can't be broken out of by a notice title", () => {
    const title = `Works, phase 1; ${"é".repeat(80)}\r\nEND:VCALENDAR`;
    const ics = toIcs("Deadlines", [entry("2026-11-02T12:00:00Z", title)], NOW);
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.match(/^END:VCALENDAR/gm)).toHaveLength(1);
    expect(ics.replace(/\r\n /g, "")).toContain("SUMMARY:Works\\, phase 1\\; ");
  });
});

describe("go / no-go decision", () => {
  it("moves the tender to the matching stage, needs a reason for no bid, and leaves submitted bids alone", async () => {
    const ctx = await testCtx();
    const id = await createManualTender(ctx, manual());
    await setDecision(ctx, id, "bid");
    expect((await getItem(ctx, id)).status).toBe("preparing");
    await expect(setDecision(ctx, id, "no_bid", "  ")).rejects.toThrow(/why/);
    await setDecision(ctx, id, "no_bid", "Too far away");
    expect((await getItem(ctx, id)).status).toBe("dismissed");
    expect(await getDecision(ctx, id)).toMatchObject({ value: "no_bid", reason: "Too far away" });
    await setDecision(ctx, id, null);
    expect(await getDecision(ctx, id)).toBeNull();
    expect((await getItem(ctx, id)).status).toBe("reviewing");
    await setStatus(ctx, id, "submitted");
    await setDecision(ctx, id, "bid");
    expect((await getItem(ctx, id)).status).toBe("submitted");
  });

  it("can't be recorded by an AI assistant, which can only read the board", async () => {
    const ctx = await testCtx();
    const id = await createManualTender(ctx, manual());
    const bot: Ctx = { ...ctx, actor: { kind: "system", process: "mcp" } };
    await expect(setDecision(bot, id, "bid")).rejects.toThrow();
    const res = await handleMcpJsonRpc(bot, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "sf_get_bid_board", arguments: {} } });
    const board = JSON.parse((res?.result as { content: { text: string }[] }).content[0].text);
    expect(board.tenders).toHaveLength(1);
    expect(board.tenders[0]).toMatchObject({ id, decision: null, nextAction: "Decide whether to bid", ready: false });
    const list = await handleMcpJsonRpc(bot, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect((list?.result as { tools: { name: string }[] }).tools.some((t) => /decision|decide/.test(t.name))).toBe(false);
    expect(await handleMcpJsonRpc(bot, { jsonrpc: "2.0", method: "notifications/cancelled" })).toBeNull();
  });
});

describe("bid board", () => {
  it("orders by deadline, sums up the work, and exports only dates still ahead for active bids", async () => {
    const ctx = await testCtx();
    const later = await createManualTender(ctx, manual({ title: "Later" }));
    const soon = await createManualTender(ctx, manual({ title: "Soon", deadline: "2026-10-12T12:00:00Z" }));
    const past = await createManualTender(ctx, manual({ title: "Past", deadline: "2026-10-01T12:00:00Z" }));
    const open = await createManualTender(ctx, manual({ title: "No date", deadline: "" }));
    const sent = await createManualTender(ctx, manual({ title: "Sent" }));
    await setStatus(ctx, sent, "submitted");
    await addChecklistItem(ctx, later, "CHAS", { status: "missing" });

    await setDecision(ctx, soon, "bid");
    await addChecklistItem(ctx, soon, "ISO 9001", { status: "met" });
    await addDocument(ctx, soon, { name: "Form of tender", status: "ready" });
    await addBoqItem(ctx, soon, { section: "Works", description: "Pipe", quantity: 10, targetRate: 100 });

    const board = await getBoard(ctx, NOW);
    expect(board[0].item.id).toBe(soon);
    expect(board.at(-1)!.item.id).toBe(past);
    expect(summariseBoard(board)).toEqual({ active: 3, closingSoon: 1, blocked: 1, ready: 1, submitted: 1, overdue: 1 });
    expect(board[0].netPrice!.amount).toBeGreaterThanOrEqual(1000);
    expect(board.find((e) => e.item.id === later)!.netPrice).toBeNull();
    expect((await getBoardEntry(ctx, soon, NOW)).readiness).toEqual(board[0].readiness);

    const cal = calendarEntries(board, "https://desk.example", NOW);
    expect(cal.map((c) => c.title).sort()).toEqual(["Bid due: Later", "Bid due: Soon"]);
    expect(cal.some((c) => c.url?.endsWith(open))).toBe(false);
  });

  it("never crosses workspaces", async () => {
    const ctx = await testCtx();
    const id = await createManualTender(ctx, manual());
    await setDecision(ctx, id, "bid", "private reason");
    await ensureWorkspace(ctx.db, "ws-other", "Other");
    const other: Ctx = { ...ctx, workspaceId: "ws-other" };
    expect(await getBoard(other, NOW)).toEqual([]);
    expect(await getDecision(other, id)).toBeNull();
    await expect(getBoardEntry(other, id, NOW)).rejects.toThrow();
    await expect(setDecision(other, id, "bid")).rejects.toThrow();
  });
});

describe("memory of open live notices", () => {
  const search = (ctx: Ctx, releases: unknown[], now: Date) =>
    findATender.search(tenderQuery.parse({ mode: "live" }), {
      now,
      getJson: async () => ({ releases }),
      cache: { get: async () => null, set: async () => {} },
      index: tenderIndex(ctx.db, findATender.id, now),
    });
  const refs = (r: { items: NormalizedItem[] }) => r.items.map((i) => i.fields.reference.value).sort();

  it("adds open notices from earlier searches, applies updates, and drops awarded, cancelled and closed ones", async () => {
    const ctx = await testCtx();
    const first = await search(ctx, ["a", "b", "c"].map((x) => release(x)), NOW);
    expect(first.coverage).toMatch(/No earlier notices/);

    const later = new Date(NOW.getTime() + 5 * DAY);
    const date = "2026-10-14T09:00:00Z";
    const second = await search(
      ctx,
      [
        // An update that repeats only the new deadline, an award, and a cancellation.
        { ...release("a"), id: "a2-2026", date, tag: ["tenderUpdate"], tender: { tenderPeriod: { endDate: "2026-11-20T12:00:00Z" } } },
        { ...release("b"), id: "b2-2026", date, tag: ["award"] },
        release("d", { date }),
      ],
      later,
    );
    expect(refs(second)).toEqual(["a2-2026", "c-2026", "d-2026"]);
    expect(second.coverage).toMatch(/Added 1 still-open notice found by earlier searches/);
    const a = second.items.find((i) => i.fields.reference.value === "a2-2026")!;
    expect(a.title).toBe("Drainage works a");
    expect(a.fields.budget.state).toBe("known");
    expect(a.fields.deadline.raw).toBe("2026-11-20T12:00:00Z");

    await search(ctx, [{ ...release("c"), id: "c2-2026", date, tag: ["tenderCancellation"], tender: { status: "cancelled" } }], later);
    expect(refs(await search(ctx, [], later))).toEqual(["a2-2026", "d-2026"]);
    // After 2 November only the extended deadline is still open, and closed rows are deleted.
    const nov = new Date("2026-11-05T00:00:00Z");
    expect(refs(await search(ctx, [], nov))).toEqual(["a2-2026"]);
    expect(await ctx.db.select({ key: liveTenders.key }).from(liveTenders)).toHaveLength(1);
  });

  it("a missing table only costs the extra coverage, not the search", async () => {
    const ctx = await testCtx();
    await ctx.db.run(sql`drop table live_tenders`);
    expect(refs(await search(ctx, [release("a")], NOW))).toEqual(["a-2026"]);
  });
});

describe("live search limits", () => {
  it("skips caching pages over the database's value limit and prunes old ones", async () => {
    const { db } = await testCtx();
    expect(await writeCache(db, "small", { ok: 1 })).toBe(true);
    // Counted in bytes: these characters take three each.
    expect(await writeCache(db, "big", "€".repeat(MAX_CACHE_BYTES / 3))).toBe(false);
    expect(await readCache(db, "big", DAY)).toBeNull();
    await db.insert(sourceCache).values({ key: "old", value: 1, fetchedAt: new Date(Date.now() - 2 * DAY).toISOString() });
    await pruneCache(db);
    expect((await db.select().from(sourceCache)).map((r) => r.key)).toEqual(["small"]);
  });

  it("stores the best results up to the cap and says how many matched", async () => {
    const ctx = await testCtx();
    const items = Array.from({ length: MAX_RESULTS + 5 }, (_, i) => normalizeRelease(release(`n${i}`), NOW));
    const live: Provider<Record<string, unknown>> = { id: "fake", name: "Fake", module: "tenders", mode: "live", description: "", storagePolicy: "", available: () => ({ ok: true }), search: async () => ({ items, warnings: [] }) };
    const out = await runSearch(ctx, "tenders", { mode: "live" }, { now: NOW, providers: [live] });
    expect(out).toMatchObject({ status: "partial", resultCount: MAX_RESULTS });
  });
});
