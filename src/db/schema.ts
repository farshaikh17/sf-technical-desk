/**
 * Storage schema (SQLite via Drizzle). Runs on Cloudflare D1 in production and in local development
 * (Wrangler's local D1), and on in-memory SQLite (libsql) in tests.
 *
 * Every business table carries `workspace_id`, and every query is scoped by it. One deployment serves
 * one organisation; its team shares the "default" workspace.
 */
import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/** ISO-8601 UTC timestamp text, matching what the app writes (new Date().toISOString()). */
const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;
const timestamps = {
  createdAt: text("created_at").notNull().default(now),
  updatedAt: text("updated_at").notNull().default(now),
};

export const workspaces = sqliteTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  ...timestamps,
});

const workspaceId = () =>
  text("workspace_id")
    .notNull()
    .references(() => workspaces.id);

/**
 * People who can sign in. The owner's credentials come from the OWNER_EMAIL / OWNER_PASSWORD
 * environment variables (their row only records them); members are added by the owner.
 */
export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    /** Lower-cased. */
    email: text("email").notNull(),
    name: text("name").notNull(),
    role: text("role", { enum: ["owner", "member"] }).notNull(),
    workspaceId: workspaceId(),
    /** scrypt hash; "env" for the owner (checked against OWNER_PASSWORD). */
    passwordHash: text("password_hash").notNull(),
    /** Bumped to sign this person out everywhere (part of every session token). */
    sessionEpoch: integer("session_epoch").notNull().default(0),
    status: text("status", { enum: ["active", "disabled"] }).notNull().default("active"),
    lastSignInAt: text("last_sign_in_at"),
    ...timestamps,
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email)],
);

/** Workspace and app settings (company profile, session secret, sign-in throttle counters). */
export const settings = sqliteTable(
  "settings",
  {
    workspaceId: workspaceId(),
    key: text("key").notNull(),
    value: text("value", { mode: "json" }).$type<unknown>(),
    ...timestamps,
  },
  (t) => [uniqueIndex("settings_ws_key").on(t.workspaceId, t.key)],
);

/** Append-only activity log. UPDATE and DELETE are blocked by a trigger (migration 0001). */
export const history = sqliteTable(
  "history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceId(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    event: text("event").notNull(),
    priorStatus: text("prior_status"),
    newStatus: text("new_status"),
    reason: text("reason"),
    actor: text("actor").notNull(),
    detail: text("detail", { mode: "json" }).$type<Record<string, unknown>>(),
    occurredAt: text("occurred_at").notNull().default(now),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [index("history_ws_entity").on(t.workspaceId, t.entityType, t.entityId)],
);

/** Public provider data shared by every workspace (only for providers whose terms allow storage). */
export const sourceCache = sqliteTable("source_cache", {
  key: text("key").primaryKey(),
  fetchedAt: text("fetched_at").notNull(),
  value: text("value", { mode: "json" }).$type<unknown>().notNull(),
});

/**
 * Open live tenders seen by any search, so a later search also covers notices older than the window it
 * reads. Public data only (like source_cache); removed when a notice moves on, is cancelled or closes.
 */
export const liveTenders = sqliteTable(
  "live_tenders",
  {
    /** The record's identity (same as opp_items.dedup_key). */
    key: text("key").primaryKey(),
    provider: text("provider").notNull(),
    /** Normalised record with its evidence. */
    item: text("item", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    publishedAt: text("published_at"),
    /** Last moment the deadline could fall, or a fixed time after publication when none was published. */
    expiresAt: text("expires_at").notNull(),
    seenAt: text("seen_at").notNull(),
    /** When this app first read it; "new since last time" is measured from here. */
    firstSeenAt: text("first_seen_at"),
  },
  (t) => [index("live_tenders_open").on(t.provider, t.expiresAt)],
);

/**
 * Newest stage seen for each public contracting process, so reading older notices never brings back a
 * tender that has since been awarded or cancelled.
 */
export const noticeProcesses = sqliteTable("notice_processes", {
  ocid: text("ocid").primaryKey(),
  stage: text("stage").notNull(),
  releasedAt: text("released_at").notNull(),
});

/** Published contract awards, one row per award and supplier. Public data only; no contact people. */
export const contractAwards = sqliteTable(
  "contract_awards",
  {
    key: text("key").primaryKey(),
    provider: text("provider").notNull(),
    ocid: text("ocid").notNull(),
    awardId: text("award_id").notNull(),
    noticeUrl: text("notice_url").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    buyer: text("buyer").notNull(),
    buyerKey: text("buyer_key").notNull(),
    supplier: text("supplier").notNull(),
    supplierKey: text("supplier_key").notNull(),
    companyNumber: text("company_number"),
    supplierPlace: text("supplier_place"),
    supplierRegion: text("supplier_region"),
    supplierUrl: text("supplier_url"),
    /** "sme" or "large", as published. */
    supplierScale: text("supplier_scale"),
    /** Suppliers sharing this award; the value is for all of them together. */
    supplierCount: integer("supplier_count").notNull(),
    value: real("value"),
    currency: text("currency"),
    category: text("category"),
    cpv: text("cpv", { mode: "json" }).$type<string[]>().notNull().default([]),
    regions: text("regions", { mode: "json" }).$type<string[]>().notNull().default([]),
    bids: integer("bids"),
    framework: integer("framework", { mode: "boolean" }).notNull().default(false),
    startsOn: text("starts_on"),
    endsOn: text("ends_on"),
    publishedAt: text("published_at").notNull(),
    /** Lower-case text used to find matching work. */
    search: text("search").notNull(),
  },
  (t) => [
    index("contract_awards_buyer").on(t.buyerKey, t.publishedAt),
    index("contract_awards_supplier").on(t.supplierKey, t.publishedAt),
    index("contract_awards_published").on(t.publishedAt),
    index("contract_awards_ends").on(t.endsOn),
    index("contract_awards_ocid").on(t.ocid, t.awardId),
  ],
);

/** How far each background source has been read, and how its last run went. */
export const sourceSync = sqliteTable("source_sync", {
  provider: text("provider").primaryKey(),
  /** Everything between these two moments has been read. */
  coveredFrom: text("covered_from").notNull(),
  coveredTo: text("covered_to").notNull(),
  sliceMinutes: integer("slice_minutes").notNull(),
  releases: integer("releases").notNull().default(0),
  lastRunAt: text("last_run_at"),
  lastOkAt: text("last_ok_at"),
  lastError: text("last_error"),
  /** One run at a time. */
  lockedUntil: text("locked_until"),
});

export type UserRow = typeof users.$inferSelect;
export type HistoryRow = typeof history.$inferSelect;

// ---------------------------------------------------------------- opportunity discovery
// Tenders, sponsors, suppliers and expansion areas. Every row is scoped by workspace; demo and live
// records never share a row (mode is part of the identity).

/** One search run: what was asked, which providers answered, and whether the result is complete. */
export const oppSearches = sqliteTable(
  "opp_searches",
  {
    id: text("id").primaryKey(),
    workspaceId: workspaceId(),
    module: text("module").notNull(),
    mode: text("mode", { enum: ["demo", "live"] }).notNull(),
    query: text("query", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    summary: text("summary").notNull().default(""),
    status: text("status", { enum: ["complete", "partial", "failed"] }).notNull(),
    providers: text("providers", { mode: "json" }).$type<unknown[]>().notNull().default([]),
    warnings: text("warnings", { mode: "json" }).$type<string[]>().notNull().default([]),
    error: text("error"),
    resultCount: integer("result_count").notNull().default(0),
    actor: text("actor").notNull(),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at").notNull(),
  },
  (t) => [index("opp_searches_ws_module").on(t.workspaceId, t.module, t.startedAt)],
);

/** One external record (normalised), with field-level evidence and the user's tracking state. */
export const oppItems = sqliteTable(
  "opp_items",
  {
    id: text("id").primaryKey(),
    workspaceId: workspaceId(),
    module: text("module").notNull(),
    mode: text("mode", { enum: ["demo", "live"] }).notNull(),
    dedupKey: text("dedup_key").notNull(),
    provider: text("provider").notNull(),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    sourceUrl: text("source_url"),
    retrievedAt: text("retrieved_at").notNull(),
    publishedAt: text("published_at"),
    fields: text("fields", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
    links: text("links", { mode: "json" }).$type<unknown[]>().notNull().default([]),
    /** Optional AI/automatic summary, always labelled with how it was made. */
    enrichment: text("enrichment", { mode: "json" }).$type<Record<string, unknown> | null>(),
    lastMatch: text("last_match", { mode: "json" }).$type<Record<string, unknown> | null>(),
    lastSearchId: text("last_search_id"),
    savedAt: text("saved_at"),
    status: text("status"),
    ...timestamps,
  },
  (t) => [uniqueIndex("opp_items_ws_identity").on(t.workspaceId, t.module, t.mode, t.dedupKey), index("opp_items_ws_saved").on(t.workspaceId, t.module, t.savedAt)],
);

/** Ranked results of one search, with the score breakdown as it was computed then. */
export const oppResults = sqliteTable(
  "opp_results",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: workspaceId(),
    searchId: text("search_id")
      .notNull()
      .references(() => oppSearches.id),
    itemId: text("item_id")
      .notNull()
      .references(() => oppItems.id),
    rank: integer("rank").notNull(),
    match: text("match", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  },
  (t) => [index("opp_results_search").on(t.searchId, t.rank)],
);

export const oppLists = sqliteTable(
  "opp_lists",
  {
    id: text("id").primaryKey(),
    workspaceId: workspaceId(),
    module: text("module").notNull(),
    name: text("name").notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("opp_lists_ws_name").on(t.workspaceId, t.module, t.name)],
);

export const oppListItems = sqliteTable(
  "opp_list_items",
  {
    workspaceId: workspaceId(),
    listId: text("list_id")
      .notNull()
      .references(() => oppLists.id),
    itemId: text("item_id")
      .notNull()
      .references(() => oppItems.id),
    addedAt: text("added_at").notNull().default(now),
  },
  (t) => [uniqueIndex("opp_list_items_uq").on(t.listId, t.itemId)],
);

export const oppNotes = sqliteTable(
  "opp_notes",
  {
    id: text("id").primaryKey(),
    workspaceId: workspaceId(),
    itemId: text("item_id")
      .notNull()
      .references(() => oppItems.id),
    body: text("body").notNull(),
    actor: text("actor").notNull(),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [index("opp_notes_item").on(t.workspaceId, t.itemId)],
);

/** Usage counters per workspace and window (rate limits and live-provider caps). */
export const oppUsage = sqliteTable(
  "opp_usage",
  {
    workspaceId: workspaceId(),
    bucket: text("bucket").notNull(),
    count: integer("count").notNull().default(0),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("opp_usage_uq").on(t.workspaceId, t.bucket)],
);

/** A saved tender search that is checked against every notice the background sync reads. */
export const oppWatches = sqliteTable(
  "opp_watches",
  {
    id: text("id").primaryKey(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    query: text("query", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    /** Notices first read after this moment are new. */
    seenUntil: text("seen_until").notNull(),
    /** Counted at the last check (after each sync). */
    newCount: integer("new_count").notNull().default(0),
    matchCount: integer("match_count").notNull().default(0),
    checkedAt: text("checked_at"),
    ...timestamps,
  },
  (t) => [index("opp_watches_ws").on(t.workspaceId, t.createdAt)],
);

/** What the company reuses in bids: certificates, insurance, policies, case studies and standard answers. */
export const companyRecords = sqliteTable(
  "company_records",
  {
    id: text("id").primaryKey(),
    workspaceId: workspaceId(),
    kind: text("kind", { enum: ["certificate", "insurance", "policy", "case_study", "answer"] }).notNull(),
    title: text("title").notNull(),
    reference: text("reference"),
    issuer: text("issuer"),
    /** YYYY-MM-DD, when it stops being valid. */
    expiresOn: text("expires_on"),
    amount: real("amount"),
    currency: text("currency"),
    /** The text itself: a case study, a standard answer, or notes. */
    body: text("body").notNull().default(""),
    keywords: text("keywords", { mode: "json" }).$type<string[]>().notNull().default([]),
    ...timestamps,
  },
  (t) => [index("company_records_ws").on(t.workspaceId, t.kind)],
);

export type ContractAwardRow = typeof contractAwards.$inferSelect;
export type SourceSyncRow = typeof sourceSync.$inferSelect;
export type OppWatchRow = typeof oppWatches.$inferSelect;
export type CompanyRecordRow = typeof companyRecords.$inferSelect;
export type OppSearchRow = typeof oppSearches.$inferSelect;
export type OppItemRow = typeof oppItems.$inferSelect;
export type OppListRow = typeof oppLists.$inferSelect;
export type OppNoteRow = typeof oppNotes.$inferSelect;
