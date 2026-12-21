/**
 * Tender Pack Documents tracker.
 * Tracks required documents, specifications, BOQs, drawings, and addenda per tender.
 * Scoped per workspace in `settings` (`opp_docs:<itemId>`). Logs every change to `history`.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { assertCan } from "@/core/permissions";
import { settings } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";

export type DocumentCategory = "ITT" | "Specification" | "BOQ" | "Drawing" | "Addendum" | "Submission" | "Other";
export type DocumentStatus = "needed" | "received" | "reviewed" | "drafted" | "ready";

export const DOCUMENT_CATEGORIES: DocumentCategory[] = ["ITT", "Specification", "BOQ", "Drawing", "Addendum", "Submission", "Other"];
export const DOCUMENT_STATUSES: { id: DocumentStatus; label: string; tone: "neutral" | "info" | "warn" | "ok" }[] = [
  { id: "needed", label: "Needed", tone: "warn" },
  { id: "received", label: "Received", tone: "info" },
  { id: "reviewed", label: "Reviewed", tone: "info" },
  { id: "drafted", label: "Drafted", tone: "info" },
  { id: "ready", label: "Ready", tone: "ok" },
];

export interface TenderDocument {
  id: string;
  name: string;
  category: DocumentCategory;
  status: DocumentStatus;
  version: string;
  sourceRef: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

const keyFor = (itemId: string) => `opp_docs:${itemId}`;

function guessCategory(name: string): DocumentCategory {
  const s = name.toLowerCase();
  if (/boq|bill of quantit|pricing|schedule of rates/.test(s)) return "BOQ";
  if (/draw|plan|layout|sk\d/.test(s)) return "Drawing";
  if (/addend|corrigend|clarif/.test(s)) return "Addendum";
  if (/spec|survey|report|impact|investigation/.test(s)) return "Specification";
  if (/itt|rfp|rfq|invitation|brief|selection questionnaire|\bsq\b/.test(s)) return "ITT";
  if (/proposal|method statement|policy|form|pro-forma|response|certificate/.test(s)) return "Submission";
  return "Other";
}

export async function getDocuments(ctx: Ctx, itemId: string): Promise<TenderDocument[]> {
  const [row] = await ctx.db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.workspaceId, ctx.workspaceId), eq(settings.key, keyFor(itemId))))
    .limit(1);
  return Array.isArray(row?.value) ? (row.value as TenderDocument[]) : [];
}

async function saveDocuments(ctx: Ctx, itemId: string, docs: TenderDocument[]) {
  const now = new Date().toISOString();
  await ctx.db
    .insert(settings)
    .values({ workspaceId: ctx.workspaceId, key: keyFor(itemId), value: docs, updatedAt: now })
    .onConflictDoUpdate({
      target: [settings.workspaceId, settings.key],
      set: { value: docs, updatedAt: now },
    });
}

export async function addDocument(
  ctx: Ctx,
  itemId: string,
  input: { name: string; category?: DocumentCategory; status?: DocumentStatus; version?: string; sourceRef?: string; notes?: string },
): Promise<TenderDocument> {
  assertCan(ctx.actor, "record.write");
  const name = input.name.trim().slice(0, 300);
  if (!name) throw new Error("Document name cannot be empty.");
  const ref = (input.sourceRef ?? "").trim().slice(0, 1000);
  if (ref && /^javascript:/i.test(ref)) throw new Error("Invalid source reference.");

  const docs = await getDocuments(ctx, itemId);
  const now = new Date().toISOString();
  const doc: TenderDocument = {
    id: randomUUID(),
    name,
    category: input.category && DOCUMENT_CATEGORIES.includes(input.category) ? input.category : guessCategory(name),
    status: input.status && DOCUMENT_STATUSES.some((s) => s.id === input.status) ? input.status : "needed",
    version: (input.version ?? "").trim().slice(0, 40),
    sourceRef: ref,
    notes: (input.notes ?? "").trim().slice(0, 1000),
    createdAt: now,
    updatedAt: now,
  };
  docs.push(doc);
  await saveDocuments(ctx, itemId, docs);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "document_added", reason: name });
  return doc;
}

export async function updateDocumentStatus(
  ctx: Ctx,
  itemId: string,
  docId: string,
  status: DocumentStatus,
  notes?: string,
): Promise<void> {
  assertCan(ctx.actor, "record.write");
  if (!DOCUMENT_STATUSES.some((s) => s.id === status)) throw new Error("Invalid document status.");
  const docs = await getDocuments(ctx, itemId);
  const idx = docs.findIndex((d) => d.id === docId);
  if (idx === -1) throw new Error("Document not found.");
  docs[idx] = {
    ...docs[idx],
    status,
    ...(notes !== undefined ? { notes: notes.trim().slice(0, 1000) } : {}),
    updatedAt: new Date().toISOString(),
  };
  await saveDocuments(ctx, itemId, docs);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "document_status_changed", newStatus: status, reason: docs[idx].name });
}

export async function deleteDocument(ctx: Ctx, itemId: string, docId: string): Promise<void> {
  assertCan(ctx.actor, "record.write");
  const docs = await getDocuments(ctx, itemId);
  const next = docs.filter((d) => d.id !== docId);
  if (next.length === docs.length) throw new Error("Document not found.");
  await saveDocuments(ctx, itemId, next);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "document_deleted", reason: docId });
}

export async function importDocumentsFromFields(
  ctx: Ctx,
  itemId: string,
  candidates: { name: string; initialStatus: DocumentStatus; sourceRef?: string }[],
): Promise<number> {
  assertCan(ctx.actor, "record.write");
  const existing = await getDocuments(ctx, itemId);
  const seen = new Set(existing.map((d) => d.name.toLowerCase()));
  const now = new Date().toISOString();
  const additions: TenderDocument[] = [];
  for (const c of candidates) {
    const name = c.name.trim().slice(0, 300);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    additions.push({
      id: randomUUID(),
      name,
      category: guessCategory(name),
      status: c.initialStatus,
      version: "",
      sourceRef: (c.sourceRef ?? "").slice(0, 1000),
      notes: "Imported from tender notice fields",
      createdAt: now,
      updatedAt: now,
    });
  }
  if (!additions.length) return 0;
  await saveDocuments(ctx, itemId, [...existing, ...additions]);
  await logHistory(ctx, {
    entityType: "opportunity",
    entityId: itemId,
    event: "documents_imported",
    reason: `${additions.length} document${additions.length === 1 ? "" : "s"} imported from tender fields`,
  });
  return additions.length;
}
