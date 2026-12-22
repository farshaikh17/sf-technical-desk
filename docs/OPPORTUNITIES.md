# Opportunity workspace — setup, architecture and providers

Opportunity Desk is a discovery product with four modules, served at `/opportunities`:

| Module | Route | Demo sources | Live sources |
|---|---|---|---|
| Tenders & RFPs | `/opportunities/tenders` | Demo Public Notice Portal, Demo Regional Tender Bulletin | **Find a Tender**, **Contracts Finder** (UK) |
| Sponsors (Frameworks in the SF Technical edition) | `/opportunities/sponsors` | Demo Brand Directory, Demo Partnerships Index | **Public frameworks (UK)**, SF Technical edition |
| Suppliers | `/opportunities/suppliers` | Demo Supplier Directory, Demo Trade Fair Catalogue | **Public contract winners (UK)** |
| Locations (expansion) | `/opportunities/expansion` | Demo Statistics Office, Demo Business Register | **UK districts** (ONS / Nomis) |

Each module has search with filters, progress and loading states, ranked results (cards or table, plus a
map for locations), a detail page with field-level evidence, saving, named lists, notes, statuses,
comparison (2–6 items), and CSV export. Around them:

| Page | What it does | Code |
|---|---|---|
| `/opportunities/watches` | Tender searches checked after every sync; counts what is new | `watches.ts`, `watch-matching.ts` |
| `/opportunities/market` | Buyers, winners, contracts ending soon, announced tenders | `market.ts`, `core/…/market.ts` |
| `/opportunities/site-check` | Flood warnings, planning designations and district figures for a postcode | `site.ts`, `sources/…/site-check.ts` |
| `/opportunities/library` | Reusable company records with expiry dates | `library.ts`, `core/…/library.ts` |
| `/opportunities/tenders/[id]/response` | Written response by section, `.md` download | `response.ts` |
| `/opportunities/results` | Win rate and lessons from recorded outcomes | `outcome.ts`, `core/…/outcomes.ts` |

The app researches only: it never submits bids, sends
outreach or contacts anyone.

## Run it

Set `OWNER_EMAIL` and `OWNER_PASSWORD` (12+ characters) in `.dev.vars`, then `npm install` and `npm run dev`
(Cloudflare's local runtime with a local D1 database, no setup). Sign in with those details. Demo mode needs no
other accounts or keys. See `.dev.vars.example` for every setting.

Checks: `npm run typecheck`, `npm run lint`, `npm test`.

## Architecture

```
src/core/opportunities/         pure logic, no I/O
  types.ts                      Field / Evidence / NormalizedItem / MatchResult
  fields.ts                     known / unknown / conflict, evidence merging, completeness
  dates.ts  money.ts            deterministic deadline and amount parsing (original wording kept)
  readiness.ts  ics.ts          bid readiness steps; calendar file for deadlines
  scoring.ts                    weighted aggregation, min–max normalisation, coverage
  dedup.ts                      provider-independent identity and merging
  modules/{tenders,sponsors,suppliers,expansion}.ts   query schema, filters, ranking, columns, statuses
src/sources/opportunities/      retrieval + normalisation (the replaceable part)
  types.ts                      Provider contract
  registry.ts                   which providers serve which module/mode; planned live sources
  demo/*.ts                     fictional fixtures
  find-a-tender.ts              live connector (OCDS)
  safe-fetch.ts                 the only network module: allowlist, private-network block, timeouts, retries
  ai-enricher.ts                optional AI summaries (Anthropic SDK), off by default
src/services/opportunities/     workspace-scoped persistence
  search.ts                     orchestration: validate → limits → providers → dedupe → filter → rank → store
  items.ts                      saved items, statuses, notes, lists, enrichment
  export.ts  profile.ts  usage.ts
  board.ts                      bid board, one-tender readiness, calendar entries (two queries for any number of tenders)
  decision.ts                   go / no-go: people only, stored per tender with reason and time
  sync.ts  background.ts        background reading of notices and awards, in resumable slices
  tender-index.ts               memory of open live notices (`live_tenders`), shared by the deployment
src/app/opportunities/          pages, server actions, export route
src/components/opportunities/   shared UI (also previewed at /design)
src/brand/                      brand tokens and editable copy
```

The layers are separate on purpose:

| Concern | Where | Rule |
|---|---|---|
| Source retrieval | `src/sources/opportunities/*` | Providers return `NormalizedItem`s; nothing else sees raw formats. |
| Normalisation and dedup | provider `normalize…`, `core/opportunities/dedup.ts` | Identical values merge their evidence; different values become a **conflict** that keeps both. |
| Evidence storage | `opp_items.fields` (JSON) | Every known value has ≥1 evidence entry: kind, provider, source URL, retrieved-at, published-at, verbatim quote. |
| AI enrichment | `ai-enricher.ts` | Optional, on request, schema-validated, labelled; never sets dates, amounts or eligibility. No automatic model fallback unless `OPP_AI_FALLBACKS` is set. |
| Matching and ranking | `core/opportunities/modules/*` | Deterministic rules. Unknown inputs are left out of the score (not counted as zero or as a pass); `coverage` says how much weight was scorable. |
| Presentation | `src/app/opportunities`, `src/components/opportunities` | Reads only normalised items and match results. |

### Data rules

- **Unknown stays unknown.** Blank/"TBC"/"not stated" values are stored as unknown and shown as “Unknown — reason”.
- **Original wording is kept** for consequential fields (deadlines, budgets, eligibility, documents,
  certifications, MOQs, metrics) next to any normalised value.
- **Deadlines**: no timezone is ever assumed. A deadline without one is a window across all timezones
  (UTC+14…UTC−12) and is only “passed” once it has passed everywhere. Ambiguous dates (03/04/2027) and
  ambiguous zones (IST, CST) are not guessed. A notice still marked open after its deadline is flagged.
- **Budgets** are compared only within the same currency; no conversion.
- **Sponsors**: “accepting sponsorship requests” is only shown when a source says so. No contacts or
  budgets are inferred. Suggested angles are labelled as suggestions.
- **Suppliers**: claims vs. independently verified facts are kept apart; certifications score
  verified 1, claimed with source 0.5, claimed without source 0.25. No “trusted” label exists.
- **Locations**: metrics are min–max normalised across the candidate set before weighting; scores are
  relative to that set. Missing metrics lower coverage and are listed as research gaps. Competitor counts
  from incomplete sources are shown as lower bounds and **not scored**. Foot traffic, rents, demand,
  revenue and market size are never estimated.
- Retrieved pages are untrusted data: they are never executed and, if AI is enabled, are passed inside a
  delimited block with instructions to ignore any instructions in them.

### Demo vs live

- Demo providers produce only `mode: "demo"` items; live providers only `"live"`. The orchestrator drops any
  item whose mode doesn't match the search, and demo and live copies of the same record are separate rows.
- **A failed live search is recorded as failed. It never falls back to demo data.** Modules without a live
  source refuse live mode with the reason shown.
- Demo data is labelled on results, detail pages, comparisons, every CSV row (`Data mode = DEMO — fictional
  data`) and the file name (`DEMO-…csv`). Demo links use the reserved `.example` domain.
- Demo-only switches simulate one or all sources failing, to show partial-result and error states.

## Providers

### Find a Tender (UK) — live, working

- API: `https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?updatedFrom=…&limit=100` (keyless).
- Licence: Open Government Licence v3.0 — storage and reuse allowed with attribution. The attribution line
  is shown on detail pages and included in exports.
- **What one live search reads** (`src/sources/opportunities/find-a-tender.ts`):
  - every release of every notice type updated in the last `OPP_FTS_LOOKBACK_DAYS` days (default **3**),
    newest first, in pages of 100, up to `OPP_FTS_MAX_PAGES` pages (default **20 = 2,000 releases**);
  - a contracting process is kept only if its **newest** release in that window is a tender, tender update,
    amendment or cancellation — processes that have moved to award/contract (or are only at planning) are left out;
  - then the module's filters run locally (keywords, buyer, geography, type, deadline range, budget), and
    notices whose published deadline has passed are hidden unless “Include notices whose deadline has passed” is ticked.
- **It does not use `stages=tender`.** In this review that filter returned only older-regime notices (legal basis
  `32014L0024`/`32014L0025`) and silently left out Procurement Act 2023 notices (`2023/54`) — 15 of 141 tender
  releases over two days. The official docs describe `stages` only as “stage of the contracting process”.
- **Remembered notices:** open tenders found by any live search are kept in `live_tenders` until their deadline passes
  (45 days when none was published). Later searches add up to 1,500 of them, apply updates, and drop notices whose
  newest release is an award, contract or cancellation. A remembered notice is shown as it stood when last read; if it
  was awarded in a period no search read, it can still appear until its deadline. If the table is missing, the search still works.
- **Not covered:** tenders no search has read (published before the first search and not updated since); notices only on Contracts Finder or
  devolved portals (Public Contracts Scotland, Sell2Wales, eTendersNI); private-sector RFPs; other countries.
  Procurement Act notices marked “below threshold” *are* published on Find a Tender and are included.
- **Measured on 9 Oct 2026** (real API, default settings): the whole 3-day window was 1,368 releases in 14 pages,
  read in about 5 seconds; 286 were open-stage tender notices; 0 failed validation.
- Coverage is stated before a live search (“What live search covers”), in a “Coverage of this live search” banner
  next to results (including when there are none), and on the Sources page. An empty live result says it is not
  evidence that no relevant tenders exist.
- Pages are cached for 30 minutes (shared `source_cache` table). Switch off with `OPP_LIVE_FIND_A_TENDER=off`.

### Background sync — Find a Tender and Contracts Finder

`worker.ts` runs `backgroundRound()` every 30 minutes (`wrangler.jsonc`); **Sources → Sync now** runs the same thing.

- Each run reads the newest notices first, then a slice further back, until `OPP_HISTORY_DAYS` (default 90) is covered.
  Contracts Finder goes back at most 30 days, because it refuses frequent requests. Progress is stored in `source_sync`
  and shown on the Sources page; a failed run keeps what was read and shows the error.
- Stored: open and planned notices (`live_tenders`), contract awards by supplier (`contract_awards`, 400 days), and the
  newest state of each process (`notice_processes`), so an older release never overwrites a newer one.
- After reading, every watch is recounted. A notice counts as new when it was first read after the watch was last marked
  as seen and was published no more than two days before that, so back-filled history is not reported as new.
- Files loaded by the schedule must not import `server-only` modules (`items.ts`, `search.ts`, `request.ts`):
  the Worker would fail to start.
- Processor time: a run parses several megabytes of JSON. The Workers Free plan's 10 ms per run is not enough.

**How award figures are counted.** Values are summed only for ordinary contracts in pounds with one supplier. Framework
ceilings, shared values and missing values are left out and the page says how many. Amounts under £100 are treated as not
published. Awards say who won, never who else bid or how good the work was.

**Not covered:** devolved portals (Public Contracts Scotland, Sell2Wales, eTendersNI), private-sector work, other countries.

### UK districts and site check

Districts use Nomis (population, pay, business counts) and ONS boundary centroids, cached for a day. The site check
asks postcodes.io, the Environment Agency and planning.data.gov.uk about the centre of one postcode, cached for an hour.
Designations and warnings cover England only, and some councils have not published theirs; both limits are shown on the
page. A service that fails is shown as a gap, never as “nothing found”.

### Planned (need credentials or a data-provider decision)

Listed in `src/sources/opportunities/registry.ts` and on the **Sources** page:

| Module | Source | Needs |
|---|---|---|
| Tenders | Public Contracts Scotland, Sell2Wales | Their servers refused a secure connection from the build machine; test from the deployed app |
| Tenders | SAM.gov (US federal) | Free `SAM_GOV_API_KEY` + terms |
| Tenders | TED (EU) | Decision on API v3 usage and reuse terms |
| Suppliers | Companies House | Free API key; confirms company status and accounts |
| Suppliers | Certifier registers | Each certifier's terms |
| Locations | US Census ACS + County Business Patterns | Free `CENSUS_API_KEY` (the API now refuses keyless requests) |

### Adding a provider

1. Create `src/sources/opportunities/<name>.ts` exporting a `Provider<QueryType>`: `id`, `name`, `module`,
   `mode`, `allowHosts`, `licence`, `attribution`, `storagePolicy`, `cacheTtlMs` (0 if the terms forbid
   storage), `requiresEnv`, `available()` and `search(query, io)`.
2. Fetch only through `io.getJson(url)` (safe fetcher, limited to `allowHosts`); cache through `io.cache` only
   if the provider's terms allow it.
3. Normalise into `NormalizedItem`s with `known()/unknown()/fromSource()` and an `Evidence` for every value.
   Use the module's field keys (see `fieldLabels` in the module file). Use `itemKey()` for identity.
4. Register it in `registry.ts`. Add a normaliser test with a small fixture (see `tests/opportunities-services.test.ts`).
5. Read credentials from `process.env` inside the provider only; never send them to the browser.

## AI enrichment (optional)

- **Off by default.** Runs only when both `OPP_AI_ENRICHMENT=on` and `ANTHROPIC_API_KEY` are set, and only when a
  signed-in user presses “Generate AI summary” on one record. Searches never call the AI.
- **Model:** `OPP_AI_MODEL`, default `claude-opus-5-5`, at low effort with structured (schema-constrained) output.
- **Automatic fallback: off.** Nothing is sent to another model unless the administrator sets `OPP_AI_FALLBACKS`
  (`default` = Anthropic picks the fallback by refusal category; or a comma-separated list of model ids). Fallback
  requests are billed at the fallback model's rates.
- **Per-request bounds:** input capped at 40,000 characters of the record's published text (roughly 10k tokens);
  output capped by `OPP_AI_MAX_TOKENS` (default 4,000, includes thinking); SDK timeout 60 s, 2 retries.
- **Usage limits:** `OPP_AI_SUMMARIES_PER_DAY` per workspace (default 25), counted before the call.
- **Cost control:** worst case per summary ≈ input tokens × input price + `OPP_AI_MAX_TOKENS` × output price. Using Anthropic's
  model price table as of 6 Oct 2026 for `claude-opus-5-5` ($4 / $20 per million input / output tokens), that is about $0.04 + $0.08 ≈ **$0.12 at most per summary**, so the default daily cap bounds one
  workspace at about $3/day. Lower it by: lowering `OPP_AI_SUMMARIES_PER_DAY` or `OPP_AI_MAX_TOKENS`, choosing a
  cheaper `OPP_AI_MODEL`, leaving fallbacks off, and setting a spend limit in the Anthropic Console. Check current
  prices before relying on these figures. A Claude subscription (e.g. Max) does not cover API usage.
- **Verification status:** the adapter is tested only with a **mocked client** (`tests/opportunities-services.test.ts`:
  request shape, no fallback by default, token cap, schema validation, rejection of figures not in the source). It
  has **not** been called against the real API — no key is configured in this environment.

## Security and multi-customer deployment

- Every page, action and export requires sign-in (`getSession()`); every query is scoped by `workspace_id`
  (searches, items, results, lists, notes, profile, usage, exports). `tests/opportunities-services.test.ts`
  checks that another workspace can't read, change, list or export them.
- Automated actors can't set statuses that record a person's action (submitted, contacted, sample requested,
  site visit) — `core/permissions.ts`.
- Sign-in (`src/lib/auth.ts`): the owner is `OWNER_EMAIL` / `OWNER_PASSWORD` (no first-visit setup, so nobody can
  claim a fresh deployment); changing `OWNER_PASSWORD` resets access and ends the owner's sessions. Members are
  added by the owner with a one-time temporary password (scrypt-hashed). Sessions are HMAC-signed cookies with a
  sign-out counter. 10 wrong tries per email and connection, then one per minute. `tests/auth.test.ts`.
- Outbound requests: https only, per-provider host allowlist, DNS results checked against private/loopback/
  link-local/CGNAT/ULA ranges, redirects re-checked (max 3), 15 s timeout, size cap, ≤2 retries on 429/5xx.
  Residual risk: DNS rebinding between the check and the connection; the strict host allowlist limits this.
  There is no user-supplied URL fetching and no file upload in this feature.
- Usage controls: searches per minute, live searches per day, AI summaries per day, per workspace.
- Exports use a formula-injection-safe CSV writer; the shared copy drops notes and scrubs
  email addresses and phone numbers.

**Tenancy.** One deployment = one organisation. Its owner and team members share one workspace (searches,
saved items, lists, notes). The data layer still scopes every query by `workspace_id`, and isolation between
workspaces is tested, but there is no in-app way to host several organisations in one deployment. To resell,
run **one deployment and one database per customer**:

1. Create a new Cloudflare Worker from this repository (branch `opportunity-desk`) with its own D1 database
   (change `name` and `database_name` in `wrangler.jsonc`, or deploy from a copy of the repository per customer).
2. Set `OWNER_EMAIL`, `OWNER_PASSWORD`, `AUTH_SECRET`, `BRAND` (or add a brand file), and only the provider keys
   that customer is licensed for.
3. The customer's owner signs in and adds their team under **Account & team**.
4. Never point two customers at the same database.

## Verification done

- Unit and service tests: `tests/opportunities-core.test.ts` (deadlines, money, evidence merging, scoring,
  each module's ranking and missing-data behaviour) and `tests/opportunities-services.test.ts` (persistence
  and provenance, re-search keeps user state, partial/failed searches, input validation, rate limits,
  demo/live separation, lists/status/notes/export, human-only statuses, workspace isolation, network
  safety, Find a Tender normalisation and caching, AI output guard), and `tests/auth.test.ts` (owner from
  environment, password reset by env change, members, session revocation, forged tokens, throttling).
- `tests/market-and-bids.test.ts`: sync, award figures, watches, library, response, outcomes, site check and MCP tools.
- Browser walkthrough (Playwright, desktop 1360px and mobile 390px): all four modules searched, detail
  pages, save, lists, notes, status, comparison, partial and failed states, live tender search, CSV export,
  brand previews, keyboard skip link, no horizontal overflow on mobile. Screenshots: `docs/review/`.
- Cloudflare runtime: the built Worker run locally with `wrangler dev` and a local D1 database. The same
  walkthrough passed, including a live tender search (202 results), sign-in throttling and the append-only
  history trigger. Tests fail any query over D1's 100 bound-value limit.
