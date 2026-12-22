/** Region names used across the live sources, and which region most of a postcode area lies in. */
const AREAS: Record<string, string> = {
  "North East England": "DH DL NE SR TS",
  "North West England": "BB BL CA CH CW FY L LA M OL PR SK WA WN",
  "Yorkshire and the Humber": "BD DN HD HG HU HX LS S WF YO",
  "East Midlands": "DE LE LN NG NN",
  "West Midlands": "B CV DY HR ST SY TF WR WS WV",
  "East of England": "AL CB CM CO IP LU NR PE SG SS WD",
  London: "BR CR DA E EC EN HA IG KT N NW RM SE SM SW TW UB W WC",
  "South East England": "BN CT GU HP ME MK OX PO RG RH SL SO TN",
  "South West England": "BA BH BS DT EX GL PL SN SP TA TQ TR",
  Wales: "CF LD LL NP SA",
  Scotland: "AB DD DG EH FK G HS IV KA KW KY ML PA PH TD ZE",
  "Northern Ireland": "BT",
};
const BY_AREA = new Map(Object.entries(AREAS).flatMap(([region, list]) => list.split(" ").map((a) => [a, region] as const)));

/** The region most of this postcode's area lies in (some areas cross a boundary), or null. */
export function regionOfPostcode(postcode: string | null | undefined): string | null {
  const area = /^\s*([A-Z]{1,2})\d/i.exec(postcode ?? "")?.[1]?.toUpperCase();
  return area ? (BY_AREA.get(area) ?? null) : null;
}

/** "WD1 3EZ (East of England)", or the postcode alone when its area isn't recognised. */
export function postcodeRegion(postcode: string | null | undefined): string | null {
  const p = postcode?.trim();
  if (!p) return null;
  const r = regionOfPostcode(p);
  return r ? `${p} (${r})` : p;
}

/** Full UK postcode in its usual form, or null when it isn't one. */
export function cleanPostcode(s: string | null | undefined): string | null {
  const m = /^([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})$/i.exec((s ?? "").trim());
  return m ? `${m[1]} ${m[2]}`.toUpperCase() : null;
}
