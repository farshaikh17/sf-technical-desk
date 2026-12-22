/**
 * Site check: what public registers say about one postcode. Three keyless, open-licence services:
 *
 *   postcodes.io             where the postcode is (ONS and OS open data)
 *   environment.data.gov.uk  flood warnings in force nearby (Environment Agency, England)
 *   planning.data.gov.uk     planning and environmental designations at that point (England)
 *
 * It looks at the centre of the postcode, not at a site boundary, and some councils haven't published
 * their designations yet: a designation that is missing here can still exist.
 */
import { z } from "zod";
import { cleanPostcode } from "@/core/opportunities/uk-regions";
import { ProviderError, type ProviderIO } from "./types";

export const SITE_HOSTS = ["api.postcodes.io", "environment.data.gov.uk", "www.planning.data.gov.uk"] as const;
const [POSTCODES, EA, PLANNING] = SITE_HOSTS;

/** What each designation usually means for works. */
export const DESIGNATIONS: { id: string; label: string; why: string }[] = [
  { id: "flood-risk-zone", label: "Flood risk zone", why: "Expect a flood risk assessment and limits on temporary works, storage and discharge." },
  { id: "conservation-area", label: "Conservation area", why: "Demolition, materials and tree work need extra consent." },
  { id: "article-4-direction-area", label: "Article 4 direction", why: "Some work that normally needs no planning permission does here." },
  { id: "listed-building-outline", label: "Listed building", why: "Works affecting it need listed building consent." },
  { id: "scheduled-monument", label: "Scheduled monument", why: "Ground works need scheduled monument consent." },
  { id: "world-heritage-site", label: "World Heritage Site", why: "Expect heritage impact assessment." },
  { id: "park-and-garden", label: "Registered park or garden", why: "Heritage bodies are consulted on changes." },
  { id: "tree-preservation-zone", label: "Tree preservation order", why: "Trees can't be cut or worked on without consent." },
  { id: "ancient-woodland", label: "Ancient woodland", why: "Buffer zones apply and loss is rarely allowed." },
  { id: "site-of-special-scientific-interest", label: "Site of Special Scientific Interest", why: "Natural England must be consulted before works." },
  { id: "special-area-of-conservation", label: "Special Area of Conservation", why: "A habitats assessment is likely." },
  { id: "area-of-outstanding-natural-beauty", label: "National Landscape (AONB)", why: "Stricter limits on scale and appearance." },
  { id: "national-park", label: "National park", why: "The park authority decides planning." },
  { id: "green-belt", label: "Green belt", why: "New building is tightly restricted." },
  { id: "brownfield-land", label: "Brownfield register", why: "Previously developed: check for contamination and buried services." },
];

const Postcode = z.object({
  result: z.object({ postcode: z.string(), latitude: z.number().nullable(), longitude: z.number().nullable(), country: z.string().nullish(), region: z.string().nullish(), admin_district: z.string().nullish(), admin_ward: z.string().nullish(), codes: z.object({ admin_district: z.string().nullish() }).nullish() }),
});
const Floods = z.object({ items: z.array(z.object({ description: z.string().nullish(), severity: z.string().nullish(), severityLevel: z.number().nullish(), timeRaised: z.string().nullish() })) });
const Entities = z.object({
  entities: z.array(z.object({ entity: z.number(), name: z.string().nullish(), dataset: z.string(), reference: z.string().nullish(), "flood-risk-level": z.string().nullish(), "flood-risk-type": z.string().nullish() })),
  count_is_capped: z.boolean().optional(),
});

export interface SiteCheck {
  postcode: string;
  lat: number;
  lng: number;
  country: string;
  region: string | null;
  district: string | null;
  districtCode: string | null;
  ward: string | null;
  checkedAt: string;
  /** null: that service didn't answer, or doesn't cover this country (see `gaps`). */
  floods: { area: string; severity: string; raised: string | null }[] | null;
  designations: { id: string; label: string; why: string; names: string[]; url: string }[] | null;
  gaps: string[];
}

export async function checkSite(raw: string, io: Pick<ProviderIO, "getJson" | "now">): Promise<SiteCheck> {
  const pc = cleanPostcode(raw);
  if (!pc) throw new ProviderError("Enter a full UK postcode, e.g. LS1 1UR.");
  let found: unknown;
  try {
    found = await io.getJson(`https://${POSTCODES}/postcodes/${encodeURIComponent(pc)}`);
  } catch (e) {
    if ((e as { status?: number }).status === 404) throw new ProviderError("That postcode doesn't exist, or is no longer in use.");
    throw e;
  }
  const p = Postcode.safeParse(found);
  if (!p.success) throw new ProviderError("The postcode service sent data in an unexpected format.");
  const r = p.data.result;
  if (r.latitude === null || r.longitude === null) throw new ProviderError("That postcode has no published location.");
  const [lat, lng] = [r.latitude, r.longitude];
  const england = r.country === "England";
  const gaps: string[] = [];
  const attempt = async <T>(what: string, fn: () => Promise<T>): Promise<T | null> => {
    if (!england) return null;
    try {
      return await fn();
    } catch {
      gaps.push(`${what} couldn't be read just now. Try again later.`);
      return null;
    }
  };
  if (!england) gaps.push(`Flood warnings and planning designations are only checked for England. For ${r.country ?? "this country"}, use its own national services.`);

  const [floods, designations] = await Promise.all([
    attempt("Flood warnings", async () => {
      const f = Floods.parse(await io.getJson(`https://${EA}/flood-monitoring/id/floods?lat=${lat}&long=${lng}&dist=5`));
      return f.items.filter((x) => (x.severityLevel ?? 0) < 4).map((x) => ({ area: x.description ?? "Area not named", severity: x.severity ?? "Severity not stated", raised: x.timeRaised ?? null }));
    }),
    attempt("Planning designations", async () => {
      const q = new URLSearchParams({ longitude: String(lng), latitude: String(lat), limit: "100" });
      for (const f of ["name", "dataset", "reference", "flood-risk-level", "flood-risk-type"]) q.append("field", f);
      for (const d of DESIGNATIONS) q.append("dataset", d.id);
      const x = Entities.parse(await io.getJson(`https://${PLANNING}/entity.json?${q}`));
      return DESIGNATIONS.flatMap((d) => {
        const own = x.entities.filter((e) => e.dataset === d.id);
        if (!own.length) return [];
        const names = own.map((e) => (e["flood-risk-level"] ? `Zone ${e["flood-risk-level"]}${e["flood-risk-type"] ? ` (${e["flood-risk-type"]})` : ""}` : e.name || e.reference || "Not named"));
        return [{ ...d, names: [...new Set(names)], url: `https://${PLANNING}/entity/${own[0].entity}` }];
      });
    }),
  ]);
  return { postcode: r.postcode, lat, lng, country: r.country ?? "Unknown", region: r.region ?? null, district: r.admin_district ?? null, districtCode: r.codes?.admin_district ?? null, ward: r.admin_ward ?? null, checkedAt: io.now.toISOString(), floods, designations, gaps };
}
