"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isModuleId, type ModuleId } from "@/core/opportunities/types";
import { toRaw } from "@/core/opportunities/query";
import { PermissionError } from "@/core/permissions";
import { safeNext } from "@/lib/safe-next";
import { addNote, addToList, createList, NotFoundError, removeFromList, requestAiSummary, saveItem, setStatus, unsaveItem } from "@/services/opportunities/items";
import { saveProfile } from "@/services/opportunities/profile";
import { runSearch, SearchInputError } from "@/services/opportunities/search";
import { UsageLimitError } from "@/services/opportunities/usage";
import { getCtx } from "@/services/request";
import { ZodError } from "zod";
import { addChecklistItem, deleteChecklistItem, importFromFields, toggleChecklistItem, updateChecklistItem, type ChecklistStatus } from "@/services/opportunities/checklist";
import { addDocument, deleteDocument, importDocumentsFromFields, updateDocumentStatus, type DocumentCategory, type DocumentStatus } from "@/services/opportunities/documents";
import { addBoqItem, deleteBoqItem, getBoq, importBoqCsv, loadSampleEngineeringBoq, saveCostingSettings, updateBoqItemRate } from "@/services/opportunities/boq";
import { addQuote, deleteQuote, getQuotes, updateQuoteStatus, type QuoteStatus } from "@/services/opportunities/quotes";
import { getItem } from "@/services/opportunities/items";
import { setDecision } from "@/services/opportunities/decision";
import { syncNow } from "@/services/opportunities/background";
import { createWatch, deleteWatch, markSeen, openMatch, refreshWatches } from "@/services/opportunities/watches";
import { deleteRecord, getRecord, saveRecord } from "@/services/opportunities/library";
import { evidenceLine } from "@/core/opportunities/library";
import { addSections, deleteSection, STANDARD_OUTLINE, updateSection } from "@/services/opportunities/response";
import { clearOutcome, setOutcome } from "@/services/opportunities/outcome";
import { getSearch } from "@/services/opportunities/search";

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v : "";
};

function withMessage(path: string, key: "ok" | "error", msg: string) {
  const u = new URL(path, "http://x");
  u.searchParams.set(key, msg.slice(0, 400));
  return `${u.pathname}${u.search}`;
}

function friendly(e: unknown): string {
  if (e instanceof SearchInputError || e instanceof UsageLimitError) return e.message;
  if (e instanceof NotFoundError) return "That item isn't in your workspace (it may have been removed). Refresh and try again.";
  if (e instanceof PermissionError) return "That action isn't allowed for this account.";
  if (e instanceof ZodError) return `Please check the form: ${e.issues[0]?.path.join(".")} — ${e.issues[0]?.message}`;
  const msg = e instanceof Error ? e.message : String(e);
  return /^[A-Z].{3,240}$/.test(msg) ? msg : "Something went wrong. Nothing was lost — please try again.";
}

async function act(back: string, fn: () => Promise<string | void>) {
  let target: string;
  try {
    const r = await fn();
    revalidatePath("/opportunities", "layout");
    target = withMessage(back, "ok", typeof r === "string" ? r : "Saved");
  } catch (e) {
    target = withMessage(back, "error", friendly(e));
  }
  redirect(target);
}

function moduleFrom(v: string): ModuleId {
  if (!isModuleId(v)) throw new Error("Unknown module");
  return v;
}

export async function searchAction(module: string, f: FormData) {
  const m = moduleFrom(module);
  const view = str(f, "view") === "table" ? "&view=table" : "";
  let target: string;
  try {
    const out = await runSearch(await getCtx(), m, toRaw(f));
    target = `/opportunities/${m}?search=${out.searchId}${view}`;
  } catch (e) {
    target = withMessage(`/opportunities/${m}`, "error", friendly(e));
  }
  redirect(target);
}

export async function saveAction(id: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const r = await saveItem(await getCtx(), id, str(f, "status") || undefined);
    return `Saved “${r.title.slice(0, 80)}”`;
  });
}

export async function unsaveAction(id: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    await unsaveItem(await getCtx(), id);
    return "Removed from saved items";
  });
}

export async function statusAction(id: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const r = await setStatus(await getCtx(), id, str(f, "status"));
    return `Status set: ${r.status}`;
  });
}

/** Go / no-go on a tender (a person's decision; see services/opportunities/decision.ts). */
export async function decisionAction(id: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const d = str(f, "decision");
    if (d !== "bid" && d !== "no_bid" && d !== "reopen") throw new Error("Choose Bid or No bid.");
    await setDecision(await getCtx(), id, d === "reopen" ? null : d, str(f, "reason"));
    return d === "bid" ? "Decision recorded: bid" : d === "no_bid" ? "Decision recorded: no bid" : "Decision reopened";
  });
}

export async function noteAction(id: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    await addNote(await getCtx(), id, str(f, "note"));
    return "Note added";
  });
}

export async function createListAction(module: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    const list = await createList(ctx, moduleFrom(module), str(f, "name"));
    const itemId = str(f, "itemId");
    if (itemId) await addToList(ctx, list.id, itemId);
    return itemId ? `Added to new list “${list.name}”` : `List “${list.name}” created`;
  });
}

export async function addToListAction(f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    await addToList(await getCtx(), str(f, "listId"), str(f, "itemId"));
    return "Added to list";
  });
}

export async function removeFromListAction(f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    await removeFromList(await getCtx(), str(f, "listId"), str(f, "itemId"));
    return "Removed from list";
  });
}

export async function profileAction(f: FormData) {
  await act("/opportunities/profile", async () => {
    await saveProfile(await getCtx(), toRaw(f));
    return "Company profile saved — new searches use it for matching";
  });
}

export async function aiSummaryAction(id: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    await requestAiSummary(await getCtx(), id);
    return "AI summary added (labelled as AI — check it against the published text)";
  });
}

// ---------------------------------------------------------------- checklist (SF Technical)

export async function checklistAddAction(itemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const text = typeof f.get("text") === "string" ? (f.get("text") as string).trim() : "";
    await addChecklistItem(await getCtx(), itemId, text);
    return "Requirement added";
  });
}

export async function checklistToggleAction(itemId: string, checkId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const done = f.get("done") === "1";
    await toggleChecklistItem(await getCtx(), itemId, checkId, done);
  });
}

export async function checklistDeleteAction(itemId: string, checkId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    await deleteChecklistItem(await getCtx(), itemId, checkId);
    return "Requirement removed";
  });
}

export async function checklistImportAction(itemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    const rawTexts = f.getAll("texts").flatMap((t) => (typeof t === "string" ? t.split("\n") : []));
    const n = await importFromFields(ctx, itemId, rawTexts);
    return n ? `${n} requirement${n === 1 ? "" : "s"} imported from tender fields` : "All requirements already on the checklist";
  });
}

export async function checklistUpdateAction(itemId: string, checkId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    const status = str(f, "status") as ChecklistStatus;
    const evidence = str(f, "evidence");
    await updateChecklistItem(ctx, itemId, checkId, { status, evidence });
    return "Requirement updated";
  });
}

// ---------------------------------------------------------------- documents (SF Technical)

export async function documentAddAction(itemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    await addDocument(ctx, itemId, {
      name: str(f, "name"),
      category: (str(f, "category") || undefined) as DocumentCategory | undefined,
      status: (str(f, "status") || undefined) as DocumentStatus | undefined,
      version: str(f, "version"),
      sourceRef: str(f, "sourceRef"),
      notes: str(f, "notes"),
    });
    return "Document added to tender pack";
  });
}

export async function documentStatusAction(itemId: string, docId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    await updateDocumentStatus(ctx, itemId, docId, str(f, "status") as DocumentStatus, f.has("notes") ? str(f, "notes") : undefined);
    return "Document status updated";
  });
}

export async function documentDeleteAction(itemId: string, docId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    await deleteDocument(ctx, itemId, docId);
    return "Document removed";
  });
}

export async function documentImportAction(itemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    const reqDocs = f.getAll("requiredDocs").map(String).filter(Boolean).map((name) => ({ name, initialStatus: "needed" as const }));
    const attachments = f.getAll("attachments").map(String).filter(Boolean).map((name) => ({ name, initialStatus: "received" as const }));
    const n = await importDocumentsFromFields(ctx, itemId, [...attachments, ...reqDocs]);
    return n ? `${n} document${n === 1 ? "" : "s"} imported from tender notice` : "All notice documents are already tracked";
  });
}

// ---------------------------------------------------------------- BOQ & costing (SF Technical)

const optFloat = (f: FormData, k: string): number | null => {
  const s = str(f, k).trim().replace(/[£€$,\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`Invalid number for ${k}`);
  return n;
};

export async function boqAddAction(itemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    const qty = optFloat(f, "quantity");
    if (qty === null) throw new Error("Quantity is required.");
    await addBoqItem(ctx, itemId, {
      section: str(f, "section"),
      itemRef: str(f, "itemRef"),
      description: str(f, "description"),
      unit: str(f, "unit"),
      quantity: qty,
      targetRate: optFloat(f, "targetRate"),
      currency: str(f, "currency"),
      notes: str(f, "notes"),
    });
    return "BOQ line added";
  });
}

export async function boqRateAction(itemId: string, boqItemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    await updateBoqItemRate(ctx, itemId, boqItemId, optFloat(f, "targetRate"));
    return "BOQ rate updated";
  });
}

export async function boqDeleteAction(itemId: string, boqItemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    await deleteBoqItem(ctx, itemId, boqItemId);
    return "BOQ line removed";
  });
}

export async function boqImportCsvAction(itemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    const csv = str(f, "csv");
    const out = await importBoqCsv(ctx, itemId, csv);
    if (!out.added && out.errors.length) throw new Error(out.errors[0]);
    return out.errors.length
      ? `Imported ${out.added} BOQ line${out.added === 1 ? "" : "s"} (${out.errors.length} skipped: ${out.errors[0]})`
      : `Imported ${out.added} BOQ line${out.added === 1 ? "" : "s"}`;
  });
}

export async function boqLoadSampleAction(itemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    const n = await loadSampleEngineeringBoq(ctx, itemId);
    return `Loaded ${n} sample BOQ template lines (replace with actual tender quantities)`;
  });
}

export async function costingSettingsAction(itemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    await saveCostingSettings(ctx, itemId, {
      currency: str(f, "currency"),
      preliminariesPct: optFloat(f, "preliminariesPct") ?? undefined,
      contingencyPct: optFloat(f, "contingencyPct") ?? undefined,
      overheadPct: optFloat(f, "overheadPct") ?? undefined,
      profitMarkupPct: optFloat(f, "profitMarkupPct") ?? undefined,
      taxPct: optFloat(f, "taxPct") ?? undefined,
      notes: str(f, "notes"),
    });
    return "Costing percentages updated";
  });
}

// ---------------------------------------------------------------- supplier quotes (SF Technical)

export async function quoteAddAction(itemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    await addQuote(ctx, itemId, {
      supplierName: str(f, "supplierName"),
      packageTrade: str(f, "packageTrade"),
      boqItemId: str(f, "boqItemId") || null,
      reference: str(f, "reference"),
      currency: str(f, "currency"),
      unitRate: optFloat(f, "unitRate"),
      totalAmount: optFloat(f, "totalAmount"),
      validUntil: str(f, "validUntil") || null,
      status: (str(f, "status") || "received") as QuoteStatus,
      evidenceNote: str(f, "evidenceNote"),
    });
    return "Supplier quotation recorded";
  });
}

export async function quoteStatusAction(itemId: string, quoteId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    await updateQuoteStatus(ctx, itemId, quoteId, str(f, "status") as QuoteStatus);
    return "Quote status updated";
  });
}

export async function quoteDeleteAction(itemId: string, quoteId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    await deleteQuote(ctx, itemId, quoteId);
    return "Quote removed";
  });
}

export async function quoteApplyToBoqAction(itemId: string, quoteId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    const [quotes, boq] = await Promise.all([getQuotes(ctx, itemId), getBoq(ctx, itemId)]);
    const quote = quotes.find((q) => q.id === quoteId);
    if (!quote) throw new Error("Quote not found.");
    if (!quote.boqItemId) throw new Error("Link this quote to a BOQ line item before applying its rate.");
    const boqItem = boq.items.find((b) => b.id === quote.boqItemId);
    if (!boqItem) throw new Error("Linked BOQ line item no longer exists.");
    if (quote.currency.toUpperCase() !== boqItem.currency.toUpperCase()) {
      throw new Error(`Currency mismatch (${quote.currency} vs ${boqItem.currency}) — no currency conversion is performed.`);
    }
    const rate = quote.unitRate ?? (quote.totalAmount !== null && boqItem.quantity > 0 ? quote.totalAmount / boqItem.quantity : null);
    if (rate === null) throw new Error("This quote has no unit rate or total amount to apply.");
    await updateBoqItemRate(ctx, itemId, boqItem.id, rate, { quoteId: quote.id, supplierName: quote.supplierName });
    await updateQuoteStatus(ctx, itemId, quote.id, "selected");
    return `Applied ${quote.supplierName}'s rate (${quote.currency} ${rate.toFixed(2)}) to ${boqItem.itemRef}`;
  });
}

// ---------------------------------------------------------------- sample company profile (SF Technical)

export async function loadSampleProfileAction() {
  await act("/opportunities/profile", async () => {
    await saveProfile(await getCtx(), {
      companyName: "SF Technical Ltd (Sample — edit with your real details)",
      description: "Multi-disciplinary civil engineering, structural inspection, drainage, groundworks and M&E contracting.",
      services: "Civil engineering, Structural engineering, Drainage, Road works, M&E maintenance, Groundworks, Bridges",
      categories: "Civil engineering, Structural engineering, Drainage, Refurbishment, Water infrastructure",
      regions: "United Kingdom, Granfield, Northvale, Castleford, Thornton, Millbrook",
      certifications: "ISO 9001, ISO 14001, CHAS, Constructionline Gold",
      minContractValue: "40000",
      maxContractValue: "4000000",
      currency: "GBP",
      minPrepDays: "14",
    });
    return "Loaded editable SF Technical sample profile — review and replace with your real details";
  });
}
// ---------------------------------------------------------------- background sync and watches

export async function syncNowAction(f: FormData) {
  await act(safeNext(f.get("back")), async () => syncNow(await getCtx()));
}

export async function watchCreateAction(f: FormData) {
  const back = safeNext(f.get("back"));
  let target: string;
  try {
    const ctx = await getCtx();
    // From a results page the watch repeats that search; otherwise it is made from the form.
    const searchId = str(f, "searchId");
    const search = searchId ? await getSearch(ctx, searchId) : null;
    if (searchId && search?.module !== "tenders") throw new Error("That search isn't in your workspace.");
    const w = await createWatch(ctx, search ? search.query : toRaw(f), str(f, "name"));
    revalidatePath("/opportunities", "layout");
    target = withMessage(`/opportunities/watches/${w.id}`, "ok", `Watching “${w.name}”`);
  } catch (e) {
    target = withMessage(back, "error", friendly(e));
  }
  redirect(target);
}

export async function watchDeleteAction(id: string) {
  await act("/opportunities/watches", async () => {
    await deleteWatch(await getCtx(), id);
    return "Watch deleted";
  });
}

export async function watchSeenAction(id: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await markSeen(ctx, id, new Date(str(f, "until")));
    await refreshWatches(ctx.db, new Date(), ctx.workspaceId);
    return "Marked as seen";
  });
}

export async function watchOpenAction(id: string, key: string, f: FormData) {
  let target: string;
  try {
    const ctx = await getCtx();
    const itemId = await openMatch(ctx, id, key);
    if (str(f, "save") === "1") await saveItem(ctx, itemId);
    target = `/opportunities/tenders/${itemId}${str(f, "save") === "1" ? "?ok=Saved" : ""}`;
  } catch (e) {
    target = withMessage(`/opportunities/watches/${encodeURIComponent(id)}`, "error", friendly(e));
  }
  redirect(target);
}

// ---------------------------------------------------------------- company library

export async function recordSaveAction(id: string | null, f: FormData) {
  await act(id ? `/opportunities/library?edit=${encodeURIComponent(id)}` : "/opportunities/library", async () => {
    const r = await saveRecord(await getCtx(), toRaw(f), id ?? undefined);
    return `${id ? "Updated" : "Added"} “${r.title}”`;
  });
}

export async function recordDeleteAction(id: string) {
  await act("/opportunities/library", async () => {
    await deleteRecord(await getCtx(), id);
    return "Deleted from the library";
  });
}

/** Use a library record as evidence for a requirement. The person pressing the button is confirming it fits. */
export async function checklistUseRecordAction(itemId: string, checkId: string, recordId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    const r = await getRecord(ctx, recordId);
    await updateChecklistItem(ctx, itemId, checkId, { status: "met", evidence: evidenceLine(r) });
    return `Requirement met with “${r.title}”`;
  });
}

// ---------------------------------------------------------------- written response

export async function responseAddAction(itemId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    const from = str(f, "from");
    const titles = from === "outline" ? STANDARD_OUTLINE : from === "notice" ? f.getAll("titles").map(String) : [str(f, "title")];
    if (!titles.some((t) => t.trim())) throw new Error("Give the section a title.");
    const n = await addSections(ctx, itemId, titles, from === "outline" || from === "notice" ? from : "added", optFloat(f, "wordLimit"));
    return n ? `${n} section${n === 1 ? "" : "s"} added` : "Those sections are already there";
  });
}

export async function responseSaveAction(itemId: string, sectionId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    // Inserting library text also keeps what was typed and not saved yet.
    const recordId = str(f, "insert");
    const append = recordId ? (await getRecord(ctx, recordId)).body : undefined;
    const s = await updateSection(ctx, itemId, sectionId, { body: str(f, "body"), state: str(f, "state"), wordLimit: optFloat(f, "wordLimit"), append });
    return recordId ? "Library text added at the end. Adapt it to this tender." : `Saved “${s.title.slice(0, 80)}”`;
  });
}

export async function responseDeleteAction(itemId: string, sectionId: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    await getItem(ctx, itemId);
    await deleteSection(ctx, itemId, sectionId);
    return "Section removed";
  });
}

// ---------------------------------------------------------------- outcome

export async function outcomeAction(id: string, f: FormData) {
  await act(safeNext(f.get("back")), async () => {
    const ctx = await getCtx();
    if (str(f, "result") === "clear") {
      await clearOutcome(ctx, id);
      return "Outcome cleared: waiting for a result again";
    }
    await setOutcome(ctx, id, { result: str(f, "result"), value: optFloat(f, "value"), currency: str(f, "currency"), winner: str(f, "winner"), reason: str(f, "reason"), lesson: str(f, "lesson") });
    return "Outcome recorded";
  });
}
