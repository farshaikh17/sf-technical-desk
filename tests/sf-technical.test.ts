import { describe, expect, it } from "vitest";
import { sfTechnicalBrand } from "@/brand/brands";
import { copyFor } from "@/brand/copy";
import { allProviders } from "@/sources/opportunities/registry";
import { testCtx } from "./helpers";
import { createManualTender } from "@/services/opportunities/manual";
import { addChecklistItem, getChecklist, toggleChecklistItem, deleteChecklistItem, importFromFields } from "@/services/opportunities/checklist";
import { getItem, toNormalized } from "@/services/opportunities/items";
import { valueOf } from "@/core/opportunities/fields";
import { disableMcpKey, getMcpKeyStatus, handleMcpJsonRpc, resolveMcpWorkspace, rotateMcpKey } from "@/services/opportunities/mcp";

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

  it("registers SF Technical demo providers", () => {
    const ids = allProviders().map((p) => p.id);
    expect(ids).toContain("sf-technical-tender-portal");
    expect(ids).toContain("sf-technical-regional-bulletin");
  });
});

describe("SF Technical manual tender intake and checklist", () => {
  it("creates a manual tender with user_input evidence and updates it on matching reference", async () => {
    const ctx = await testCtx();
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

    expect(typeof id1).toBe("string");
    expect(id1.length).toBeGreaterThan(0);

    const row = await getItem(ctx, id1);
    const item = toNormalized(row);
    expect(item.title).toBe("Highway Drainage Upgrade");
    expect(valueOf(item.fields.buyer)).toBe("County Council");
    expect(item.fields.buyer.evidence[0].kind).toBe("user_input");

    // Re-submitting with same reference updates in place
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
  });

  it("manages requirements checklist items including import from fields", async () => {
    const ctx = await testCtx();
    const itemId = "test-item-123";

    // Empty initially
    const init = await getChecklist(ctx, itemId);
    expect(init).toEqual([]);

    // Add item
    const item = await addChecklistItem(ctx, itemId, "Hold CHAS accreditation");
    expect(item.text).toBe("Hold CHAS accreditation");
    expect(item.done).toBe(false);

    // Check list
    const list = await getChecklist(ctx, itemId);
    expect(list.length).toBe(1);

    // Toggle item
    await toggleChecklistItem(ctx, itemId, item.id, true);
    const updated = await getChecklist(ctx, itemId);
    expect(updated[0].done).toBe(true);

    // Import from fields - should deduplicate existing "hold chas accreditation"
    const importedCount = await importFromFields(ctx, itemId, [
      "HOLD CHAS ACCREDITATION", // duplicate, should be skipped
      "ISO 9001 certification",
      "Method statement (max 10 pages)",
    ]);
    expect(importedCount).toBe(2);

    const afterImport = await getChecklist(ctx, itemId);
    expect(afterImport.length).toBe(3);
    expect(afterImport.find((i) => i.text === "ISO 9001 certification")).toBeDefined();

    // Delete item
    await deleteChecklistItem(ctx, itemId, item.id);
    const afterDelete = await getChecklist(ctx, itemId);
    expect(afterDelete.length).toBe(2);
  });
});

describe("SF Technical MCP server & key management", () => {
  it("rotates, resolves, executes MCP tools, and disables keys", async () => {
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

    // initialize
    const initRes = await handleMcpJsonRpc(mcpCtx!, { jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(initRes?.result).toMatchObject({ protocolVersion: "2024-11-05" });

    // tools/list
    const listRes = await handleMcpJsonRpc(mcpCtx!, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = (listRes?.result as { tools: { name: string }[] }).tools;
    expect(tools.map((t) => t.name)).toContain("sf_search_tenders");

    // tools/call: sf_search_tenders (demo)
    const searchRes = await handleMcpJsonRpc(mcpCtx!, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "sf_search_tenders", arguments: { keywords: "drainage", mode: "demo" } },
    });
    const text = (searchRes?.result as { content: { text: string }[] }).content[0].text;
    const parsed = JSON.parse(text);
    expect(parsed.count).toBeGreaterThan(0);

    // disable key
    await disableMcpKey(ctx);
    expect((await getMcpKeyStatus(ctx)).configured).toBe(false);
    expect(await resolveMcpWorkspace(ctx.db, token)).toBeNull();
  });
});
