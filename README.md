# SF Technical Opportunity Desk

**Bid Qualification & Commercial Intelligence Desk** for **SF Technical** — built on Cloudflare Workers + D1 and Next.js, with an evidence-backed scoring engine, public Showcase screen, manual tender intake, requirements checklists, and a built-in Model Context Protocol (MCP) server.

Every fact keeps its source evidence and verbatim quote. Unknowns stay `unknown`, conflicting sources are shown side-by-side, and every score shows its working. **The app researches and prepares only — it never submits bids or contacts suppliers.**

---

## Key Features

- **Public Showcase Screen (`/` and `/showcase`):** What the desk does, shown on fictional demo tenders without signing in.
- **Bid board (`/opportunities/board`):** Every saved tender by stage, soonest deadline first, with four readiness steps (go/no-go, requirements, documents, pricing) and the next action. Deadlines download as a calendar file (`.ics`).
- **Go/no-go and bid summary (`/opportunities/tenders/[id]/summary`):** Record the decision and the reason, and print or save a summary for sign-off. Only a person can record a decision.
- **Tenders (`/opportunities/tenders`):** Search demo engineering/construction tenders or live UK notices (Find a Tender, Open Government Licence). Open notices found by earlier searches are remembered until they close. Offline PDFs/emails go in through **Manual Tender Intake** (`/opportunities/tenders/manual`).
- **Requirements Checklist (`/opportunities/tenders/[id]/checklist`):** Track mandatory accreditations (CHAS, ISO 9001, Constructionline Gold) and deliverables, with 1-click import from tender fields.
- **New matches (`/opportunities/watches`):** Watch a tender search and see only notices that are new since you last looked.
- **Suppliers and Frameworks:** Firms that won public contracts for a kind of work, and frameworks that are planned, open or awarded, from published notices.
- **Market (`/opportunities/market`):** Who buys and who wins, typical values and bid numbers, contracts ending soon and announced tenders. Each live tender also shows how its buyer has bought before.
- **Areas and site check (`/opportunities/expansion`, `/opportunities/site-check`):** Compare UK districts on ONS figures; check one postcode for flood warnings and planning designations (England).
- **Company library (`/opportunities/library`):** Certificates, insurance, policies, case studies and answers with expiry reminders, offered as checklist evidence and response text.
- **Written response (`/opportunities/tenders/[id]/response`):** Draft each section against its word limit, then print or download it.
- **Bid results (`/opportunities/results`):** Win rate, reasons and lessons from the outcomes people record.
- **Antigravity & Cloud MCP (`/opportunities/connect`):** Built-in Streamable HTTP MCP server (`/api/mcp` with Bearer auth, and `/api/mcp/[key]` for URL-keyed Custom Connectors) with SHA-256 hashed keys.

---

## Run Locally

Requires **Node.js 20.12+**. No external database install needed — uses Cloudflare's local D1 runtime under `.wrangler/` (gitignored).

```bash
cp .dev.vars.example .dev.vars   # set OWNER_EMAIL, OWNER_PASSWORD (12+ chars), BRAND=sf-technical
npm install
npm run dev                      # applies local D1 migrations and starts http://localhost:3000
```

- Open `http://localhost:3000` to see the public **SF Technical Showcase**.
- Click **Sign in** and use the `OWNER_EMAIL` / `OWNER_PASSWORD` from `.dev.vars` to enter the workspace.

Checks:
```bash
npm run typecheck
npm run lint
npm test
npm run build
```

---

## Deploy to Cloudflare Workers + D1

Configured in `wrangler.jsonc` (`name: "sf-technical-desk"`, `BRAND: "sf-technical"`).

1. Create a D1 database (once):
   ```bash
   npx wrangler d1 create sf-technical-desk
   ```
   Copy the returned `database_id` into `wrangler.jsonc`.
2. **From Cloudflare Dashboard (Workers & Pages → Create → Import a repository):**
   - **Build command:** `npx opennextjs-cloudflare build`
   - **Deploy command:** `npx wrangler d1 migrations apply sf-technical-desk --remote && npx opennextjs-cloudflare deploy` (migrations first, so new code never runs against an old database)
   - **Variables & Secrets:** add secrets `OWNER_EMAIL`, `OWNER_PASSWORD` (12+ chars), and `AUTH_SECRET` (long random string).
3. Or deploy from a Linux/macOS/WSL terminal:
   ```bash
   npx wrangler login
   npm run deploy
   npx wrangler secret put OWNER_EMAIL
   npx wrangler secret put OWNER_PASSWORD
   npx wrangler secret put AUTH_SECRET
   ```

> Note: `@opennextjs/cloudflare build` creates symlinks during bundling; run it on Linux/WSL or Cloudflare's Workers Build CI (on Windows without Developer Mode, `next build` works natively while `opennextjs-cloudflare build` requires symlink permissions).

---

### Background sync

`worker.ts` wraps the built site and adds a schedule (`triggers.crons` in `wrangler.jsonc`, every 30 minutes) that reads
new public notices and works back through 90 days (`OPP_HISTORY_DAYS`). Suppliers, Frameworks, Market and New matches are
empty until it has run; **Sources → Sync now** starts it by hand.

Reading and storing several hundred notices takes far more processor time than the 10 ms per run that the Workers Free plan
allows, so plan on the Workers Paid plan. The site itself works without the schedule.

---

## Connect Antigravity MCP or Cloud MCP

1. Sign in to the workspace and open **MCP Connect** (`/opportunities/connect`).
2. Click **Generate MCP key** (only its SHA-256 hash is stored).
3. Copy the generated configuration for:
   - **Antigravity MCP (`mcp_config.json`):** `POST /api/mcp` with `Authorization: Bearer <key>`
   - **Claude / Cloud Custom Connector:** `https://<your-domain>/api/mcp/<key>`
