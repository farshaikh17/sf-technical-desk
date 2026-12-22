/**
 * Which providers serve which module in which mode. Swapping a data source means editing this list —
 * the rest of the product only sees normalised items.
 */
import type { DataMode, ModuleId } from "@/core/opportunities/types";
import { demoBusinessRegister, demoStatisticsOffice } from "./demo/expansion";
import { demoBrandDirectory, demoPartnershipsIndex } from "./demo/sponsors";
import { demoSupplierDirectory, demoTradeCatalogue } from "./demo/suppliers";
import { demoTenderBulletin, demoTenderPortal } from "./demo/tenders";
import { sfTechnicalRegionalBulletin, sfTechnicalTenderPortal } from "./demo/sf-technical-tenders";
import { sfTechnicalFrameworkBulletin, sfTechnicalFrameworks } from "./demo/sf-technical-frameworks";
import { sfTechnicalSubcontractors, sfTechnicalTradeRegister } from "./demo/sf-technical-suppliers";
import { isEngineering } from "@/core/opportunities/edition";
import { awardSuppliers } from "./award-suppliers";
import { contractsFinder } from "./contracts-finder";
import { findATender } from "./find-a-tender";
import { publicFrameworks } from "./public-frameworks";
import { ukAreas } from "./uk-areas";
import type { Provider, ProviderInfo } from "./types";

type AnyProvider = Provider<Record<string, unknown>>;
const p = (x: unknown) => x as AnyProvider;

const PROVIDERS: AnyProvider[] = [
  p(demoTenderPortal),
  p(demoTenderBulletin),
  p(sfTechnicalTenderPortal),
  p(sfTechnicalRegionalBulletin),
  p(findATender),
  p(contractsFinder),
  p(sfTechnicalFrameworks),
  p(sfTechnicalFrameworkBulletin),
  p(publicFrameworks),
  p(sfTechnicalSubcontractors),
  p(sfTechnicalTradeRegister),
  p(awardSuppliers),
  p(ukAreas),
  p(demoBrandDirectory),
  p(demoPartnershipsIndex),
  p(demoSupplierDirectory),
  p(demoTradeCatalogue),
  p(demoStatisticsOffice),
  p(demoBusinessRegister),
];

/** Live sources that are planned but need a credential or a data-provider decision. Shown on the Sources page. */
export const PLANNED_LIVE: { module: ModuleId; name: string; needs: string }[] = [
  { module: "tenders", name: "Public Contracts Scotland and Sell2Wales", needs: "Both publish open data. Their servers refused a secure connection when this was built, so they need testing from the deployed app." },
  { module: "tenders", name: "SAM.gov (US federal opportunities)", needs: "A free SAM.gov API key (SAM_GOV_API_KEY) and acceptance of its terms." },
  { module: "tenders", name: "TED (EU tenders)", needs: "Decision on TED API v3 search usage and its reuse terms." },
  { module: "suppliers", name: "Companies House (accounts, officers, insolvency)", needs: "A free Companies House API key." },
  { module: "suppliers", name: "Certifier registers (UKAS, CHAS, Constructionline)", needs: "Agreement with each register: none offers a free public API." },
];

export function providersFor(module: ModuleId, mode: DataMode): AnyProvider[] {
  const list = PROVIDERS.filter((x) => x.module === module && x.mode === mode);
  // The engineering edition shows its own demo sets, so results stay about engineering work.
  if (mode === "demo" && isEngineering()) {
    const own = list.filter((x) => x.id.startsWith("sf-technical-"));
    if (own.length) return own;
  }
  return list;
}

export function allProviders(): AnyProvider[] {
  return PROVIDERS;
}

export function providerInfo(id: string): ProviderInfo | undefined {
  return PROVIDERS.find((x) => x.id === id);
}

/** Can this module search live right now? */
export function liveAvailability(module: ModuleId): { ok: boolean; reason: string } {
  const live = providersFor(module, "live");
  if (!live.length) return { ok: false, reason: "No live data source is connected for this module yet." };
  const avail = live.map((x) => x.available());
  if (avail.some((a) => a.ok)) return { ok: true, reason: "" };
  return { ok: false, reason: avail.map((a) => (a.ok ? "" : a.reason)).join("; ") };
}
