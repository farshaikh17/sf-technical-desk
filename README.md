# SF Technical Opportunity Desk

**Bid Qualification & Commercial Intelligence Desk** for **SF Technical** — built on Cloudflare Workers + D1 and Next.js, with an evidence-backed scoring engine, public Showcase screen, manual tender intake, requirements checklists, and a built-in Model Context Protocol (MCP) server.

Every fact keeps its source evidence and verbatim quote. Unknowns stay `unknown`, conflicting sources are shown side-by-side, and every score shows its working. **The app researches and prepares only — it never submits bids or contacts suppliers.**

---

## Key Features

- **Public Showcase Screen (`/` and `/showcase`):** Zero-login demo view showing SF Technical's 4-stage pipeline, live conflict-detection spotlight, ranked engineering tenders, requirements checklist preview, and MCP capabilities.
- **Tenders & Contracts (`/opportunities/tenders`):** Search demo engineering/construction tenders or live UK notices (Find a Tender, Open Government Licence), plus **Manual Tender Intake** (`/opportunities/tenders/manual`) for offline PDFs/emails.
- **Requirements Checklist (`/opportunities/tenders/[id]/checklist`):** Track mandatory accreditations (CHAS, ISO 9001, Constructionline Gold) and deliverables, with 1-click import from tender fields.
- **Supplier Quotations, Frameworks & Site Analysis:** Compare candidates side-by-side with evidence provenance and CSV export.
- **Antigravity & Cloud MCP (`/opportunities/connect`):** Built-in Streamable HTTP MCP server (`/api/mcp` with Bearer auth, and `/api/mcp/[key]` for URL-keyed Custom Connectors) with SHA-256 hashed keys.

---

## Run Locally

Requires **Node.js 20.9+**. No external database install needed — uses Cloudflare's local D1 runtime under `.wrangler/` (gitignored).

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
   - **Deploy command:** `npx opennextjs-cloudflare deploy && npx wrangler d1 migrations apply sf-technical-desk --remote`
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

## Connect Antigravity MCP or Cloud MCP

1. Sign in to the workspace and open **MCP Connect** (`/opportunities/connect`).
2. Click **Generate MCP key** (only its SHA-256 hash is stored).
3. Copy the generated configuration for:
   - **Antigravity MCP (`mcp_config.json`):** `POST /api/mcp` with `Authorization: Bearer <key>`
   - **Claude / Cloud Custom Connector:** `https://<your-domain>/api/mcp/<key>`
