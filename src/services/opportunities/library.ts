/** The company library: certificates, insurance, policies, case studies and standard answers used in bids. */
import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { RECORD_KINDS, validity } from "@/core/opportunities/library";
import { list, optDate, optNum, optText } from "@/core/opportunities/query";
import { assertCan } from "@/core/permissions";
import { companyRecords, type CompanyRecordRow } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";

const schema = z.object({
  kind: z.enum(RECORD_KINDS.map((k) => k.id) as [string, ...string[]]),
  title: z.string().trim().min(1, "Give it a name").max(200),
  reference: optText(200),
  issuer: optText(200),
  expiresOn: optDate(),
  amount: optNum(),
  currency: optText(3),
  body: optText(20_000),
  keywords: list(20),
});

const mine = (ctx: Ctx, id: string) => and(eq(companyRecords.workspaceId, ctx.workspaceId), eq(companyRecords.id, id));

export async function listRecords(ctx: Ctx): Promise<CompanyRecordRow[]> {
  return ctx.db.select().from(companyRecords).where(eq(companyRecords.workspaceId, ctx.workspaceId)).orderBy(asc(companyRecords.kind), asc(companyRecords.title));
}

export async function getRecord(ctx: Ctx, id: string): Promise<CompanyRecordRow> {
  const [row] = await ctx.db.select().from(companyRecords).where(mine(ctx, id)).limit(1);
  if (!row) throw new Error("That record isn't in your library any more.");
  return row;
}

/** Add a record, or replace one when `id` is given. */
export async function saveRecord(ctx: Ctx, raw: Record<string, unknown>, id?: string): Promise<CompanyRecordRow> {
  assertCan(ctx.actor, "record.write");
  const p = schema.parse(raw);
  if (p.expiresOn && Number.isNaN(Date.parse(p.expiresOn))) throw new Error("That expiry date doesn't exist.");
  const values = {
    kind: p.kind as CompanyRecordRow["kind"],
    title: p.title,
    reference: p.reference ?? null,
    issuer: p.issuer ?? null,
    expiresOn: p.expiresOn ?? null,
    amount: p.amount ?? null,
    currency: p.amount === undefined ? null : (p.currency?.toUpperCase() ?? "GBP"),
    body: p.body ?? "",
    keywords: p.keywords,
  };
  if (id) await getRecord(ctx, id);
  const [row] = id
    ? await ctx.db.update(companyRecords).set({ ...values, updatedAt: new Date().toISOString() }).where(mine(ctx, id)).returning()
    : await ctx.db.insert(companyRecords).values({ id: randomUUID(), workspaceId: ctx.workspaceId, ...values }).returning();
  await logHistory(ctx, { entityType: "company_record", entityId: row.id, event: id ? "updated" : "created", reason: row.title });
  return row;
}

export async function deleteRecord(ctx: Ctx, id: string): Promise<void> {
  assertCan(ctx.actor, "record.write");
  const r = await getRecord(ctx, id);
  await ctx.db.delete(companyRecords).where(mine(ctx, id));
  await logHistory(ctx, { entityType: "company_record", entityId: id, event: "deleted", reason: r.title });
}

/** Records that have expired or will within 60 days, soonest first. */
export function needsRenewal(records: CompanyRecordRow[], today: string): CompanyRecordRow[] {
  return records.filter((r) => ["expired", "expiring"].includes(validity(r.expiresOn, today))).sort((a, b) => a.expiresOn!.localeCompare(b.expiresOn!));
}
