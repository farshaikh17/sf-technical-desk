/**
 * Published contract awards from OCDS releases: who won what, from which buyer, for how much and until
 * when. Only what the notice states; contact people and email addresses are deliberately not read.
 */
import { z } from "zod";
import { normalizeText } from "@/core/dedup";
import { regionOfPostcode } from "@/core/opportunities/uk-regions";
import type { ContractAwardRow } from "@/db/schema";
import { moneyOf, NUTS1, uniq, Value } from "./find-a-tender";

const Named = z.object({ id: z.string().nullish(), name: z.string().nullish() }).partial();
const Period = z.object({ startDate: z.string().nullish(), endDate: z.string().nullish() }).partial();
const Class = z.object({ id: z.string().nullish(), description: z.string().nullish() }).partial();
const Items = z
  .array(
    z
      .object({
        additionalClassifications: z.array(Class).nullish(),
        deliveryAddresses: z.array(z.object({ region: z.string().nullish(), postalCode: z.string().nullish() }).partial()).nullish(),
      })
      .partial(),
  )
  .nullish();

const AwardRelease = z.object({
  ocid: z.string(),
  id: z.string(),
  date: z.string(),
  buyer: Named.nullish(),
  parties: z
    .array(
      Named.extend({
        roles: z.array(z.string()).nullish(),
        identifier: z.object({ scheme: z.string().nullish(), id: z.string().nullish() }).partial().nullish(),
        address: z.object({ locality: z.string().nullish(), region: z.string().nullish(), postalCode: z.string().nullish(), countryName: z.string().nullish() }).partial().nullish(),
        details: z.object({ scale: z.string().nullish(), url: z.string().nullish() }).partial().nullish(),
      }).partial(),
    )
    .nullish(),
  tender: z
    .object({
      title: z.string().nullish(),
      description: z.string().nullish(),
      mainProcurementCategory: z.string().nullish(),
      classification: Class.nullish(),
      techniques: z.object({ hasFrameworkAgreement: z.boolean().nullish() }).partial().nullish(),
      items: Items,
    })
    .partial()
    .nullish(),
  awards: z
    .array(
      z
        .object({
          id: z.union([z.string(), z.number()]),
          title: z.string().nullish(),
          description: z.string().nullish(),
          status: z.string().nullish(),
          mainProcurementCategory: z.string().nullish(),
          value: Value.nullish(),
          suppliers: z.array(Named).nullish(),
          items: Items,
          contractPeriod: Period.nullish(),
          relatedLots: z.array(z.string()).nullish(),
        })
        .partial({ title: true }),
    )
    .nullish(),
  contracts: z
    .array(z.object({ awardID: z.union([z.string(), z.number()]).nullish(), title: z.string().nullish(), value: Value.nullish(), period: Period.nullish() }).partial())
    .nullish(),
  bids: z
    .object({ statistics: z.array(z.object({ measure: z.string().nullish(), value: z.number().nullish(), relatedLot: z.string().nullish() }).partial()).nullish() })
    .partial()
    .nullish(),
});

/** One spelling per organisation, so "ACME Ltd" and "Acme Limited" are the same firm. */
export const orgKey = (name: string): string => normalizeText(name) || name.trim().toLowerCase();

export interface AwardsRead {
  rows: ContractAwardRow[];
  /** Awards withdrawn by this release. */
  cancelled: { ocid: string; awardId: string; at: string }[];
}

const day = (s: string | null | undefined) => (s && /^\d{4}-\d\d-\d\d/.test(s) ? s.slice(0, 10) : null);
const regionName = (code: string | null | undefined) => (code ? (NUTS1[code.slice(0, 3).toUpperCase()] ?? null) : null);

export function awardsOf(raw: unknown, provider: string, noticeUrl: (id: string) => string): AwardsRead {
  const out: AwardsRead = { rows: [], cancelled: [] };
  const parsed = AwardRelease.safeParse(raw);
  if (!parsed.success) return out;
  const r = parsed.data;
  const at = new Date(r.date).toISOString();
  const buyer = r.buyer?.name ?? r.parties?.find((p) => p.roles?.includes("buyer"))?.name;
  if (!buyer) return out;
  for (const a of r.awards ?? []) {
    const awardId = String(a.id);
    if (/cancel|unsuccessful/i.test(a.status ?? "")) {
      out.cancelled.push({ ocid: r.ocid, awardId, at });
      continue;
    }
    const suppliers = (a.suppliers ?? []).filter((s) => s.name?.trim());
    const contract = r.contracts?.find((c) => String(c.awardID) === awardId);
    const money = moneyOf(contract?.value) ?? moneyOf(a.value);
    // Pennies and pounds stand in for "not disclosed".
    const value = money && (money.money.min ?? 0) >= 100 ? money.money.min : null;
    const items = [...(a.items ?? []), ...(r.tender?.items ?? [])];
    const cpv = uniq([r.tender?.classification?.description, ...items.flatMap((i) => (i.additionalClassifications ?? []).map((c) => c.description))]).slice(0, 12);
    const regions = uniq(items.flatMap((i) => (i.deliveryAddresses ?? []).map((d) => regionName(d.region) ?? regionOfPostcode(d.postalCode))));
    const lots = new Set(a.relatedLots ?? []);
    const bids = r.bids?.statistics?.find((s) => s.measure === "bids" && (!s.relatedLot || lots.has(s.relatedLot)))?.value ?? null;
    const own = uniq([a.title ?? contract?.title]).join("");
    const main = r.tender?.title?.trim() ?? "";
    const title = (main && own && !main.toLowerCase().includes(own.toLowerCase()) ? (own.toLowerCase().includes(main.toLowerCase()) ? own : `${main}: ${own}`) : main || own || "(untitled contract)").slice(0, 300);
    const description = (r.tender?.description ?? a.description ?? "").trim().slice(0, 600) || null;
    const period = contract?.period ?? a.contractPeriod;
    for (const s of suppliers) {
      const party = r.parties?.find((p) => (s.id ? p.id === s.id : p.name === s.name));
      const number = /^GB-COH-(\w+)$/.exec(s.id ?? "")?.[1] ?? (party?.identifier?.scheme === "GB-COH" ? (party.identifier.id ?? null) : null);
      // Buyers sometimes add the lot numbers to the name: "Example Ltd (1, 2, 3)".
      const name = s.name!.trim().replace(/\s*\(\d{1,2}(\s*,\s*\d{1,2})*\)$/, "");
      const url = party?.details?.url?.trim();
      const supplierKey = number ? `coh:${number.toUpperCase()}` : `name:${orgKey(name)}`;
      out.rows.push({
        key: `${provider}|${r.ocid}|${awardId}|${supplierKey}`,
        provider,
        ocid: r.ocid,
        awardId,
        noticeUrl: noticeUrl(r.id),
        title,
        description,
        buyer: buyer.trim(),
        buyerKey: orgKey(buyer),
        supplier: name,
        supplierKey,
        companyNumber: number,
        supplierPlace: party?.address?.locality?.trim() || null,
        supplierRegion: regionName(party?.address?.region) ?? regionOfPostcode(party?.address?.postalCode),
        supplierUrl: url && /^(https?:\/\/)?[\w-]+(\.[\w-]+)+/i.test(url) ? (/^https?:/i.test(url) ? url : `https://${url}`) : null,
        supplierScale: party?.details?.scale === "sme" || party?.details?.scale === "large" ? party.details.scale : null,
        supplierCount: suppliers.length,
        value,
        currency: value !== null ? (money!.money.currency ?? null) : null,
        category: a.mainProcurementCategory ?? r.tender?.mainProcurementCategory ?? null,
        cpv,
        regions,
        bids,
        framework: !!r.tender?.techniques?.hasFrameworkAgreement,
        startsOn: day(period?.startDate),
        endsOn: day(period?.endDate),
        publishedAt: at,
        search: [title, description ?? "", cpv.join(" ")].join(" \n ").toLowerCase(),
      });
    }
  }
  return out;
}
