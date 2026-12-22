/**
 * Model Context Protocol (MCP) service for SF Technical Opportunity Desk.
 * Supports Antigravity MCP, Claude Custom Connectors, and any JSON-RPC 2.0 Streamable HTTP MCP client.
 *
 * Security & boundaries:
 *  - Keys are stored only as SHA-256 hashes in `settings` (`mcp.api_key_hash`), scoped by workspace.
 *  - Every tool runs with `{ kind: "system", process: "mcp" }` actor, so core/permissions.ts blocks
 *    any bid submission or human-only outreach action.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { settings } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";
import { isActive } from "@/core/opportunities/readiness";
import { getBoard, summariseBoard } from "./board";
import { getBoq } from "./boq";
import { addChecklistItem, getChecklist } from "./checklist";
import { getDocuments } from "./documents";
import { addNote, getItem, listNotes, listSaved, searchResults, toNormalized } from "./items";
import { createManualTender } from "./manual";
import { getProfile } from "./profile";
import { listRecords } from "./library";
import { buyerHistory, coverageText, getMarket } from "./market";
import { statsFor } from "./outcome";
import { listWatches, watchMatches } from "./watches";
import { validity } from "@/core/opportunities/library";
import { leftOut, type OrgSummary } from "@/core/opportunities/market";
import { moduleDef } from "@/core/opportunities/modules";
import { phrases } from "@/core/opportunities/text";
import type { ModuleId } from "@/core/opportunities/types";
import { getQuotes } from "./quotes";
import { runSearch } from "./search";

const KEY_SETTING = "mcp.api_key_hash";

export function hashMcpToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function getMcpKeyStatus(ctx: Ctx): Promise<{ configured: boolean; updatedAt: string | null }> {
  const [row] = await ctx.db
    .select({ updatedAt: settings.updatedAt })
    .from(settings)
    .where(and(eq(settings.workspaceId, ctx.workspaceId), eq(settings.key, KEY_SETTING)))
    .limit(1);
  return { configured: !!row, updatedAt: row?.updatedAt ?? null };
}

/** Generates a new MCP token, stores its SHA-256 hash, and returns the plaintext token once. */
export async function rotateMcpKey(ctx: Ctx): Promise<string> {
  const token = `sf_mcp_${randomBytes(24).toString("hex")}`;
  const hash = hashMcpToken(token);
  const now = new Date().toISOString();
  await ctx.db
    .insert(settings)
    .values({ workspaceId: ctx.workspaceId, key: KEY_SETTING, value: { hash }, updatedAt: now })
    .onConflictDoUpdate({
      target: [settings.workspaceId, settings.key],
      set: { value: { hash }, updatedAt: now },
    });
  await logHistory(ctx, { entityType: "setting", entityId: KEY_SETTING, event: "rotated", reason: "MCP connector key rotated" });
  return token;
}

export async function disableMcpKey(ctx: Ctx): Promise<void> {
  await ctx.db.delete(settings).where(and(eq(settings.workspaceId, ctx.workspaceId), eq(settings.key, KEY_SETTING)));
  await logHistory(ctx, { entityType: "setting", entityId: KEY_SETTING, event: "disabled", reason: "MCP connector disabled" });
}

/** Resolves a bearer/URL token to a workspace Ctx with a system:mcp actor. */
export async function resolveMcpWorkspace(db: Db, token: string): Promise<Ctx | null> {
  const clean = token.trim();
  if (!clean) return null;
  const targetHash = hashMcpToken(clean);
  const rows = await db.select().from(settings).where(eq(settings.key, KEY_SETTING));
  for (const r of rows) {
    const val = r.value as { hash?: string } | null;
    if (val?.hash && val.hash === targetHash) {
      return { db, workspaceId: r.workspaceId, actor: { kind: "system", process: "mcp" } };
    }
  }
  return null;
}

// ---------------------------------------------------------------- MCP JSON-RPC 2.0

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const TOOLS = [
  {
    name: "sf_search_tenders",
    description:
      "Search SF Technical tenders (demo or live UK Find a Tender). Returns ranked tenders with fit scores, coverage %, and conflict/gap flags.",
    inputSchema: {
      type: "object",
      properties: {
        keywords: { type: "string", description: "Comma-separated keywords, e.g. 'drainage, civil engineering'" },
        geography: { type: "string", description: "Target region or country, e.g. 'United Kingdom'" },
        mode: { type: "string", enum: ["demo", "live"], description: "Data mode: demo (default) or live" },
      },
    },
  },
  {
    name: "sf_list_saved_tenders",
    description: "List saved tenders and their current tracking statuses in the workspace.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", description: "Optional status filter (saved, reviewing, preparing, submitted, dismissed)" },
      },
    },
  },
  {
    name: "sf_get_tender_detail",
    description:
      "Get full evidence-backed fields, source conflicts, notes, and requirements checklist for a specific tender item ID.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string", description: "The tender item UUID" },
      },
    },
  },
  {
    name: "sf_add_checklist_item",
    description: "Add a requirement to a tender's requirements checklist.",
    inputSchema: {
      type: "object",
      required: ["itemId", "text"],
      properties: {
        itemId: { type: "string", description: "The tender item UUID" },
        text: { type: "string", description: "Requirement description (max 500 chars)" },
      },
    },
  },
  {
    name: "sf_add_tender_note",
    description: "Add a private estimator note to a tender.",
    inputSchema: {
      type: "object",
      required: ["itemId", "note"],
      properties: {
        itemId: { type: "string", description: "The tender item UUID" },
        note: { type: "string", description: "Note text (max 5000 chars)" },
      },
    },
  },
  {
    name: "sf_get_bid_board",
    description:
      "List every saved tender with its stage, deadline, go/no-go decision, readiness steps (decision, requirements, documents, pricing) and next action, soonest deadline first. Read-only: people decide and submit.",
    inputSchema: {
      type: "object",
      properties: {
        activeOnly: { type: "boolean", description: "Only bids still being worked on (default true)" },
      },
    },
  },
  {
    name: "sf_get_company_profile",
    description: "Read the SF Technical company profile (services, categories, regions, certifications, contract range).",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "sf_create_manual_tender",
    description: "Log an offline tender (from email, PDF, or portal) into the workspace as user_input evidence, auto-saved as 'reviewing'.",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string" },
        buyer: { type: "string" },
        reference: { type: "string" },
        sourceUrl: { type: "string" },
        geography: { type: "string" },
        summary: { type: "string" },
        categories: { type: "string" },
        opportunityType: { type: "string" },
        deadline: { type: "string" },
        budget: { type: "string" },
        eligibility: { type: "string", description: "Newline-separated eligibility criteria" },
        requiredDocuments: { type: "string", description: "Newline-separated required documents" },
        submissionMethod: { type: "string" },
      },
    },
  },
  {
    name: "sf_get_boq_costing",
    description: "Read a tender's BOQ line items, costing percentages, and deterministic total/warning summary (never guesses unpriced items).",
    inputSchema: {
      type: "object",
      required: ["itemId"],
      properties: {
        itemId: { type: "string", description: "The tender item UUID" },
      },
    },
  },
  {
    name: "sf_list_documents",
    description: "List tracked tender pack documents (ITT, specs, drawings, BOQs, addenda) and their statuses.",
    inputSchema: {
      type: "object",
      required: ["itemId"],
      properties: {
        itemId: { type: "string", description: "The tender item UUID" },
      },
    },
  },
  ...(["suppliers", "frameworks"] as const).map((what) => ({
    name: `sf_search_${what}`,
    description:
      what === "suppliers"
        ? "Find UK firms that won public contracts for a kind of work, from published awards. Values and counts cover only the period already read."
        : "Find UK public procurement frameworks for a kind of work: planned, open to bids, or already awarded.",
    inputSchema: {
      type: "object",
      required: ["keywords"],
      properties: {
        keywords: { type: "string", description: "Comma-separated kinds of work, e.g. 'drainage, resurfacing'" },
        geography: { type: "string", description: "Optional UK region" },
        mode: { type: "string", enum: ["demo", "live"], description: "live (default) or fictional demo data" },
      },
    },
  })),
  {
    name: "sf_get_market",
    description: "Who buys and who wins a kind of public work in the UK, typical value and number of bids, contracts ending soon and planned tenders. From published awards only.",
    inputSchema: {
      type: "object",
      required: ["keywords"],
      properties: { keywords: { type: "string", description: "Comma-separated kinds of work" }, region: { type: "string", description: "Optional UK region" } },
    },
  },
  {
    name: "sf_get_buyer_history",
    description: "What a tender's buyer has bought before and which firms it appointed, from published awards. Past winners are not known bidders.",
    inputSchema: { type: "object", required: ["itemId"], properties: { itemId: { type: "string", description: "The tender item UUID" } } },
  },
  {
    name: "sf_list_new_matches",
    description: "Tenders matching the team's watches that are new since a person last marked them as seen.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "sf_list_library",
    description: "The company's certificates, insurance, policies, case studies and standard answers, with whether each is still in date.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "sf_get_results",
    description: "Win rate, value won, bids waiting and reasons for losing, counted from recorded outcomes of real (not demo) tenders.",
    inputSchema: { type: "object", properties: {} },
  },
];

const org = (o: OrgSummary) => ({ name: o.name, awards: o.awards, publishedValueGBP: o.valued ? Math.round(o.value) : null, note: leftOut(o) || undefined, place: o.place, latest: o.latest });

function toolResult(data: unknown) {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function toolError(msg: string) {
  return { content: [{ type: "text", text: msg }], isError: true };
}

export async function handleMcpJsonRpc(ctx: Ctx, req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
  const id = req.id ?? null;

  // Notifications never get a reply (JSON-RPC 2.0).
  if (typeof req.method === "string" && req.method.startsWith("notifications/")) {
    return null;
  }

  if (req.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (req.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "sf-technical-opportunity-desk", version: "0.1.0" },
      },
    };
  }

  if (req.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
  }

  if (req.method === "tools/call") {
    const params = req.params ?? {};
    const name = typeof params.name === "string" ? params.name : "";
    const args = (typeof params.arguments === "object" && params.arguments ? params.arguments : {}) as Record<string, unknown>;

    try {
      switch (name) {
        case "sf_search_tenders": {
          const mode = args.mode === "live" ? "live" : "demo";
          const out = await runSearch(ctx, "tenders", {
            mode,
            keywords: typeof args.keywords === "string" ? args.keywords : undefined,
            geography: typeof args.geography === "string" ? args.geography : undefined,
          });
          const res = await searchResults(ctx, out.searchId);
          return {
            jsonrpc: "2.0",
            id,
            result: toolResult({
              searchId: out.searchId,
              mode,
              count: res?.rows.length ?? 0,
              results: (res?.rows ?? []).slice(0, 20).map((r) => ({
                id: r.item.id,
                title: r.item.title,
                buyer: r.item.subtitle,
                score: r.match.score,
                coverage: r.match.coverage,
                reasons: r.match.reasons,
                flags: r.match.flags,
              })),
            }),
          };
        }
        case "sf_list_saved_tenders": {
          const rows = await listSaved(ctx, {
            module: "tenders",
            status: typeof args.status === "string" ? args.status : undefined,
          });
          return {
            jsonrpc: "2.0",
            id,
            result: toolResult(
              rows.map((r) => ({
                id: r.id,
                title: r.title,
                buyer: r.subtitle,
                status: r.status,
                savedAt: r.savedAt,
              })),
            ),
          };
        }
        case "sf_get_tender_detail": {
          const itemId = typeof args.id === "string" ? args.id : "";
          const row = await getItem(ctx, itemId);
          const [notes, checklist, documents, boq, quotes] = await Promise.all([
            listNotes(ctx, itemId),
            getChecklist(ctx, itemId),
            getDocuments(ctx, itemId),
            getBoq(ctx, itemId),
            getQuotes(ctx, itemId),
          ]);
          const norm = toNormalized(row);
          return {
            jsonrpc: "2.0",
            id,
            result: toolResult({
              id: row.id,
              title: norm.title,
              buyer: norm.subtitle,
              mode: norm.mode,
              provider: norm.provider,
              status: row.status,
              sourceUrl: norm.sourceUrl,
              fields: norm.fields,
              checklist,
              documents,
              boqSummary: boq.summary,
              quotesCount: quotes.length,
              notes: notes.map((n) => ({ id: n.id, body: n.body, actor: n.actor, createdAt: n.createdAt })),
            }),
          };
        }
        case "sf_add_checklist_item": {
          const itemId = typeof args.itemId === "string" ? args.itemId : "";
          const text = typeof args.text === "string" ? args.text : "";
          await getItem(ctx, itemId);
          const added = await addChecklistItem(ctx, itemId, text);
          return { jsonrpc: "2.0", id, result: toolResult(added) };
        }
        case "sf_add_tender_note": {
          const itemId = typeof args.itemId === "string" ? args.itemId : "";
          const note = typeof args.note === "string" ? args.note : "";
          const added = await addNote(ctx, itemId, note);
          return { jsonrpc: "2.0", id, result: toolResult(added) };
        }
        case "sf_get_bid_board": {
          const board = await getBoard(ctx);
          const rows = args.activeOnly === false ? board : board.filter((e) => isActive(e.item.status));
          return {
            jsonrpc: "2.0",
            id,
            result: toolResult({
              summary: summariseBoard(board),
              tenders: rows.map((e) => ({
                id: e.item.id,
                title: e.item.title,
                buyer: e.item.subtitle,
                mode: e.item.mode,
                status: e.item.status,
                deadline: e.deadline?.raw ?? null,
                deadlineStatus: e.check.label,
                decision: e.decision ? { value: e.decision.value, reason: e.decision.reason, at: e.decision.at } : null,
                ready: e.readiness.ready,
                steps: e.readiness.steps.map((s) => ({ step: s.label, state: s.state, detail: s.detail })),
                nextAction: e.readiness.next?.action ?? null,
                netBidPrice: e.netPrice,
              })),
            }),
          };
        }
        case "sf_get_company_profile": {
          const profile = await getProfile(ctx);
          return { jsonrpc: "2.0", id, result: toolResult(profile) };
        }
        case "sf_create_manual_tender": {
          const s = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : "");
          const title = s("title").trim();
          if (!title) return { jsonrpc: "2.0", id, result: toolError("title is required") };
          const tenderId = await createManualTender(ctx, {
            title,
            buyer: s("buyer"),
            reference: s("reference"),
            sourceUrl: s("sourceUrl"),
            geography: s("geography"),
            summary: s("summary"),
            categories: s("categories"),
            opportunityType: s("opportunityType"),
            deadline: s("deadline"),
            budget: s("budget"),
            eligibility: s("eligibility"),
            requiredDocuments: s("requiredDocuments"),
            submissionMethod: s("submissionMethod"),
          });
          return { jsonrpc: "2.0", id, result: toolResult({ id: tenderId, title, status: "reviewing" }) };
        }
        case "sf_get_boq_costing": {
          const itemId = typeof args.itemId === "string" ? args.itemId : "";
          await getItem(ctx, itemId);
          const boq = await getBoq(ctx, itemId);
          return { jsonrpc: "2.0", id, result: toolResult(boq) };
        }
        case "sf_list_documents": {
          const itemId = typeof args.itemId === "string" ? args.itemId : "";
          await getItem(ctx, itemId);
          const documents = await getDocuments(ctx, itemId);
          return { jsonrpc: "2.0", id, result: toolResult(documents) };
        }
        case "sf_search_suppliers":
        case "sf_search_frameworks": {
          const kind: ModuleId = name === "sf_search_suppliers" ? "suppliers" : "sponsors";
          const s = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : undefined);
          const mode = args.mode === "demo" ? "demo" : "live";
          const def = moduleDef(kind);
          const words = s("keywords");
          const out = await runSearch(ctx, kind, { mode, ...(kind === "suppliers" ? { product: words, region: s("geography") } : { description: words, location: s("geography") }) });
          const res = await searchResults(ctx, out.searchId);
          return {
            jsonrpc: "2.0",
            id,
            result: toolResult({
              searchId: out.searchId,
              mode,
              status: res?.search.status,
              warnings: res?.search.warnings,
              count: res?.rows.length ?? 0,
              results: (res?.rows ?? []).slice(0, 20).map((r) => {
                const it = toNormalized(r.item);
                return { id: r.item.id, name: r.item.title, about: r.item.subtitle, score: r.match.score, reasons: r.match.reasons, flags: r.match.flags, sourceUrl: it.sourceUrl, facts: Object.fromEntries(def.keyFields.filter((k) => it.fields[k]).map((k) => [def.fieldLabels[k] ?? k, def.formatField(k, it.fields[k])])) };
              }),
            }),
          };
        }
        case "sf_get_market": {
          const m = await getMarket(ctx.db, { phrases: phrases(typeof args.keywords === "string" ? args.keywords : ""), region: typeof args.region === "string" ? args.region : undefined });
          return {
            jsonrpc: "2.0",
            id,
            result: toolResult({
              coverage: coverageText(m.covered),
              figures: m.figures,
              buyers: m.buyers.slice(0, 15).map(org),
              suppliers: m.suppliers.slice(0, 15).map(org),
              endingSoon: m.ending.slice(0, 20).map((r) => ({ title: r.title, buyer: r.buyer, supplier: r.supplier, endsOn: r.endsOn, noticeUrl: r.noticeUrl })),
              planned: m.planned.slice(0, 20).map((p) => ({ title: p.title, buyer: p.subtitle, published: p.publishedAt, url: p.sourceUrl })),
            }),
          };
        }
        case "sf_get_buyer_history": {
          const row = await getItem(ctx, typeof args.itemId === "string" ? args.itemId : "");
          const h = await buyerHistory(ctx.db, toNormalized(row));
          return {
            jsonrpc: "2.0",
            id,
            result: toolResult(
              h
                ? { buyer: h.name, awards: h.awards, figures: h.figures, suppliersFor: h.similar.length ? "this category" : "any kind of work", suppliers: h.suppliers.slice(0, 10).map(org), similar: h.similar.slice(0, 15).map((r) => ({ title: r.title, supplier: r.supplier, value: r.value, currency: r.currency, published: r.publishedAt, noticeUrl: r.noticeUrl })) }
                : { buyer: row.subtitle, awards: 0, note: "No published award of this buyer has been read. That does not mean there are none." },
            ),
          };
        }
        case "sf_list_new_matches": {
          const out = [];
          for (const w of await listWatches(ctx)) {
            const { matches } = await watchMatches(ctx, w.id);
            out.push({ watch: w.name, open: matches.length, new: matches.filter((m) => m.isNew).slice(0, 20).map((m) => ({ title: m.item.title, buyer: m.item.subtitle, score: m.match.score, reasons: m.match.reasons, url: m.item.sourceUrl })) });
          }
          return { jsonrpc: "2.0", id, result: toolResult(out) };
        }
        case "sf_list_library": {
          const today = new Date().toISOString().slice(0, 10);
          return { jsonrpc: "2.0", id, result: toolResult((await listRecords(ctx)).map((r) => ({ kind: r.kind, title: r.title, issuer: r.issuer, reference: r.reference, amount: r.amount, currency: r.currency, expiresOn: r.expiresOn, state: validity(r.expiresOn, today), text: r.body }))) };
        }
        case "sf_get_results": {
          return { jsonrpc: "2.0", id, result: toolResult(statsFor((await getBoard(ctx)).filter((e) => e.item.mode !== "demo"))) };
        }
        default:
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Unknown tool: ${name}` },
          };
      }
    } catch (e) {
      return {
        jsonrpc: "2.0",
        id,
        result: toolError(e instanceof Error ? e.message : "Tool execution failed"),
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}
