/** The written part of a bid: sections with their own word limit, draft text and state. A person writes and submits it. */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { assertCan } from "@/core/permissions";
import { settings } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";

export const SECTION_STATES = [
  { id: "todo", label: "Not started", tone: "neutral" },
  { id: "draft", label: "Draft", tone: "warn" },
  { id: "done", label: "Final", tone: "ok" },
] as const;
export type SectionState = (typeof SECTION_STATES)[number]["id"];

export interface ResponseSection {
  id: string;
  title: string;
  /** Where the section came from. */
  source: "notice" | "outline" | "added";
  wordLimit: number | null;
  body: string;
  state: SectionState;
  updatedAt: string;
}

/** A common order for a works or services bid, for notices that don't list the questions. */
export const STANDARD_OUTLINE = ["Summary of our offer", "Understanding of the requirement", "Method and programme", "Team and relevant experience", "Health, safety and quality", "Social value and environment"];

const MAX_SECTIONS = 60;
const MAX_BODY = 30_000;
/** All sections share one stored value, and D1 refuses values over 2 MB. */
const MAX_TOTAL = 600_000;
const keyFor = (itemId: string) => `opp_response:${itemId}`;

export const countWords = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export async function getResponse(ctx: Ctx, itemId: string): Promise<ResponseSection[]> {
  const [row] = await ctx.db.select({ value: settings.value }).from(settings).where(and(eq(settings.workspaceId, ctx.workspaceId), eq(settings.key, keyFor(itemId)))).limit(1);
  return Array.isArray(row?.value) ? (row.value as ResponseSection[]) : [];
}

async function save(ctx: Ctx, itemId: string, sections: ResponseSection[]) {
  if (sections.reduce((n, s) => n + s.body.length, 0) > MAX_TOTAL) throw new Error("The whole response is too long to store. Shorten a section first.");
  const now = new Date().toISOString();
  await ctx.db
    .insert(settings)
    .values({ workspaceId: ctx.workspaceId, key: keyFor(itemId), value: sections, updatedAt: now })
    .onConflictDoUpdate({ target: [settings.workspaceId, settings.key], set: { value: sections, updatedAt: now } });
}

export async function addSections(ctx: Ctx, itemId: string, titles: string[], source: ResponseSection["source"], wordLimit: number | null = null): Promise<number> {
  assertCan(ctx.actor, "record.write");
  const sections = await getResponse(ctx, itemId);
  const have = new Set(sections.map((s) => s.title.toLowerCase()));
  const now = new Date().toISOString();
  const fresh: ResponseSection[] = [];
  for (const t of titles) {
    const title = t.trim().slice(0, 500);
    if (!title || have.has(title.toLowerCase())) continue;
    have.add(title.toLowerCase());
    fresh.push({ id: randomUUID(), title, source, wordLimit, body: "", state: "todo", updatedAt: now });
  }
  if (sections.length + fresh.length > MAX_SECTIONS) throw new Error(`A response can have up to ${MAX_SECTIONS} sections.`);
  if (!fresh.length) return 0;
  await save(ctx, itemId, [...sections, ...fresh]);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "response_sections_added", reason: `${fresh.length} added` });
  return fresh.length;
}

export async function updateSection(ctx: Ctx, itemId: string, id: string, patch: { body?: string; state?: string; wordLimit?: number | null; append?: string }): Promise<ResponseSection> {
  assertCan(ctx.actor, "record.write");
  const sections = await getResponse(ctx, itemId);
  const s = sections.find((x) => x.id === id);
  if (!s) throw new Error("Section not found.");
  let body = patch.body !== undefined ? patch.body.replace(/\r\n/g, "\n") : s.body;
  if (patch.append) body = [body.trimEnd(), patch.append.trim()].filter(Boolean).join("\n\n");
  if (body.length > MAX_BODY) throw new Error(`A section can hold up to ${MAX_BODY.toLocaleString("en-GB")} characters. Nothing was changed.`);
  s.body = body;
  if (patch.wordLimit !== undefined) s.wordLimit = patch.wordLimit && patch.wordLimit > 0 ? Math.round(patch.wordLimit) : null;
  const state = SECTION_STATES.find((x) => x.id === patch.state)?.id ?? s.state;
  if (state === "done" && !body.trim()) throw new Error("Write the section before marking it as final.");
  // Text in a section that was never started makes it a draft.
  s.state = state === "todo" && body.trim() ? "draft" : state;
  s.updatedAt = new Date().toISOString();
  await save(ctx, itemId, sections);
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "response_section_updated", newStatus: s.state, reason: s.title });
  return s;
}

export async function deleteSection(ctx: Ctx, itemId: string, id: string): Promise<void> {
  assertCan(ctx.actor, "record.write");
  const sections = await getResponse(ctx, itemId);
  const s = sections.find((x) => x.id === id);
  if (!s) throw new Error("Section not found.");
  await save(ctx, itemId, sections.filter((x) => x.id !== id));
  await logHistory(ctx, { entityType: "opportunity", entityId: itemId, event: "response_section_deleted", reason: s.title });
}

/** The response as a Markdown file, which Word and Google Docs can open. */
export function toMarkdown(title: string, buyer: string | null, sections: ResponseSection[]): string {
  const open = sections.filter((s) => s.state !== "done").length;
  return [
    `# ${title}`,
    buyer,
    open ? `> Draft: ${open} of ${sections.length} sections are not final.` : null,
    ...sections.flatMap((s, i) => [`## ${i + 1}. ${s.title}`, s.body.trim() || "_Not written yet._"]),
  ]
    .filter(Boolean)
    .join("\n\n")
    .concat("\n");
}
