/**
 * Manual tender intake: creates an opp_item from user-supplied data,
 * with every field marked evidence kind "user_input".
 * Used by the SF Technical manual intake form at /opportunities/tenders/manual.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { assertCan } from "@/core/permissions";
import { itemKey } from "@/core/opportunities/dedup";
import { known, unknown } from "@/core/opportunities/fields";
import { parseDeadline } from "@/core/opportunities/dates";
import { parseMoney } from "@/core/opportunities/money";
import { actorLabel } from "@/core/types";
import type { Evidence, Fields, Link } from "@/core/opportunities/types";
import { oppItems } from "@/db/schema";
import type { Ctx } from "../context";
import { logHistory } from "../history";

export interface ManualTenderInput {
  title: string;
  buyer: string;
  reference: string;
  sourceUrl: string;
  geography: string;
  summary: string;
  categories: string;
  opportunityType: string;
  deadline: string;
  budget: string;
  eligibility: string;
  requiredDocuments: string;
  submissionMethod: string;
}

function userEvidence(ctx: Ctx, field: string, quote: string | null): Evidence {
  return {
    kind: "user_input",
    provider: "manual-intake",
    sourceUrl: null,
    retrievedAt: new Date().toISOString(),
    publishedAt: null,
    quote,
    label: `Entered by ${actorLabel(ctx.actor)} on ${new Date().toISOString().slice(0, 10)}`,
  };
}

export async function createManualTender(ctx: Ctx, input: ManualTenderInput): Promise<string> {
  assertCan(ctx.actor, "record.write");

  const now = new Date().toISOString();
  const ev = (field: string, quote: string | null) => userEvidence(ctx, field, quote);

  const deadlineParsed = parseDeadline(input.deadline.trim() || null);
  const budgetParsed = parseMoney(input.budget.trim() || null);
  const cats = input.categories
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  const docs = input.requiredDocuments
    .split("\n")
    .map((d) => d.trim())
    .filter(Boolean);
  const elig = input.eligibility
    .split("\n")
    .map((e) => e.trim())
    .filter(Boolean);

  const fields: Fields = {
    buyer: input.buyer.trim()
      ? known(input.buyer.trim(), ev("buyer", input.buyer.trim()))
      : unknown("Not stated"),
    reference: input.reference.trim()
      ? known(input.reference.trim(), ev("reference", input.reference.trim()))
      : unknown("Not stated"),
    noticeStatus: known("Open", ev("noticeStatus", "Open (user assumption)")),
    opportunityType: input.opportunityType.trim()
      ? known(input.opportunityType.trim(), ev("opportunityType", input.opportunityType.trim()))
      : unknown("Not stated"),
    category: cats.length
      ? known(cats, ev("category", cats.join(", ")))
      : unknown("Not stated"),
    geography: input.geography.trim()
      ? known([input.geography.trim()], ev("geography", input.geography.trim()))
      : unknown("Not stated"),
    summary: input.summary.trim()
      ? known(input.summary.trim(), ev("summary", input.summary.trim()))
      : unknown("Not stated"),
    deadline: deadlineParsed
      ? known(deadlineParsed, ev("deadline", input.deadline.trim()), input.deadline.trim())
      : unknown("Not published — check the original notice"),
    budget: budgetParsed
      ? known(budgetParsed, ev("budget", input.budget.trim()), input.budget.trim())
      : unknown("Not published"),
    eligibility: elig.length
      ? known(elig, ev("eligibility", elig.join("; ")))
      : unknown("Not stated"),
    requiredDocuments: docs.length
      ? known(docs, ev("requiredDocuments", docs.join("; ")))
      : unknown("Not listed"),
    submissionMethod: input.submissionMethod.trim()
      ? known(input.submissionMethod.trim(), ev("submissionMethod", input.submissionMethod.trim()))
      : unknown("Not stated"),
  };

  const rawUrl = input.sourceUrl.trim();
  if (rawUrl && !/^https?:\/\//i.test(rawUrl)) {
    throw new Error("Source URL must start with http:// or https://");
  }
  const links: Link[] = rawUrl
    ? [{ label: "Original notice", url: rawUrl, kind: "notice" }]
    : [];

  const title = input.title.trim() || "Untitled tender";
  const dedupKey = itemKey("tenders", {
    id: `manual-${ctx.workspaceId}-${input.reference.trim() || randomUUID()}`,
  });

  // Upsert: if the same workspace has an item with this key, update it instead of inserting.
  const existing = await ctx.db
    .select({ id: oppItems.id, savedAt: oppItems.savedAt, status: oppItems.status })
    .from(oppItems)
    .where(and(eq(oppItems.workspaceId, ctx.workspaceId), eq(oppItems.dedupKey, dedupKey)))
    .limit(1);

  if (existing[0]) {
    await ctx.db
      .update(oppItems)
      .set({
        title,
        subtitle: input.buyer.trim() || null,
        sourceUrl: rawUrl || null,
        fields,
        links,
        savedAt: existing[0].savedAt ?? now,
        status: existing[0].status ?? "reviewing",
        updatedAt: now,
      })
      .where(and(eq(oppItems.workspaceId, ctx.workspaceId), eq(oppItems.id, existing[0].id)));
    await logHistory(ctx, { entityType: "opportunity", entityId: existing[0].id, event: "manual_updated", reason: title });
    return existing[0].id;
  }

  const id = randomUUID();
  await ctx.db.insert(oppItems).values({
    id,
    workspaceId: ctx.workspaceId,
    module: "tenders",
    mode: "live", // real user-entered tender (labelled "Manual entry" via provider === "manual-intake")
    dedupKey,
    provider: "manual-intake",
    title,
    subtitle: input.buyer.trim() || null,
    sourceUrl: rawUrl || null,
    retrievedAt: now,
    publishedAt: null,
    fields,
    links,
    savedAt: now,
    status: "reviewing",
  });
  await logHistory(ctx, { entityType: "opportunity", entityId: id, event: "manual_created", reason: title });
  return id;
}
