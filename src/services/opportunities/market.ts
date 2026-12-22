/** Questions the app can answer from published contract awards (read by services/opportunities/sync.ts). */
import { and, asc, desc, eq, gte, like, lte, or, sql, type SQL } from "drizzle-orm";
import { byOrg, figures, type MarketFigures, type OrgSummary } from "@/core/opportunities/market";
import { fmtDate } from "@/core/opportunities/dates";
import { valueOf } from "@/core/opportunities/fields";
import { matchedPhrases, searchStems } from "@/core/opportunities/text";
import type { NormalizedItem } from "@/core/opportunities/types";
import type { Db } from "@/db/client";
import { contractAwards, liveTenders, sourceSync, type ContractAwardRow } from "@/db/schema";
import { ID as FTS_ID } from "@/sources/opportunities/find-a-tender";
import { orgKey } from "@/sources/opportunities/ocds-awards";
import type { MarketSource } from "@/sources/opportunities/types";
import { PLANNED_ID } from "./sync";

/** Most awards one question reads. */
export const MAX_AWARDS = 3000;

export interface AwardFilter {
  phrases?: string[];
  region?: string;
  frameworksOnly?: boolean;
  buyerKey?: string;
  supplierKey?: string;
  /** Contracts that end between these days (YYYY-MM-DD). */
  endsFrom?: string;
  endsTo?: string;
  limit?: number;
}

export async function findAwards(db: Db, f: AwardFilter): Promise<ContractAwardRow[]> {
  const wanted = (f.phrases ?? []).slice(0, 20);
  const words = wanted.map((p) => and(...searchStems(p).slice(0, 4).map((w) => sql`instr(${contractAwards.search}, ${w}) > 0`)));
  const where: (SQL | undefined)[] = [
    words.length ? or(...words) : undefined,
    f.region ? or(like(sql`lower(${contractAwards.regions})`, `%${f.region.toLowerCase()}%`), like(sql`lower(${contractAwards.supplierRegion})`, `%${f.region.toLowerCase()}%`)) : undefined,
    f.frameworksOnly ? eq(contractAwards.framework, true) : undefined,
    f.buyerKey ? eq(contractAwards.buyerKey, f.buyerKey) : undefined,
    f.supplierKey ? eq(contractAwards.supplierKey, f.supplierKey) : undefined,
    f.endsFrom ? gte(contractAwards.endsOn, f.endsFrom) : undefined,
    f.endsTo ? lte(contractAwards.endsOn, f.endsTo) : undefined,
  ];
  const rows = await db
    .select()
    .from(contractAwards)
    .where(and(...where))
    .orderBy(f.endsFrom ? asc(contractAwards.endsOn) : desc(contractAwards.publishedAt))
    .limit(Math.min(f.limit ?? MAX_AWARDS, MAX_AWARDS));
  // The database looked for word parts anywhere; keep only whole-word matches.
  return wanted.length ? rows.filter((r) => matchedPhrases(r.search, wanted).length) : rows;
}

/** The period the award history covers, or null when nothing has been read yet. */
export async function awardCoverage(db: Db): Promise<{ from: string; to: string } | null> {
  const [s] = await db.select().from(sourceSync).where(eq(sourceSync.provider, FTS_ID)).limit(1);
  return s && s.releases > 0 ? { from: s.coveredFrom, to: s.coveredTo } : null;
}

export const coverageText = (c: { from: string; to: string } | null) =>
  c
    ? `Based on contract awards published on Find a Tender from ${fmtDate(c.from.slice(0, 10))} to ${fmtDate(c.to.slice(0, 10))}. Earlier awards, private contracts and awards nobody published are not included.`
    : "No contract awards have been read yet. Start the first sync from the Sources page.";

export function marketSource(db: Db): MarketSource {
  return {
    awards: (q) => findAwards(db, q),
    covered: () => awardCoverage(db),
    frameworkNotices: async () => {
      const rows = await db
        .select({ item: liveTenders.item, provider: liveTenders.provider })
        .from(liveTenders)
        .where(and(sql`json_extract(${liveTenders.item}, '$.fields.framework.state') = 'known'`, sql`${liveTenders.expiresAt} > ${new Date().toISOString()}`))
        .orderBy(desc(liveTenders.publishedAt))
        .limit(400);
      return rows.map((r) => ({ item: r.item as unknown as NormalizedItem, planned: r.provider === PLANNED_ID }));
    },
  };
}

export interface MarketView {
  covered: { from: string; to: string } | null;
  figures: MarketFigures;
  buyers: OrgSummary[];
  suppliers: OrgSummary[];
  recent: ContractAwardRow[];
  ending: ContractAwardRow[];
  planned: NormalizedItem[];
  /** The newest MAX_AWARDS matched; older ones are not in the totals. */
  capped: boolean;
}

const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export async function getMarket(db: Db, q: { phrases: string[]; region?: string }, now = new Date()): Promise<MarketView> {
  const [covered, rows, ending, plans] = await Promise.all([
    awardCoverage(db),
    findAwards(db, { ...q }),
    findAwards(db, { ...q, endsFrom: isoDay(now.getTime() + 30 * DAY), endsTo: isoDay(now.getTime() + 540 * DAY), limit: 600 }),
    db.select({ item: liveTenders.item }).from(liveTenders).where(and(eq(liveTenders.provider, PLANNED_ID), sql`${liveTenders.expiresAt} > ${now.toISOString()}`)).orderBy(desc(liveTenders.publishedAt)).limit(400),
  ]);
  const region = q.region?.toLowerCase();
  const planned = plans
    .map((p) => p.item as unknown as NormalizedItem)
    .filter((it) => {
      const text = [it.title, valueOf(it.fields.summary), valueOf(it.fields.scope), valueOf(it.fields.category)].flat().filter(Boolean).join(" \n ");
      const where = ((valueOf(it.fields.geography) as string[] | null) ?? []).join(" ").toLowerCase();
      return (!q.phrases.length || matchedPhrases(text, q.phrases).length > 0) && (!region || where.includes(region));
    });
  return { covered, figures: figures(rows), buyers: byOrg(rows, "buyer"), suppliers: byOrg(rows, "supplier"), recent: rows.slice(0, 200), ending, planned, capped: rows.length >= MAX_AWARDS };
}

/** Everything published about one buyer or supplier. */
export async function getOrg(db: Db, side: "buyer" | "supplier", key: string): Promise<OrgSummary | null> {
  const rows = await findAwards(db, side === "buyer" ? { buyerKey: key } : { supplierKey: key });
  return rows.length ? byOrg(rows, side)[0] : null;
}

export interface BuyerHistory {
  key: string;
  name: string;
  awards: number;
  figures: MarketFigures;
  /** The buyer's awards for similar work, newest first. */
  similar: ContractAwardRow[];
  /** Firms this buyer appointed most, for similar work when there is any. */
  suppliers: OrgSummary[];
}

/** What is published about how this tender's buyer has bought before. Null when nothing was found. */
export async function buyerHistory(db: Db, item: NormalizedItem): Promise<BuyerHistory | null> {
  const name = valueOf(item.fields.buyer) as string | null;
  if (!name || item.mode !== "live") return null;
  const rows = await findAwards(db, { buyerKey: orgKey(name), limit: 1000 });
  if (!rows.length) return null;
  const cats = ((valueOf(item.fields.category) as string[] | null) ?? []).map((c) => c.toLowerCase());
  const similar = rows.filter((r) => r.cpv.some((c) => cats.includes(c.toLowerCase())));
  return { key: rows[0].buyerKey, name: rows[0].buyer, awards: byOrg(rows, "buyer")[0].awards, figures: figures(rows), similar, suppliers: byOrg(similar.length ? similar : rows, "supplier") };
}
