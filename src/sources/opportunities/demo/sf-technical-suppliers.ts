/**
 * SF Technical demo suppliers: fictional subcontractors, plant hire and material suppliers for
 * engineering work. Certifications are a mix of checked, claimed with a source, and merely claimed.
 */
import type { SupplierQuery } from "@/core/opportunities/modules/suppliers";
import type { Provider } from "../types";
import { DEMO_NOTE, simulateFailure } from "./common";
import { normalize, type DemoSupplier } from "./suppliers";

const base = { moq: null, privateLabel: null, customization: null, contact: null, country: "United Kingdom" } as const;

const SUPPLIERS: DemoSupplier[] = [
  { ...base, slug: "harrow-groundworks", name: "Harrow Vale Groundworks", city: "Granfield", type: null, products: ["Groundworks", "Drainage", "Excavation", "Reinforced concrete"], capabilities: ["Own plant", "CCTV drain surveys", "Confined space entry"], leadTime: "2–3 weeks from order", pricing: null, certs: [{ name: "CHAS", verified: true, sourced: true }, { name: "ISO 9001", verified: false, sourced: true }], contact: { label: "Estimating enquiries", value: "https://harrow-groundworks.example/quote" }, checkedDaysAgo: 5 },
  { ...base, slug: "northmoor-traffic", name: "Northmoor Traffic Management", city: "Eastmere", type: null, products: ["Traffic management", "Temporary signals", "Road closures"], capabilities: ["24-hour call-out", "Traffic management plans"], leadTime: "10 working days for permits", pricing: "Day rates on request", certs: [{ name: "ISO 9001", verified: true, sourced: true }, { name: "NHSS 12D", verified: false, sourced: true }], checkedDaysAgo: 11 },
  { ...base, slug: "calder-steel", name: "Calder Fold Structural Steel", city: "Westbridge", type: "manufacturer", products: ["Structural steelwork", "Steel stairs", "Handrails"], capabilities: ["Fabrication", "Erection", "Connection design"], leadTime: "8–10 weeks after approved drawings", pricing: null, certs: [{ name: "CE / UKCA EXC2", verified: true, sourced: true }], customization: true, contact: { label: "Contact form", value: "https://calder-steel.example/contact" }, checkedDaysAgo: 3 },
  { ...base, slug: "brightwell-me", name: "Brightwell M&E Services", city: "Granfield", type: null, products: ["Mechanical installation", "Electrical installation", "Heat pumps", "LED lighting"], capabilities: ["Design and build", "Planned maintenance"], leadTime: null, pricing: null, certs: [{ name: "NICEIC", verified: true, sourced: true }, { name: "Gas Safe", verified: false, sourced: false }], checkedDaysAgo: 20 },
  { ...base, slug: "tarnside-surfacing", name: "Tarnside Surfacing", city: "Unknown", type: null, products: ["Asphalt surfacing", "Road resurfacing", "Kerbing", "Line marking"], capabilities: ["Night working"], leadTime: "4 weeks", pricing: "From £14 per m² for a 40 mm overlay (guide price)", certs: [{ name: "Constructionline Gold", verified: false, sourced: false }], checkedDaysAgo: 48 },
  { ...base, slug: "osprey-pipe", name: "Osprey Pipe & Ducting", city: "Eastmere", type: "distributor", products: ["Drainage pipe", "Manhole rings", "Ducting", "Geotextile"], capabilities: ["Next-day delivery", "Timed site deliveries"], moq: { quantity: 1, unit: "pallet" }, leadTime: "1–2 days from stock", pricing: "Trade price list on request", certs: [{ name: "ISO 14001", verified: true, sourced: true }], checkedDaysAgo: 2 },
  { ...base, slug: "ridgeline-access", name: "Ridgeline Scaffolding & Access", city: "Westbridge", type: null, products: ["Scaffolding", "Temporary works", "Edge protection"], capabilities: ["Scaffold design", "Weekly inspections"], leadTime: "5 working days", pricing: null, certs: [{ name: "NASC membership", verified: true, sourced: true }, { name: "CHAS", verified: false, sourced: true }], checkedDaysAgo: 9 },
  { ...base, slug: "lowfield-survey", name: "Lowfield Survey & Testing", city: "Granfield", type: null, products: ["Topographical surveys", "Ground investigation", "Materials testing"], capabilities: ["Drone survey", "Utility mapping"], leadTime: "1 week to site", pricing: "Fixed price per survey", certs: [{ name: "UKAS testing", verified: false, sourced: true }], checkedDaysAgo: 15 },
];

/** The trade register repeats two firms and disagrees with one about its minimum order. */
const REGISTER: Record<string, Partial<DemoSupplier>> = { "osprey-pipe": { moq: { quantity: 2, unit: "pallet" } }, "harrow-groundworks": {} };

const common = {
  module: "suppliers" as const,
  mode: "demo" as const,
  licence: "Fictional SF Technical demo data",
  storagePolicy: "Fictional; may be stored and exported freely, always labelled as demo.",
  available: () => ({ ok: true as const }),
};

export const sfTechnicalSubcontractors: Provider<SupplierQuery> = {
  ...common,
  id: "sf-technical-subcontractors",
  name: "SF Technical Subcontractor Directory (Demo)",
  description: `${DEMO_NOTE} Simulates a directory of subcontractors, plant hire and material suppliers.`,
  search: async (q, io) => {
    simulateFailure(q.simulate, "primary");
    return { items: SUPPLIERS.map((s) => normalize(s, "sf-technical-subcontractors", "https://directory.sf-technical.example", io.now, "Directory listing")), warnings: [] };
  },
};

export const sfTechnicalTradeRegister: Provider<SupplierQuery> = {
  ...common,
  id: "sf-technical-trade-register",
  name: "SF Technical Trade Register (Demo)",
  description: `${DEMO_NOTE} Simulates a trade body's member register.`,
  search: async (q, io) => {
    simulateFailure(q.simulate, "secondary");
    const items = SUPPLIERS.filter((s) => s.slug in REGISTER).map((s) => {
      const it = normalize({ ...s, ...REGISTER[s.slug] }, "sf-technical-trade-register", "https://register.sf-technical.example", io.now, "Register entry");
      return { ...it, fields: { website: it.fields.website, products: it.fields.products, ...(REGISTER[s.slug].moq ? { moq: it.fields.moq } : {}) } };
    });
    return { items, warnings: [] };
  },
};
