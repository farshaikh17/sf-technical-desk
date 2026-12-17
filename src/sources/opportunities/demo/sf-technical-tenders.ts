/**
 * SF Technical demo tenders: engineering, construction and technical-services notices.
 * Fictional — organisations, figures and references are invented; every link uses .example.
 * The set deliberately includes: unknown budget, ambiguous deadline, cancelled notice,
 * a notice appearing on two portals with a budget conflict, and one that mentions common
 * engineering certifications (ISO 9001, ISO 14001, CHAS, Constructionline).
 */
import { parseDeadline } from "@/core/opportunities/dates";
import { itemKey } from "@/core/opportunities/dedup";
import { fromSource, known, unknown } from "@/core/opportunities/fields";
import { parseMoney } from "@/core/opportunities/money";
import type { TenderQuery } from "@/core/opportunities/modules/tenders";
import type { Link, NormalizedItem } from "@/core/opportunities/types";
import type { Provider } from "../types";
import { DEMO_NOTE, daysFrom, evidenceMaker, isoDay, isoZ, longDate, simulateFailure } from "./common";

interface SFNotice {
  id: string;
  title: string;
  buyer: string;
  regions: string[];
  status: string;
  type: string;
  procedure: string;
  categories: string[];
  summary: string;
  scope?: string;
  publishedDaysAgo: number;
  deadline: ((now: Date) => string) | null;
  clarification?: (now: Date) => string;
  budget: string | null;
  eligibility: string[] | null;
  documents: string[] | null;
  submission: string | null;
  attachments?: string[];
}

const PORTAL_SFT = "https://tenders.sf-technical.example";
const PORTAL_REGIONAL = "https://regional-procurement.sf-technical.example";

function primaryNotices(): SFNotice[] {
  return [
    {
      id: "SFT-2026-0301",
      title: "Civil engineering works — road resurfacing and drainage improvements",
      buyer: "Granfield District Council",
      regions: ["Granfield", "United Kingdom"],
      status: "Open",
      type: "Works",
      procedure: "Open procedure",
      categories: ["Civil engineering", "Road works", "Drainage"],
      summary:
        "Resurfacing of 4.2 km of adopted carriageway and renewal of associated highway drainage channels across five sites in the Granfield district.",
      scope:
        "Lot 1: carriageway resurfacing. Lot 2: drainage channel renewal and CCTV survey. Lot 3: line marking and kerbing.",
      publishedDaysAgo: 5,
      deadline: (now) => isoZ(daysFrom(now, 28, 12)),
      clarification: (now) => isoZ(daysFrom(now, 14, 17)),
      budget: "£1,850,000",
      eligibility: [
        "Contractors must hold CHAS accreditation or equivalent SSIP certification.",
        "Constructionline Gold membership is required.",
        "ISO 9001 quality management certification is mandatory.",
        "Minimum three years' highway works experience on similar contracts.",
      ],
      documents: [
        "Invitation to Tender (ITT)",
        "Preliminaries and method statement pro-forma",
        "Bill of Quantities — carriageway (BOQ-L1)",
        "Bill of Quantities — drainage (BOQ-L2)",
        "Health, safety and environment questionnaire",
      ],
      submission: "Electronic submission through the Granfield e-tendering portal only. No postal or email submissions.",
      attachments: ["ITT-pack.pdf", "BOQ-L1-carriageway.xlsx", "BOQ-L2-drainage.xlsx", "Drawings-set-A.zip"],
    },
    {
      id: "SFT-2026-0312",
      title: "Multi-disciplinary structural inspection and assessment — bridges",
      buyer: "Northvale Highways Authority",
      regions: ["Northvale", "United Kingdom"],
      status: "Open",
      type: "Services",
      procedure: "Restricted procedure",
      categories: ["Structural engineering", "Inspection", "Bridges"],
      summary:
        "Principal inspection and load assessment of 23 highway bridges, including two Grade II listed structures, with detailed structural reports and repair recommendations.",
      publishedDaysAgo: 8,
      deadline: (now) => `${longDate(daysFrom(now, 35))}, 12:00 GMT`,
      budget: "£420,000 – £540,000",
      eligibility: [
        "Lead consultant must hold ICE or IStructE corporate membership.",
        "ISO 9001 is required.",
        "Experience of at least 10 principal inspections under BD63/17 in the last five years.",
        "Professional indemnity insurance of £2m minimum.",
      ],
      documents: [
        "Selection questionnaire (SQ)",
        "Draft appointment agreement",
        "Bridge register extract",
        "Technical proposal pro-forma",
      ],
      submission: "Via the Northvale Highways procurement portal.",
      attachments: ["SQ-guidance.pdf", "Appointment-draft.pdf"],
    },
    {
      id: "SFT-2026-0325",
      title: "Mechanical and electrical maintenance — public buildings framework",
      buyer: "Castleford Borough Council",
      regions: ["Castleford", "United Kingdom"],
      status: "Open",
      type: "Services — framework agreement",
      procedure: "Open procedure",
      categories: ["M&E maintenance", "Facilities management", "Buildings"],
      summary:
        "A three-year framework (with a one-year extension option) for planned and reactive M&E maintenance across 38 council-owned buildings, including the civic centre, libraries and leisure centres.",
      publishedDaysAgo: 14,
      deadline: (now) => isoZ(daysFrom(now, 21, 12)),
      budget: "£180,000 – £250,000 per annum",
      eligibility: [
        "Gas Safe registration is mandatory for gas work.",
        "NICEIC or equivalent electrical certification required.",
        "ISO 9001 and ISO 14001 required.",
      ],
      documents: [
        "ITT document",
        "Schedule of rates (buildings by lot)",
        "Health and safety policy",
        "COSHH plan pro-forma",
      ],
      submission: "Electronic portal submission only.",
      attachments: ["ITT-M-E-framework.pdf", "Schedule-of-rates-template.xlsx"],
    },
    {
      id: "SFT-2026-0337",
      title: "Groundworks and foundations — residential development site preparation",
      buyer: "Linwood Homes plc",
      regions: ["Linwood", "United Kingdom"],
      status: "Open",
      type: "Works",
      procedure: "Request for proposals",
      categories: ["Groundworks", "Foundations", "Residential construction"],
      summary:
        "Site clearance, bulk earthworks, pile cap construction and drainage connections for a 120-unit residential development. Works to commence Q1 2027.",
      publishedDaysAgo: 3,
      deadline: (now) => isoZ(daysFrom(now, 19, 12)),
      budget: null, // client withheld budget
      eligibility: [
        "CHAS or equivalent SSIP accreditation mandatory.",
        "ISO 9001 preferred.",
        "Evidence of groundworks on at least two comparable residential schemes in the last three years.",
      ],
      documents: [
        "RFP document",
        "Site investigation report (SI-2025-047)",
        "Indicative pile layout drawings",
        "Pricing pro-forma",
      ],
      submission: "Submit by email to procurement@linwood-homes.example with the subject line SFT-2026-0337.",
      attachments: ["RFP-groundworks.pdf", "SI-2025-047.pdf", "Pile-layout-indicative.pdf"],
    },
    {
      id: "SFT-2026-0344",
      title: "Environmental and geotechnical survey services — renewable energy site",
      buyer: "Greenspan Energy Ltd",
      regions: ["Westfield", "United Kingdom"],
      status: "Open",
      type: "Services",
      procedure: "Request for quotation",
      categories: ["Environmental survey", "Geotechnical survey", "Renewable energy"],
      summary:
        "Phase 1 and Phase 2 environmental site assessment, topographic survey and geotechnical ground investigation for a proposed onshore wind turbine site.",
      publishedDaysAgo: 2,
      deadline: (now) => isoZ(daysFrom(now, 14, 12)),
      budget: "£65,000",
      eligibility: ["Lead environmental consultant must be a CEnv or equivalent. ISO 14001 certification required."],
      documents: ["Quotation brief", "Site boundary plan", "Desk study summary"],
      submission: "By upload to the Greenspan supplier portal.",
      attachments: ["Quotation-brief.pdf", "Site-boundary.pdf"],
    },
    {
      id: "SFT-2026-0351",
      title: "Refurbishment works — historic mill conversion to mixed-use",
      buyer: "Millbrook Regeneration Trust",
      regions: ["Millbrook", "United Kingdom"],
      status: "Open",
      type: "Works",
      procedure: "Open procedure",
      categories: ["Refurbishment", "Heritage", "Mixed-use development"],
      summary:
        "Internal and external refurbishment of a Grade II listed former textile mill: structural stabilisation, roof replacement, window restoration and fit-out of ground-floor commercial units.",
      publishedDaysAgo: 10,
      deadline: (now) => `${longDate(daysFrom(now, 42))}, 12:00 GMT`,
      budget: "£3,200,000",
      eligibility: [
        "Main contractor must have heritage works experience on at least two listed buildings.",
        "ISO 9001 and ISO 14001 required.",
        "Constructionline Gold preferred.",
      ],
      documents: [
        "ITT document",
        "Structural survey report",
        "Heritage impact assessment",
        "Bill of Quantities — structural",
        "Bill of Quantities — fit-out",
        "Conservation management plan",
      ],
      submission: "Electronic submission only through the Trust's procurement portal.",
      attachments: ["ITT-Millbrook.pdf", "Structural-survey.pdf", "BOQ-structural.xlsx", "BOQ-fitout.xlsx"],
    },
    {
      id: "SFT-2026-0358",
      title: "Water network infrastructure assessment and leakage survey",
      buyer: "Alderley Water Services",
      regions: ["Alderley", "United Kingdom"],
      status: "Open",
      type: "Services",
      procedure: "Request for proposals",
      categories: ["Water infrastructure", "Leakage survey", "Asset management"],
      summary:
        "Condition assessment and acoustic leakage detection across 120 km of distribution mains, with prioritised renewal recommendations.",
      publishedDaysAgo: 6,
      deadline: (now) => isoZ(daysFrom(now, 31, 12)),
      budget: "£290,000",
      eligibility: [
        "WIRS or WIAPS accreditation required for water network work.",
        "ISO 9001 is mandatory.",
        "Minimum five years' leakage detection experience on water distribution systems.",
      ],
      documents: [
        "RFP document",
        "Network GIS extract",
        "Asset register (summary)",
        "Technical proposal template",
      ],
      submission: "Via the Alderley Water procurement portal.",
      attachments: ["RFP-water-survey.pdf", "Proposal-template.docx"],
    },
    {
      id: "SFT-2026-0290",
      title: "Structural steel supply and erection — logistics warehouse (cancelled)",
      buyer: "Meridian Industrial Parks Ltd",
      regions: ["Easton", "United Kingdom"],
      status: "Cancelled",
      type: "Works",
      procedure: "Open procedure",
      categories: ["Structural steel", "Industrial construction"],
      summary: "This procurement has been cancelled. The developer has decided to pursue a design-and-build route.",
      publishedDaysAgo: 45,
      deadline: (now) => isoZ(daysFrom(now, 20, 12)),
      budget: "£2,400,000",
      eligibility: null,
      documents: null,
      submission: null,
    },
    {
      id: "SFT-2026-0362",
      title: "Drainage and SUDs design consultancy — housing masterplan",
      buyer: "Thornton County Council",
      regions: ["Thornton", "United Kingdom"],
      status: "Open",
      type: "Services",
      procedure: "Request for quotation",
      categories: ["Drainage design", "SUDs", "Planning"],
      summary:
        "Drainage strategy, SUDs scheme design and Section 38/278 drawings for a 350-unit housing masterplan requiring lead local flood authority approval.",
      publishedDaysAgo: 1,
      deadline: (now) => isoZ(daysFrom(now, 18, 12)),
      budget: "£55,000",
      eligibility: ["Consultant must be IHE or CIWEM chartered.", "Experience of SUDs design to CIRIA C753 guidance."],
      documents: ["Quotation pro-forma", "Masterplan layout drawing", "Existing drainage data"],
      submission: "Via the council's e-tendering platform.",
      attachments: ["Quotation-brief.pdf", "Layout-SK01.pdf"],
    },
  ];
}

/** The regional bulletin republishes one notice with a different budget amount. */
function secondaryNotices(): SFNotice[] {
  const all = primaryNotices();
  // Republish the bridges notice with a different budget (budget conflict to demonstrate evidence handling).
  const bridgesDup: SFNotice = {
    ...all.find((n) => n.id === "SFT-2026-0312")!,
    budget: "£480,000", // regional bulletin states a different figure → conflict
    attachments: ["Bridge-register-regional.pdf"],
  };
  return [
    bridgesDup,
    {
      id: "SFT-RB-1101",
      title: "Traffic management and TM design — major highway scheme",
      buyer: "Northvale Highways Authority",
      regions: ["Northvale", "United Kingdom"],
      status: "Open",
      type: "Services",
      procedure: "Request for quotation",
      categories: ["Traffic management", "Highway design"],
      summary:
        "Traffic management design and TTRO co-ordination for a 6-month carriageway improvement scheme on the A-road network.",
      publishedDaysAgo: 4,
      deadline: (now) => isoZ(daysFrom(now, 10, 12)),
      budget: "£28,000",
      eligibility: ["Operative must hold NHSS 12D (or 12A/B as applicable) qualification.", "CHAS or equivalent."],
      documents: ["Quotation brief", "Scheme drawings"],
      submission: "Via the regional bulletin portal.",
    },
  ];
}

function normalize(n: SFNotice, base: string, providerId: string, now: Date): NormalizedItem {
  const ev = evidenceMaker(providerId, now);
  const url = `${base}/notice/${n.id}`;
  const publishedOn = isoDay(daysFrom(now, -n.publishedDaysAgo));
  const pub = (quote: string | null, label = "Notice") => ev("published", url, quote, publishedOn, label);
  const dlRaw = n.deadline?.(now) ?? null;
  const dl = parseDeadline(dlRaw);
  const clRaw = n.clarification?.(now) ?? null;
  const cl = parseDeadline(clRaw);
  const money = parseMoney(n.budget);
  const links: Link[] = [
    { label: "Original notice (demo)", url, kind: "notice" },
    ...(n.attachments ?? []).map((a) => ({
      label: `${a} (demo)`,
      url: `${base}/files/${n.id}/${a}`,
      kind: "attachment" as const,
    })),
  ];
  return {
    module: "tenders",
    key: itemKey("tenders", { id: n.id }),
    provider: providerId,
    mode: "demo",
    title: n.title,
    subtitle: n.buyer,
    sourceUrl: url,
    retrievedAt: now.toISOString(),
    publishedAt: publishedOn,
    links,
    fields: {
      buyer: known(n.buyer, pub(n.buyer)),
      reference: known(n.id, pub(n.id)),
      noticeStatus: known(n.status, pub(`Status: ${n.status}`), n.status, `As listed by the source on ${isoDay(now)}`),
      opportunityType: known(n.type, pub(n.type)),
      procedure: known(n.procedure, pub(n.procedure)),
      category: known(n.categories, pub(n.categories.join(", "))),
      geography: fromSource(n.regions, pub(n.regions.join(", "))),
      summary: known(n.summary, pub(n.summary)),
      scope: n.scope ? known(n.scope, pub(n.scope)) : unknown("No lot or scope breakdown published"),
      publishedOn: known(publishedOn, pub(publishedOn)),
      deadline: dl
        ? known(dl, pub(dl.raw), dl.raw, dl.notes.join("; ") || undefined)
        : unknown("Deadline not published"),
      clarificationDeadline: cl
        ? known(cl, pub(cl.raw), cl.raw, cl.notes.join("; ") || undefined)
        : unknown(),
      budget: money
        ? known(money, pub(money.raw), money.raw, "Estimated value as published — not a guaranteed amount")
        : unknown("Budget not published"),
      eligibility: n.eligibility
        ? known(n.eligibility, pub(n.eligibility.join(" ")))
        : unknown("Not published in the notice data"),
      requiredDocuments: n.documents
        ? known(n.documents, pub(n.documents.join("; ")))
        : unknown("Not listed"),
      submissionMethod: n.submission ? known(n.submission, pub(n.submission)) : unknown("Not stated"),
      attachments: n.attachments?.length
        ? known(n.attachments, pub(n.attachments.join(", "), "Attachments list"))
        : unknown("No attachments listed"),
    },
  };
}

const common = {
  module: "tenders" as const,
  mode: "demo" as const,
  licence: "Fictional SF Technical demo data",
  storagePolicy: "Fictional; may be stored and exported freely, always labelled as demo.",
  available: () => ({ ok: true as const }),
};

export const sfTechnicalTenderPortal: Provider<TenderQuery> = {
  ...common,
  id: "sf-technical-tender-portal",
  name: "SF Technical Tender Portal (Demo)",
  description: `${DEMO_NOTE} Simulates an engineering and construction tender portal used by SF Technical.`,
  search: async (q, io) => {
    simulateFailure(q.simulate, "primary");
    return {
      items: primaryNotices().map((n) => normalize(n, PORTAL_SFT, "sf-technical-tender-portal", io.now)),
      warnings: [],
    };
  },
};

export const sfTechnicalRegionalBulletin: Provider<TenderQuery> = {
  ...common,
  id: "sf-technical-regional-bulletin",
  name: "SF Technical Regional Bulletin (Demo)",
  description: `${DEMO_NOTE} Simulates a regional procurement bulletin that republishes some notices, sometimes with different figures.`,
  search: async (q, io) => {
    simulateFailure(q.simulate, "secondary");
    return {
      items: secondaryNotices().map((n) =>
        normalize(n, PORTAL_REGIONAL, "sf-technical-regional-bulletin", io.now)
      ),
      warnings: [],
    };
  },
};
