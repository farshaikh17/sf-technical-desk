/**
 * Live areas: every UK local authority district with published official statistics.
 *
 *   population and change over five years   ONS mid-year estimates (Nomis NM_2002_1)
 *   residents aged 65+                     the same estimates
 *   median full-time pay of residents      ONS Annual Survey of Hours and Earnings (Nomis NM_30_1)
 *   enterprises, all and by industry       ONS UK Business Counts (Nomis NM_142_1), rounded to 5
 *   names, centre points and regions       ONS Open Geography Portal
 *
 * All keyless and under the Open Government Licence. Counts are for whole districts, not a site.
 */
import { z } from "zod";
import { itemKey } from "@/core/opportunities/dedup";
import { known, unknown } from "@/core/opportunities/fields";
import type { ExpansionQuery } from "@/core/opportunities/modules/expansion";
import type { Evidence, Field, NormalizedItem } from "@/core/opportunities/types";
import { ProviderError, type Provider, type ProviderIO } from "./types";

const ID = "uk-areas";
const NOMIS = "www.nomisweb.co.uk";
const GEO = "services1.arcgis.com";
const NOMIS_API = `https://${NOMIS}/api/v01/dataset`;
const GEO_API = `https://${GEO}/ESMARspQHYMw9BZ9/arcgis/rest/services`;
const DAY = 86_400_000;

/** Districts as of April 2023, the geography all three datasets share. */
const DISTRICTS = "TYPE424";
const URLS = {
  population: `${NOMIS_API}/NM_2002_1.jsonstat.json?geography=${DISTRICTS}&date=latest,latestMINUS5&gender=0&c_age=200,209&measures=20100`,
  pay: `${NOMIS_API}/NM_30_1.jsonstat.json?geography=${DISTRICTS}&date=latest&sex=8&item=2&pay=7&measures=20100`,
  firms: `${NOMIS_API}/NM_142_1.jsonstat.json?geography=${DISTRICTS}&date=latest&industry=37748736,146800681,146800682,146800683,146800711&employment_sizeband=0&legal_status=0&measures=20100`,
  centres: `${GEO_API}/Local_Authority_Districts_May_2024_Boundaries_UK_BUC/FeatureServer/0/query?where=1%3D1&outFields=LAD24CD,LAD24NM,LAT,LONG&returnGeometry=false&f=json`,
  regions: `${GEO_API}/LAD24_RGN24_EN_LU/FeatureServer/0/query?where=1%3D1&outFields=LAD24CD,RGN24NM&returnGeometry=false&f=json`,
} as const;
const PAGES = {
  population: "https://www.nomisweb.co.uk/datasets/pestsyoala",
  pay: "https://www.nomisweb.co.uk/datasets/asher",
  firms: "https://www.nomisweb.co.uk/datasets/idbrent",
  centres: "https://geoportal.statistics.gov.uk/",
} as const;

const Category = z.object({ category: z.object({ index: z.record(z.string(), z.number()), label: z.record(z.string(), z.string()) }) });
const JsonStat = z.object({ value: z.union([z.array(z.number().nullable()), z.record(z.string(), z.number().nullable())]), id: z.array(z.string()), size: z.array(z.number()), dimension: z.record(z.string(), z.unknown()) });
const Table = <T extends z.ZodRawShape>(shape: T) => z.object({ features: z.array(z.object({ attributes: z.object(shape) })) });

/** Read one number from a JSON-stat table by dimension → category id. */
function table(raw: unknown, what: string) {
  const t = JsonStat.safeParse(raw);
  if (!t.success) throw new ProviderError(`Official statistics (${what}) came in an unexpected format.`);
  const { id, size, value } = t.data;
  const dims = id.map((d) => {
    const c = Category.safeParse(t.data.dimension[d]);
    return c.success ? c.data.category : { index: {}, label: {} };
  });
  const at = (pick: Record<string, string>): number | null => {
    let i = 0;
    for (let d = 0; d < id.length; d++) {
      const wanted = pick[id[d]];
      const pos = wanted === undefined ? (size[d] === 1 ? 0 : undefined) : dims[d].index[wanted];
      if (pos === undefined) return null;
      i = i * size[d] + pos;
    }
    return (Array.isArray(value) ? value[i] : value[String(i)]) ?? null;
  };
  const labels = (dim: string) => dims[id.indexOf(dim)]?.label ?? {};
  return { at, labels };
}

export interface District {
  code: string;
  name: string;
  region: string;
  lat: number;
  lng: number;
  population: number | null;
  populationYear: string;
  growth: number | null;
  growthFrom: string;
  over65: number | null;
  pay: number | null;
  payYear: string;
  firms: number | null;
  construction: number | null;
  design: number | null;
  firmsYear: string;
}

const NATIONS: Record<string, string> = { W: "Wales", S: "Scotland", N: "Northern Ireland" };
const sum = (xs: (number | null)[]) => (xs.some((x) => x === null) ? null : xs.reduce<number>((a, b) => a + b!, 0));
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Every UK district, from the shared cache when it was read today. */
export async function readDistricts(io: Pick<ProviderIO, "getJson" | "cache">): Promise<District[]> {
  const cacheKey = "opp:uk-areas:v1";
  const cached = (await io.cache.get(cacheKey, DAY)) as District[] | null;
  if (cached) return cached;
  const [population, pay, firms, centres, regions] = await Promise.all([io.getJson(URLS.population), io.getJson(URLS.pay), io.getJson(URLS.firms), io.getJson(URLS.centres), io.getJson(URLS.regions)]);
  const pop = table(population, "population");
  const earn = table(pay, "pay");
  const biz = table(firms, "business counts");
  const points = Table({ LAD24CD: z.string(), LAD24NM: z.string(), LAT: z.number(), LONG: z.number() }).safeParse(centres);
  const names = Table({ LAD24CD: z.string(), RGN24NM: z.string() }).safeParse(regions);
  if (!points.success || !names.success) throw new ProviderError("The district list came in an unexpected format.");
  const regionOf = new Map(names.data.features.map((f) => [f.attributes.LAD24CD, f.attributes.RGN24NM]));
  const years = Object.keys(pop.labels("time")).sort();
  const [before, latest] = [years[0], years[years.length - 1]];
  const ids = (labels: Record<string, string>) => new Map(Object.entries(labels).map(([id, name]) => [name.toLowerCase(), id]));
  const popIds = ids(pop.labels("geography"));
  const payIds = ids(earn.labels("geography"));
  const bizIds = ids(biz.labels("geography"));
  const only = (labels: Record<string, string>) => Object.values(labels)[0] ?? "";
  const out = points.data.features.map(({ attributes: a }): District => {
    const n = a.LAD24NM.toLowerCase();
    const p = (time: string, c_age: string) => (popIds.has(n) ? pop.at({ geography: popIds.get(n)!, time, c_age }) : null);
    const b = (industry: string) => (bizIds.has(n) ? biz.at({ geography: bizIds.get(n)!, industry }) : null);
    const now = p(latest, "200");
    const then = p(before, "200");
    const old = p(latest, "209");
    return {
      code: a.LAD24CD,
      name: a.LAD24NM,
      region: NATIONS[a.LAD24CD[0]] ?? regionOf.get(a.LAD24CD)?.replace(/^East$/, "East of England") ?? "England",
      lat: a.LAT,
      lng: a.LONG,
      population: now,
      populationYear: latest,
      growth: now && then && latest !== before ? round1(((now - then) / then) * 100) : null,
      growthFrom: before,
      over65: now && old !== null ? round1((old / now) * 100) : null,
      pay: payIds.has(n) ? earn.at({ geography: payIds.get(n)! }) : null,
      payYear: only(earn.labels("time")),
      firms: b("37748736"),
      construction: sum([b("146800681"), b("146800682"), b("146800683")]),
      design: b("146800711"),
      firmsYear: only(biz.labels("time")),
    };
  });
  await io.cache.set(cacheKey, out);
  return out;
}

export function toArea(d: District, now: Date, category?: string): NormalizedItem {
  const ev = (page: string, label: string, quote: string, computed = false): Evidence => ({ kind: computed ? "computed" : "published", provider: ID, sourceUrl: page, retrievedAt: now.toISOString(), publishedAt: null, quote, label });
  const metric = (value: number | null, unit: string, period: string, e: (q: string) => Evidence, note?: string): Field =>
    value === null ? unknown("Not published for this district") : { ...known(value, e(`${value}${unit ? ` ${unit}` : ""}`), String(value), note), meta: { unit, granularity: "Local authority district", period, completeness: "complete" } };
  const people = (q: string) => ev(PAGES.population, "ONS population estimates (Nomis)", q);
  const business = (q: string) => ev(PAGES.firms, "ONS UK Business Counts (Nomis)", q);
  const inTrade = !category || /construct|build|engineer|civil|drain|groundwork|contract|highway|road|refurb|electric|plumb|roof/i.test(category);
  return {
    module: "expansion",
    key: itemKey("expansion", { id: d.code }),
    provider: ID,
    mode: "live",
    title: d.name,
    subtitle: d.region,
    sourceUrl: PAGES.population,
    retrievedAt: now.toISOString(),
    publishedAt: null,
    links: [
      { label: "Population estimates (Nomis)", url: PAGES.population, kind: "source" },
      { label: "Earnings by where people live (Nomis)", url: PAGES.pay, kind: "source" },
      { label: "UK Business Counts (Nomis)", url: PAGES.firms, kind: "source" },
    ],
    fields: {
      region: known(d.region, ev(PAGES.centres, "ONS Open Geography Portal", d.region)),
      granularity: known("Local authority district", ev(PAGES.centres, "ONS Open Geography Portal", d.code)),
      location: known({ lat: d.lat, lng: d.lng }, ev(PAGES.centres, "ONS Open Geography Portal", `${d.lat}, ${d.lng}`), `${d.lat}, ${d.lng}`),
      population: metric(d.population, "", `Mid-${d.populationYear}`, people),
      populationGrowth: metric(d.growth, "%", `Mid-${d.growthFrom} to mid-${d.populationYear}`, (q) => ev(PAGES.population, "Calculated from ONS population estimates", q, true)),
      medianPay: metric(d.pay, "GBP", d.payYear, (q) => ev(PAGES.pay, "ONS Annual Survey of Hours and Earnings (Nomis)", q), "Gross yearly pay of full-time employees who live here. A sample estimate, and not household income"),
      shareOver65: metric(d.over65, "%", `Mid-${d.populationYear}`, (q) => ev(PAGES.population, "Calculated from ONS population estimates", q, true)),
      businessDensity: metric(d.firms !== null && d.population ? round1((d.firms / d.population) * 1000) : null, "per 1,000 residents", `March ${d.firmsYear}`, (q) => ev(PAGES.firms, "Calculated from ONS business counts and population", q, true)),
      competitors: inTrade
        ? metric(d.construction, "construction firms", `March ${d.firmsYear}`, business, "VAT or PAYE registered enterprises in construction (SIC 41 to 43), rounded to 5. The smallest sole traders are missing")
        : unknown("Only construction firms are counted by this source"),
      designFirms: metric(d.design, "", `March ${d.firmsYear}`, business, "Enterprises in architecture, engineering and technical testing (SIC 71), rounded to 5"),
    },
  };
}

export const ukAreas: Provider<ExpansionQuery> = {
  id: ID,
  name: "UK districts (ONS)",
  module: "expansion",
  mode: "live",
  description: "Population, growth, pay and business counts for every UK local authority district, from the Office for National Statistics through Nomis.",
  homepage: `https://${NOMIS}/`,
  licence: "Open Government Licence v3.0",
  licenceUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
  attribution: "Source: Office for National Statistics licensed under the Open Government Licence v3.0. Contains OS data © Crown copyright and database right.",
  allowHosts: [NOMIS, GEO],
  cacheTtlMs: DAY,
  storagePolicy: "OGL v3.0: may be stored, adapted and redistributed with attribution. Read at most once a day.",
  coverage: () => "All UK local authority districts, with the latest official population, pay and business counts. Figures describe a whole district, not a particular site. Demand, rents and land values are not included.",
  coverageSummary: () => "Live = every UK district, on official statistics.",
  available: () => ({ ok: true }),
  search: async (q, io) => {
    const all = await readDistricts(io);
    return { items: all.map((d) => toArea(d, io.now, q.category)), warnings: [], coverage: `${all.length} districts, population for mid-${all[0]?.populationYear}, business counts for March ${all[0]?.firmsYear}.` };
  },
};
