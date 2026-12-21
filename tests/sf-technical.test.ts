import { describe, expect, it } from "vitest";
import { sfTechnicalBrand } from "@/brand/brands";
import { copyFor } from "@/brand/copy";
import { boqToCsvRows, computeCosting, parseBoqCsv } from "@/core/opportunities/costing";
import { valueOf } from "@/core/opportunities/fields";
import { toCsv } from "@/services/csv";
import { addBoqItem, deleteBoqItem, getBoq, importBoqCsv, loadSampleEngineeringBoq, saveCostingSettings, updateBoqItemRate } from "@/services/opportunities/boq";
import { addChecklistItem, deleteChecklistItem, effectiveStatus, getChecklist, importFromFields, toggleChecklistItem, updateChecklistItem } from "@/services/opportunities/checklist";
import { addDocument, deleteDocument, getDocuments, importDocumentsFromFields, updateDocumentStatus } from "@/services/opportunities/documents";
import { getItem, toNormalized } from "@/services/opportunities/items";
import { createManualTender } from "@/services/opportunities/manual";
import { disableMcpKey, getMcpKeyStatus, handleMcpJsonRpc, resolveMcpWorkspace, rotateMcpKey } from "@/services/opportunities/mcp";
import { addQuote, deleteQuote, getQuotes, lowestQuoteIds, updateQuoteStatus } from "@/services/opportunities/quotes";
import { getBidDeskSummary } from "@/services/opportunities/summary";
import { allProviders, providersFor } from "@/sources/opportunities/registry";
import { testCtx } from "./helpers";

describe("SF Technical brand and config", () => {
  it("defines the sf-technical brand with appropriate tokens", () => {
    expect(sfTechnicalBrand.id).toBe("sf-technical");
    expect(sfTechnicalBrand.appName).toBe("SF Technical");
    expect(sfTechnicalBrand.logoMark).toBe("SF");
    expect(sfTechnicalBrand.light.accent).toBe("#1a3a6b");
    expect(sfTechnicalBrand.dark.accent).toBe("#f0b429");
  });

  it("provides copy overrides for the SF Technical brand", () => {
    const { t, mod } = copyFor(sfTechnicalBrand);
    expect(t("workspace.intro")).toContain("engineering and construction");
    expect(mod("tenders", "name")).toBe("Tenders & Contracts");
    expect(mod("suppliers", "name")).toBe("Supplier Quotations");
  });

  it("registers SF Technical demo providers and scopes demo tenders when BRAND=sf-technical", () => {
    const ids = allProviders().map((p) => p.id);
    expect(ids).toContain("sf-technical-tender-portal");
    expect(ids).toContain("sf-technical-regional-bulletin");

    const prev = process.env.BRAND;
    try {
      process.env.BRAND = "sf-technical";
      const scoped = providersFor("tenders", "demo").map((p) => p.id);
      expect(scoped).toEqual(["sf-technical-tender-portal", "sf-technical-regional-bulletin"]);
    } finally {
      if (prev === undefined) delete process.env.BRAND;
      else process.env.BRAND = prev;
    }
  });
});

describe("SF Technical manual tender intake and checklist", () => {
  it("auto-saves manual tenders as live user_input records, rejects bad URLs, and updates on matching reference", async () => {
    const ctx = await testCtx();

    await expect(
      createManualTender(ctx, {
        title: "Bad URL Test",
        buyer: "",
        reference: "BAD-1",
        sourceUrl: "javascript:alert(1)",
        geography: "",
        summary: "",
        categories: "",
        opportunityType: "",
        deadline: "",
        budget: "",
        eligibility: "",
        requiredDocuments: "",
        submissionMethod: "",
      }),
    ).rejects.toThrow(/http/i);

    const id1 = await createManualTender(ctx, {
      title: "Highway Drainage Upgrade",
      buyer: "County Council",
      reference: "CC-2026-099",
      sourceUrl: "https://tenders.example/cc-099",
      geography: "Midlands",
      summary: "Drainage works on highway A45.",
      categories: "Civil engineering, Drainage",
      opportunityType: "Works",
      deadline: "2026-12-01",
      budget: "£500,000",
      eligibility: "CHAS accredited\nISO 9001",
      requiredDocuments: "ITT\nBOQ",
      submissionMethod: "Online portal",
    });

    const row = await getItem(ctx, id1);
    expect(row.provider).toBe("manual-intake");
    expect(row.mode).toBe("live");
    expect(row.savedAt).not.toBeNull();
    expect(row.status).toBe("reviewing");

    const item = toNormalized(row);
    expect(item.title).toBe("Highway Drainage Upgrade");
    expect(valueOf(item.fields.buyer)).toBe("County Council");
    expect(item.fields.buyer.evidence[0].kind).toBe("user_input");

    // Re-submitting with same reference updates in place and keeps savedAt
    const id2 = await createManualTender(ctx, {
      title: "Highway Drainage Upgrade Phase 2",
      buyer: "County Council",
      reference: "CC-2026-099",
      sourceUrl: "https://tenders.example/cc-099",
      geography: "Midlands",
      summary: "Updated scope.",
      categories: "Civil engineering",
      opportunityType: "Works",
      deadline: "2026-12-15",
      budget: "£550,000",
      eligibility: "CHAS accredited",
      requiredDocuments: "ITT",
      submissionMethod: "Online portal",
    });

    expect(id2).toBe(id1);
    const updatedRow = await getItem(ctx, id1);
    expect(updatedRow.title).toBe("Highway Drainage Upgrade Phase 2");
    expect(updatedRow.savedAt).toBe(row.savedAt);
  });

  it("manages requirements checklist items with statuses, evidence refs, and import dedup", async () => {
    const ctx = await testCtx();
    const itemId = "test-item-123";

    expect(await getChecklist(ctx, itemId)).toEqual([]);

    const item = await addChecklistItem(ctx, itemId, "Hold CHAS accreditation");
    expect(effectiveStatus(item)).toBe("pending");
    expect(item.done).toBe(false);

    await toggleChecklistItem(ctx, itemId, item.id, true);
    let list = await getChecklist(ctx, itemId);
    expect(list[0].done).toBe(true);
    expect(effectiveStatus(list[0])).toBe("met");

    await updateChecklistItem(ctx, itemId, item.id, { status: "missing", evidence: "Renewal pending Q1 2027" });
    list = await getChecklist(ctx, itemId);
    expect(list[0].done).toBe(false);
    expect(list[0].status).toBe("missing");
    expect(list[0].evidence).toBe("Renewal pending Q1 2027");

    const importedCount = await importFromFields(ctx, itemId, [
      "HOLD CHAS ACCREDITATION",
      "ISO 9001 certification",
      "Method statement (max 10 pages)",
    ]);
    expect(importedCount).toBe(2);

    await deleteChecklistItem(ctx, itemId, item.id);
    expect((await getChecklist(ctx, itemId)).length).toBe(2);
  });
});

describe("SF Technical pure costing engine & CSV", () => {
  it("computes deterministic rollup and flags unpriced and mixed-currency lines without converting", () => {
    const now = new Date().toISOString();
    const items = [
      { id: "1", section: "Civils", itemRef: "A-1", description: "Excavation", unit: "m3", quantity: 10, targetRate: 100, currency: "GBP", updatedAt: now },
      { id: "2", section: "Surfacing", itemRef: "B-1", description: "Asphalt", unit: "m2", quantity: 50, targetRate: null, currency: "GBP", updatedAt: now },
      { id: "3", section: "Plant", itemRef: "C-1", description: "Foreign hire", unit: "wk", quantity: 2, targetRate: 500, currency: "EUR", updatedAt: now },
    ];
    const summary = computeCosting(items, {
      currency: "GBP",
      preliminariesPct: 10,
      contingencyPct: 5,
      overheadPct: 10,
      profitMarkupPct: 20,
      taxPct: 20,
    });

    expect(summary.directCost).toBe(1000);
    expect(summary.preliminaries).toBe(100); // 10% of 1000
    expect(summary.subtotalBeforeRisk).toBe(1100);
    expect(summary.contingency).toBe(55); // 5% of 1100
    expect(summary.overhead).toBe(115.5); // 10% of 1155
    expect(summary.totalCost).toBe(1270.5);
    expect(summary.profitMarkup).toBe(254.1); // 20% markup on 1270.5
    expect(summary.netBidPrice).toBe(1524.6);
    expect(summary.tax).toBe(304.92);
    expect(summary.grossBidPrice).toBe(1829.52);
    expect(summary.pricedCount).toBe(1);
    expect(summary.unpricedCount).toBe(1);
    expect(summary.mixedCurrencyCount).toBe(1);
    expect(summary.isComplete).toBe(false);
    expect(summary.warnings.some((w) => w.includes("unpriced"))).toBe(true);
    expect(summary.warnings.some((w) => w.includes("EUR"))).toBe(true);
  });

  it("parses CSV safely and escapes spreadsheet formulas on export", () => {
    const parsed = parseBoqCsv(
      'Section,Ref,Description,Unit,Qty,Rate,Currency,Notes\nCivils,A-1,"Pipes, 300mm",m,10,£45.50,GBP,Note\nSurfacing,B-1,Tarmac,m2,20,,GBP,Unpriced',
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.length).toBe(2);
    expect(parsed.rows[0].description).toBe("Pipes, 300mm");
    expect(parsed.rows[0].targetRate).toBe(45.5);
    expect(parsed.rows[1].targetRate).toBeNull();

    const csv = toCsv(
      boqToCsvRows([
        { id: "1", section: "Test", itemRef: "T-1", description: "=HYPERLINK(\"bad\")", unit: "nr", quantity: 1, targetRate: 10, currency: "GBP", updatedAt: "" },
      ]),
    );
    expect(csv).toContain("'=HYPERLINK");
  });
});

describe("SF Technical documents, BOQ, supplier quotes, and summary", () => {
  it("tracks tender pack documents, BOQ lines, supplier quotes comparison, and workspace KPIs", async () => {
    const ctx = await testCtx();
    const tenderId = await createManualTender(ctx, {
      title: "Bridge Repair Works",
      buyer: "Highways Dept",
      reference: "HD-2026-10",
      sourceUrl: "",
      geography: "United Kingdom",
      summary: "Bridge concrete repairs.",
      categories: "Bridges",
      opportunityType: "Works",
      deadline: "2027-01-15",
      budget: "£250,000",
      eligibility: "ISO 9001",
      requiredDocuments: "ITT\nBOQ",
      submissionMethod: "Portal",
    });

    // Documents
    const doc = await addDocument(ctx, tenderId, { name: "Addendum 1", status: "received" });
    await updateDocumentStatus(ctx, tenderId, doc.id, "ready", "Checked by engineer");
    const importedDocs = await importDocumentsFromFields(ctx, tenderId, [
      { name: "ITT", initialStatus: "needed" },
      { name: "Addendum 1", initialStatus: "needed" }, // dup
    ]);
    expect(importedDocs).toBe(1);
    expect((await getDocuments(ctx, tenderId)).length).toBe(2);
    await deleteDocument(ctx, tenderId, doc.id);

    // BOQ
    expect(await loadSampleEngineeringBoq(ctx, tenderId)).toBe(5);
    await saveCostingSettings(ctx, tenderId, { profitMarkupPct: 12 });
    const extra = await addBoqItem(ctx, tenderId, { section: "Concrete", description: "Concrete repair mortar", quantity: 10, targetRate: null });
    await updateBoqItemRate(ctx, tenderId, extra.id, 80);
    const csvImport = await importBoqCsv(ctx, tenderId, "Section,Description,Qty,Rate\nFinishing,Line painting,100,4");
    expect(csvImport.added).toBe(1);
    expect((await getBoq(ctx, tenderId)).items.length).toBe(7);

    // Supplier quotes comparison (excludes expired and wrong currency)
    const q1 = await addQuote(ctx, tenderId, { supplierName: "Alpha Civils", packageTrade: "Surfacing", boqItemId: extra.id, unitRate: 75, currency: "GBP", validUntil: "2099-01-01" });
    const q2 = await addQuote(ctx, tenderId, { supplierName: "Beta Civils", packageTrade: "Surfacing", boqItemId: extra.id, unitRate: 68, currency: "GBP", validUntil: "2099-01-01" });
    const qExp = await addQuote(ctx, tenderId, { supplierName: "Old Quote Co", packageTrade: "Surfacing", boqItemId: extra.id, unitRate: 10, currency: "GBP", validUntil: "2020-01-01" });
    const qEur = await addQuote(ctx, tenderId, { supplierName: "Euro Co", packageTrade: "Surfacing", boqItemId: extra.id, unitRate: 5, currency: "EUR", validUntil: "2099-01-01" });
    const winners = lowestQuoteIds(await getQuotes(ctx, tenderId), "GBP");
    expect(winners.has(q2.id)).toBe(true);
    expect(winners.has(q1.id)).toBe(false);
    expect(winners.has(qExp.id)).toBe(false);
    expect(winners.has(qEur.id)).toBe(false);

    await updateQuoteStatus(ctx, tenderId, q2.id, "selected");
    await deleteQuote(ctx, tenderId, qExp.id);
    await deleteBoqItem(ctx, tenderId, extra.id);

    // Summary KPIs
    await addChecklistItem(ctx, tenderId, "ISO 9001", { status: "met", evidence: "Cert #123" });
    const summary = await getBidDeskSummary(ctx);
    expect(summary.savedTenders).toBe(1);
    expect(summary.manualTenders).toBe(1);
    expect(summary.checklistMet).toBe(1);
    expect(summary.docsTotal).toBe(1);
    expect(summary.boqTenders).toBe(1);
    expect(summary.quotesCount).toBe(3);
  });
});

describe("SF Technical MCP server & key management", () => {
  it("rotates, resolves, executes MCP tools (incl. manual intake, BOQ, docs), and disables keys", async () => {
    const ctx = await testCtx();

    expect((await getMcpKeyStatus(ctx)).configured).toBe(false);

    const token = await rotateMcpKey(ctx);
    expect(token.startsWith("sf_mcp_")).toBe(true);
    expect((await getMcpKeyStatus(ctx)).configured).toBe(true);

    const mcpCtx = await resolveMcpWorkspace(ctx.db, token);
    expect(mcpCtx).not.toBeNull();
    expect(mcpCtx?.workspaceId).toBe(ctx.workspaceId);
    expect(mcpCtx?.actor).toEqual({ kind: "system", process: "mcp" });
    expect(await resolveMcpWorkspace(ctx.db, "sf_mcp_invalid")).toBeNull();

    const initRes = await handleMcpJsonRpc(mcpCtx!, { jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(initRes?.result).toMatchObject({ protocolVersion: "2024-11-05" });

    const listRes = await handleMcpJsonRpc(mcpCtx!, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = (listRes?.result as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(tools).toContain("sf_search_tenders");
    expect(tools).toContain("sf_create_manual_tender");
    expect(tools).toContain("sf_get_boq_costing");
    expect(tools).toContain("sf_list_documents");

    const createRes = await handleMcpJsonRpc(mcpCtx!, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "sf_create_manual_tender", arguments: { title: "MCP Logged Tender", buyer: "City Works", reference: "MCP-001" } },
    });
    const created = JSON.parse((createRes?.result as { content: { text: string }[] }).content[0].text);
    expect(created.status).toBe("reviewing");

    const boqRes = await handleMcpJsonRpc(mcpCtx!, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "sf_get_boq_costing", arguments: { itemId: created.id } },
    });
    const boqParsed = JSON.parse((boqRes?.result as { content: { text: string }[] }).content[0].text);
    expect(boqParsed.summary.currency).toBe("GBP");

    const docsRes = await handleMcpJsonRpc(mcpCtx!, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "sf_list_documents", arguments: { itemId: created.id } },
    });
    expect(JSON.parse((docsRes?.result as { content: { text: string }[] }).content[0].text)).toEqual([]);

    const searchRes = await handleMcpJsonRpc(mcpCtx!, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "sf_search_tenders", arguments: { keywords: "drainage", mode: "demo" } },
    });
    const parsed = JSON.parse((searchRes?.result as { content: { text: string }[] }).content[0].text);
    expect(parsed.count).toBeGreaterThan(0);

    await disableMcpKey(ctx);
    expect((await getMcpKeyStatus(ctx)).configured).toBe(false);
    expect(await resolveMcpWorkspace(ctx.db, token)).toBeNull();
  });
});
