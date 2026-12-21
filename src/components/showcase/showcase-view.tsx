/**
 * Public Show-Off / Showcase screen for SF Technical Opportunity Desk.
 * Runs entirely on deterministic demo data (no DB writes, no login required, no paid APIs)
 * so the owner can demonstrate the product to clients, partners, or team members immediately.
 */
import Link from "next/link";
import { activeBrand } from "@/brand/brands";
import { dedupe } from "@/core/opportunities/dedup";
import { valueOf } from "@/core/opportunities/fields";
import type { CompanyProfile } from "@/core/opportunities/module";
import { tenderQuery, tenders } from "@/core/opportunities/modules/tenders";
import type { NormalizedItem } from "@/core/opportunities/types";
import { sfTechnicalRegionalBulletin, sfTechnicalTenderPortal } from "@/sources/opportunities/demo/sf-technical-tenders";
import type { ProviderIO } from "@/sources/opportunities/types";

const SHOWCASE_PROFILE: CompanyProfile = {
  companyName: "SF Technical Ltd",
  description: "Multi-disciplinary civil, structural, drainage, and M&E engineering consultancy and contractor.",
  services: ["Civil engineering", "Structural engineering", "Drainage", "M&E maintenance", "Groundworks"],
  categories: ["Civil engineering", "Structural engineering", "Drainage", "Bridges", "Refurbishment"],
  regions: ["United Kingdom", "Granfield", "Northvale", "Castleford"],
  certifications: ["ISO 9001", "ISO 14001", "CHAS", "Constructionline Gold"],
  minContractValue: 40000,
  maxContractValue: 4000000,
  currency: "GBP",
  minPrepDays: 14,
};

const NOOP_IO: ProviderIO = {
  now: new Date(),
  getJson: async () => ({}),
  cache: { get: async () => null, set: async () => {} },
};

function scoreBadgeTone(score: number | null): string {
  if (score === null) return "unknown";
  if (score >= 70) return "ready";
  if (score >= 45) return "hold";
  return "archive";
}

export async function ShowcaseView({ signedIn }: { signedIn: boolean }) {
  const brand = activeBrand();
  const q = tenderQuery.parse({ mode: "demo" });
  const [p1, p2] = await Promise.all([
    sfTechnicalTenderPortal.search(q, NOOP_IO),
    sfTechnicalRegionalBulletin.search(q, NOOP_IO),
  ]);

  const merged = dedupe([...p1.items, ...p2.items]);
  const rankCtx = { profile: SHOWCASE_PROFILE, now: NOOP_IO.now };
  const kept = merged.filter((it) => tenders.keep(it, q, rankCtx));
  const matches = tenders.rank(kept, q, rankCtx);

  const ranked = kept
    .map((item, idx) => ({ item, match: matches[idx] }))
    .sort((a, b) => (b.match.score ?? -1) - (a.match.score ?? -1));

  const conflictItem = ranked.find((r) =>
    Object.values(r.item.fields).some((f) => f.state === "conflict")
  );
  const topTenders = ranked.slice(0, 4);

  const sampleChecklist = [
    { label: "CHAS accreditation or equivalent SSIP certification", done: true },
    { label: "ISO 9001 quality management certification", done: true },
    { label: "Constructionline Gold membership", done: true },
    { label: "Bill of Quantities — carriageway (BOQ-L1)", done: false },
    { label: "Bill of Quantities — drainage (BOQ-L2)", done: false },
  ];

  return (
    <div style={{ display: "grid", gap: "1.75rem" }}>
      {/* ── Hero Section ── */}
      <section
        className="card"
        style={{
          borderTop: "4px solid var(--accent)",
          padding: "2rem",
          background: "var(--surface)",
        }}
      >
        <div className="row" style={{ gap: ".75rem", marginBottom: ".75rem" }}>
          <span
            style={{
              display: "inline-grid",
              placeItems: "center",
              width: "2.6rem",
              height: "2.6rem",
              borderRadius: "var(--radius)",
              background: "var(--accent)",
              color: "var(--accent-text)",
              fontWeight: 800,
              fontFamily: "var(--font-heading)",
              fontSize: "1.1rem",
            }}
          >
            {brand.logoMark}
          </span>
          <div>
            <div className="muted small" style={{ textTransform: "uppercase", letterSpacing: ".06em", fontWeight: 700 }}>
              {brand.appName} · Live Product Showcase
            </div>
            <h1 style={{ margin: 0 }}>{brand.productName}</h1>
          </div>
        </div>

        <p className="intro" style={{ maxWidth: "70ch", marginBottom: "1rem" }}>
          Your firm&apos;s private <strong>Bid Qualification &amp; Commercial Intelligence Desk</strong>.
          Centralize public tenders and offline RFPs, catch conflicting client specifications before
          estimating, and extract mandatory compliance checklists — with zero AI hallucination.
        </p>

        <div className="row" style={{ gap: ".5rem", marginBottom: "1.25rem" }}>
          <span className="badge ready">Evidence-Backed Provenance</span>
          <span className="badge checking">Zero-Hallucination Scoring</span>
          <span className="badge hold">Conflict Detection</span>
          <span className="badge">Antigravity &amp; Claude MCP Ready</span>
          <span className="badge">Cloudflare Workers + D1</span>
        </div>

        <div className="row" style={{ gap: ".75rem" }}>
          <Link href={signedIn ? "/opportunities" : "/login"} className="button primary big">
            {signedIn ? "Open Live Workspace →" : "Sign In to Workspace →"}
          </Link>
          <Link href="/design" className="button">
            View Design System
          </Link>
          {signedIn && (
            <Link href="/opportunities/connect" className="button">
              MCP Connect Setup
            </Link>
          )}
        </div>
      </section>

      {/* ── 4-Stage Pipeline ── */}
      <section>
        <h2 style={{ marginTop: 0 }}>How SF Technical Opportunity Desk Works</h2>
        <div className="tiles">
          <div className="tile checking">
            <div className="t">1. Multi-Channel Inflow</div>
            <div className="d">
              Monitors public portals (Find a Tender UK + engineering bulletins) and logs offline
              emails/PDFs via Manual Intake.
            </div>
          </div>
          <div className="tile hold">
            <div className="t">2. Evidence &amp; Conflict Engine</div>
            <div className="d">
              Keeps verbatim issuer quotes, dates, and URLs. Never guesses missing budgets (<em>Unknown</em>{" "}
              stays <em>Unknown</em>) and flags source disagreements.
            </div>
          </div>
          <div className="tile ready">
            <div className="t">3. Deterministic Bid-Fit Score</div>
            <div className="d">
              Scores tenders mathematically against SF Technical&apos;s services, regions, contract
              values, and certifications — showing exact coverage %.
            </div>
          </div>
          <div className="tile review">
            <div className="t">4. Compliance Checklist &amp; MCP</div>
            <div className="d">
              Extracts mandatory accreditations (CHAS, ISO 9001, BD63/17) into trackable checklists
              and exposes read/note tools via MCP.
            </div>
          </div>
        </div>
      </section>

      {/* ── Conflict Detection Spotlight ── */}
      {conflictItem && (
        <section className="card" style={{ borderLeft: "5px solid var(--warn)" }}>
          <div className="spread">
            <div>
              <span className="badge hold">Live Demo: Conflict Detection</span>
              <h2 style={{ margin: ".4rem 0 .2rem" }}>{conflictItem.item.title}</h2>
              <p className="muted small" style={{ margin: 0 }}>
                Notice Reference: <code>{String(valueOf(conflictItem.item.fields.reference) ?? "")}</code> ·{" "}
                {conflictItem.item.subtitle}
              </p>
            </div>
            <span className={`pill ${scoreBadgeTone(conflictItem.match.score)}`}>
              {conflictItem.match.score ?? "—"}% Fit · {Math.round(conflictItem.match.coverage * 100)}% Coverage
            </span>
          </div>

          <div className="note" style={{ marginTop: "1rem" }}>
            <strong>Why this matters commercially:</strong> Two procurement portals republished the same
            tender with different estimated budgets. Instead of silently picking one, SF Technical
            surfaces both figures side-by-side with their source evidence:
            <ul style={{ margin: ".5rem 0 0", paddingLeft: "1.2rem" }}>
              <li>
                <strong>SF Technical Tender Portal (Demo):</strong>{" "}
                {conflictItem.item.fields.budget?.raw ?? "£420,000 – £540,000"}
              </li>
              {conflictItem.item.fields.budget?.alternatives?.map((alt, i) => (
                <li key={i}>
                  <strong>{alt.evidence[0]?.provider ?? "Secondary Portal"}:</strong> {alt.raw}
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* ── Live Ranked Engineering Tenders Preview ── */}
      <section>
        <div className="spread" style={{ alignItems: "center", marginBottom: ".75rem" }}>
          <div>
            <h2 style={{ margin: 0 }}>Live Demo Output: Ranked Engineering Tenders</h2>
            <p className="muted small" style={{ margin: ".2rem 0 0" }}>
              Scored in real time against sample profile: <em>{SHOWCASE_PROFILE.services.join(", ")}</em> ({SHOWCASE_PROFILE.certifications.join(", ")}).
            </p>
          </div>
          <span className="badge">◆ Demo Data (Fictional)</span>
        </div>

        <div className="grid cols-2">
          {topTenders.map(({ item, match }) => (
            <TenderPreviewCard key={item.key} item={item} score={match.score} coverage={match.coverage} reasons={match.reasons} flags={match.flags} />
          ))}
        </div>
      </section>

      {/* ── End-to-End Bid Workspace Preview ── */}
      <section>
        <h2 style={{ marginTop: 0 }}>Inside Every Tender: Full Bid Preparation Workflow</h2>
        <div className="tiles">
          <div className="tile checking">
            <div className="t">Requirements Checklist</div>
            <div className="d">
              Mark every eligibility clause <strong>Met / Missing / Pending / N/A</strong> with certificate IDs and evidence notes.
            </div>
          </div>
          <div className="tile hold">
            <div className="t">Tender Pack Documents</div>
            <div className="d">
              Register ITTs, drawings, BOQs, and addenda with revision tracking and 1-click import from the notice.
            </div>
          </div>
          <div className="tile ready">
            <div className="t">BOQ &amp; Deterministic Costing</div>
            <div className="d">
              Line-item quantities, CSV import/export, prelims, risk contingency, overheads, and markup — flagging unpriced items loudly.
            </div>
          </div>
          <div className="tile review">
            <div className="t">Supplier Quotations</div>
            <div className="d">
              Compare subcontractor quotes in the same currency, highlight the lowest valid bid, and apply winning rates straight to your BOQ.
            </div>
          </div>
        </div>
      </section>

      {/* ── Checklist & MCP Preview ── */}
      <section className="grid cols-2">
        <div className="card">
          <h3>Evidence-Backed Requirements Checklist</h3>
          <p className="muted small">
            One click imports eligibility &amp; document criteria from any tender notice into a
            trackable bid readiness checklist:
          </p>
          <ul className="plain">
            {sampleChecklist.map((c) => (
              <li key={c.label} className="row" style={{ gap: ".6rem" }}>
                <span className={`icon ${c.done ? "pass" : "unknown"}`}>{c.done ? "✓" : "○"}</span>
                <span style={{ textDecoration: c.done ? "line-through" : "none", color: c.done ? "var(--muted)" : "inherit" }}>
                  {c.label}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="card">
          <h3>Antigravity &amp; Claude MCP Ready</h3>
          <p className="muted small">
            Connect AI assistants directly to your SF Technical workspace over Model Context Protocol
            (MCP) without giving them permission to submit bids or contact suppliers:
          </p>
          <ul className="plain small">
            <li>
              <code>sf_search_tenders</code> — Search demo or live UK notices with filters
            </li>
            <li>
              <code>sf_create_manual_tender</code> — Log offline emails/PDFs into the workspace
            </li>
            <li>
              <code>sf_get_tender_detail</code> — Inspect evidence, conflicts, checklist, docs &amp; BOQ
            </li>
            <li>
              <code>sf_get_boq_costing</code> — Read deterministic costing rollups &amp; unpriced warnings
            </li>
            <li>
              <code>sf_add_checklist_item</code> &amp; <code>sf_add_tender_note</code> — Update bid readiness safely
            </li>
          </ul>
          <p className="small" style={{ marginTop: ".75rem" }}>
            <Link href={signedIn ? "/opportunities/connect" : "/login"}>
              {signedIn ? "Get your MCP connection config →" : "Sign in to generate your MCP key →"}
            </Link>
          </p>
        </div>
      </section>
    </div>
  );
}

function TenderPreviewCard({
  item,
  score,
  coverage,
  reasons,
  flags,
}: {
  item: NormalizedItem;
  score: number | null;
  coverage: number;
  reasons: string[];
  flags: string[];
}) {
  const budget = item.fields.budget?.raw ?? "Unknown (not published)";
  const deadline = item.fields.deadline?.raw ?? "Unknown";
  const ref = String(valueOf(item.fields.reference) ?? "");

  return (
    <article className="card" style={{ display: "flex", flexDirection: "column", gap: ".6rem" }}>
      <div className="spread" style={{ gap: ".5rem" }}>
        <span className="mono muted">{ref}</span>
        <span className={`badge ${scoreBadgeTone(score)}`}>
          {score ?? "—"}% Fit · {Math.round(coverage * 100)}% cov
        </span>
      </div>
      <h3 style={{ margin: 0 }}>{item.title}</h3>
      <div className="muted small">{item.subtitle}</div>
      <dl className="kv small">
        <dt>Budget</dt>
        <dd>{budget}</dd>
        <dt>Deadline</dt>
        <dd>{deadline}</dd>
      </dl>
      {reasons.length > 0 && (
        <div className="small" style={{ color: "var(--ok)" }}>
          ✓ {reasons[0]}
        </div>
      )}
      {flags.length > 0 && (
        <div className="small" style={{ color: "var(--warn)" }}>
          ⚠ {flags[0]}
        </div>
      )}
    </article>
  );
}
