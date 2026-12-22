/**
 * Provider adapters: the replaceable boundary between data sources and the rest of the product.
 * A provider retrieves records and normalises them into `NormalizedItem`s with field-level
 * evidence. Ranking, storage, enrichment and presentation never see a provider's raw format.
 */
import type { DataMode, ModuleId, NormalizedItem } from "@/core/opportunities/types";

export interface ProviderIO {
  now: Date;
  /** Read-only JSON GET through the safe fetcher, limited to the provider's allowed hosts. */
  getJson: (url: string) => Promise<unknown>;
  /** Shared cache for public data (only used when the provider's terms allow storage). */
  cache: { get: (key: string, maxAgeMs: number) => Promise<unknown | null>; set: (key: string, value: unknown) => Promise<void> };
  index?: NoticeIndex;
  /** Published contract awards read by the background sync. */
  market?: MarketSource;
}

/** One published award to one supplier, as stored (db/schema.ts → contractAwards). */
export type AwardRecord = import("@/db/schema").ContractAwardRow;

export interface MarketSource {
  /** Awards whose text contains any phrase (all when none), newest first. */
  awards: (q: { phrases?: string[]; frameworksOnly?: boolean; limit?: number }) => Promise<AwardRecord[]>;
  /** Open and planned notices for frameworks. */
  frameworkNotices: () => Promise<{ item: NormalizedItem; planned: boolean }[]>;
  /** What the history covers, or null when nothing has been read yet. */
  covered: () => Promise<{ from: string; to: string } | null>;
}

/** Open notices remembered from earlier searches (only for providers whose terms allow storage). */
export interface NoticeIndex {
  /** Still-open notices seen before, newest first. */
  open: () => Promise<NormalizedItem[]>;
  /** Remember these, and forget the ones that closed, were cancelled or moved on. */
  update: (open: NormalizedItem[], gone: string[]) => Promise<void>;
  /** The moment up to which the background sync has read every notice, if it runs. */
  syncedTo?: () => Promise<Date | null>;
}

export interface ProviderResult {
  items: NormalizedItem[];
  warnings: string[];
  cached?: boolean;
  /** What this run actually read, in plain words (e.g. "Read 1,240 releases updated since …"). */
  coverage?: string;
}

export interface ProviderInfo {
  id: string;
  name: string;
  module: ModuleId;
  mode: DataMode;
  description: string;
  homepage?: string;
  /** Licence / terms the data is used under, and the attribution it requires. */
  licence?: string;
  licenceUrl?: string;
  attribution?: string;
  /** Hosts this provider may fetch from. */
  allowHosts?: readonly string[];
  /** Environment variables it needs (names only — values stay server-side). */
  requiresEnv?: readonly string[];
  /** How long a fetched page may be reused, per the provider's terms. 0 = never cache. */
  cacheTtlMs?: number;
  /** Plain statement of what may be stored and redistributed. */
  storagePolicy: string;
  /** What a search with this provider can and can't see — shown before a search and with results. */
  coverage?: () => string;
  /** One short line of the same, always visible before a live search. */
  coverageSummary?: () => string;
}

export interface Provider<Q = Record<string, unknown>> extends ProviderInfo {
  /** Whether it can run now (credentials present, enabled). Never throws. */
  available: () => { ok: true } | { ok: false; reason: string };
  search: (query: Q, io: ProviderIO) => Promise<ProviderResult>;
}

export class ProviderError extends Error {}
