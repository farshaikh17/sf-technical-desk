/** SF Technical demo frameworks: fictional framework agreements at every stage. */
import { parseDeadline } from "@/core/opportunities/dates";
import { itemKey } from "@/core/opportunities/dedup";
import { fromSource, known, unknown } from "@/core/opportunities/fields";
import type { SponsorQuery } from "@/core/opportunities/modules/sponsors";
import type { NormalizedItem } from "@/core/opportunities/types";
import type { Provider } from "../types";
import { DEMO_NOTE, daysFrom, evidenceMaker, isoDay, longDate, simulateFailure } from "./common";

interface DemoFramework {
  ref: string;
  title: string;
  buyer: string;
  stage: "open" | "planned" | "awarded";
  scope: string;
  work: string[];
  regions: string[];
  value: string | null;
  period: string | null;
  deadlineIn?: number;
  endsIn?: number;
  suppliers?: string[];
}

const FRAMEWORKS: DemoFramework[] = [
  { ref: "FW-101", title: "Highways minor works framework", buyer: "Granfield District Council", stage: "open", scope: "Footway repairs, kerbing, drainage and small resurfacing schemes up to £250,000 each.", work: ["Highways", "Drainage", "Road resurfacing"], regions: ["Granfield"], value: "£8,000,000", period: "4 years", deadlineIn: 24 },
  { ref: "FW-102", title: "Building refurbishment and M&E framework", buyer: "Eastmere Housing Partnership", stage: "open", scope: "Refurbishment of occupied homes with heating, electrical and insulation work, in three lots by area.", work: ["Refurbishment", "Mechanical and electrical", "Insulation"], regions: ["Eastmere", "Westbridge"], value: "£22,000,000", period: "3 years plus 1", deadlineIn: 9 },
  { ref: "FW-103", title: "Engineering consultancy framework", buyer: "Westbridge Combined Authority", stage: "planned", scope: "Civil and structural design, site supervision and surveys for transport schemes.", work: ["Civil engineering design", "Structural design", "Surveys"], regions: ["Westbridge"], value: null, period: "4 years" },
  { ref: "FW-104", title: "Flood defence and drainage framework", buyer: "Lakeside Rivers Board", stage: "planned", scope: "Embankment repairs, culverts, outfalls and emergency response.", work: ["Flood defence", "Drainage", "Groundworks"], regions: ["Granfield", "Eastmere"], value: "£15,000,000", period: null },
  { ref: "FW-105", title: "Schools building works framework", buyer: "Granfield Learning Trust", stage: "awarded", scope: "Extensions, roofing and accessibility works at 41 schools.", work: ["Construction", "Roofing", "Refurbishment"], regions: ["Granfield"], value: "£30,000,000", period: null, endsIn: 410, suppliers: ["Calder Fold Construction", "Harrow Vale Building", "Tarn & Marsh Contractors"] },
];

const ID = "sf-technical-frameworks";

function toItem(f: DemoFramework, id: string, base: string, now: Date): NormalizedItem {
  const ev = evidenceMaker(id, now);
  const url = `${base}/frameworks/${f.ref.toLowerCase()}`;
  const pub = (q: string | null) => ev("published", url, q, isoDay(daysFrom(now, -6)), "Framework notice (demo)");
  const due = f.deadlineIn === undefined ? null : `${longDate(daysFrom(now, f.deadlineIn))}, 12:00 noon (UK time)`;
  const ends = f.endsIn === undefined ? null : isoDay(daysFrom(now, f.endsIn));
  const deadline = parseDeadline(due);
  return {
    module: "sponsors",
    key: itemKey("sponsors", { name: `${f.title} ${f.buyer}` }),
    provider: id,
    mode: "demo",
    title: f.title,
    subtitle: f.buyer,
    sourceUrl: url,
    retrievedAt: now.toISOString(),
    publishedAt: isoDay(daysFrom(now, -6)),
    links: [{ label: "Framework notice (demo)", url, kind: "notice" }],
    fields: {
      frameworkStage: known(f.stage, pub(f.stage)),
      frameworkBuyer: known(f.buyer, pub(f.buyer)),
      industry: known(f.work, pub(f.work.join("; "))),
      geography: known(f.regions, pub(f.regions.join("; "))),
      frameworkScope: known(f.scope, pub(f.scope)),
      frameworkDeadline: deadline ? known(deadline, pub(due), due!) : unknown(f.stage === "awarded" ? "Closed: suppliers are appointed" : "Not announced yet"),
      frameworkValue: fromSource(f.value && `${f.value} (estimated maximum)`, pub(f.value)),
      frameworkPeriod: fromSource(ends ? `Runs to ${longDate(daysFrom(now, f.endsIn!))}` : f.period, pub(f.period ?? ends)),
      ...(ends ? { frameworkEnds: known(ends, pub(ends)) } : {}),
      frameworkSuppliers: f.suppliers ? known(f.suppliers, pub(f.suppliers.join("; "))) : unknown("Not appointed yet"),
    },
  };
}

const common = {
  module: "sponsors" as const,
  mode: "demo" as const,
  licence: "Fictional SF Technical demo data",
  storagePolicy: "Fictional; may be stored and exported freely, always labelled as demo.",
  available: () => ({ ok: true as const }),
};

export const sfTechnicalFrameworks: Provider<SponsorQuery> = {
  ...common,
  id: ID,
  name: "SF Technical Frameworks Portal (Demo)",
  description: `${DEMO_NOTE} Simulates a portal of public framework agreements.`,
  search: async (q, io) => {
    simulateFailure(q.simulate, "primary");
    return { items: FRAMEWORKS.map((f) => toItem(f, ID, "https://frameworks.sf-technical.example", io.now)), warnings: [] };
  },
};

export const sfTechnicalFrameworkBulletin: Provider<SponsorQuery> = {
  ...common,
  id: "sf-technical-framework-bulletin",
  name: "SF Technical Framework Bulletin (Demo)",
  description: `${DEMO_NOTE} Simulates a bulletin that repeats some framework notices.`,
  search: async (q, io) => {
    simulateFailure(q.simulate, "secondary");
    return { items: FRAMEWORKS.slice(0, 2).map((f) => toItem(f, "sf-technical-framework-bulletin", "https://bulletin.sf-technical.example", io.now)), warnings: [] };
  },
};
