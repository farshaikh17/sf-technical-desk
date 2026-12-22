/**
 * Public Show-Off / Showcase screen for SF Technical Opportunity Desk.
 * Runs entirely on deterministic demo data (no DB writes, no login required, no paid APIs)
 * so the owner can show the product to clients, partners or team members.
 */
import Link from "next/link";
import { activeBrand } from "@/brand/brands";
import { dedupe } from "@/core/opportunities/dedup";
import { valueOf } from "@/core/opportunities/fields";
import type { CompanyProfile } from "@/core/opportunities/module";
import { tenderQuery, tenders } from "@/core/opportunities/modules/tenders";
import type { Field, MatchResult, NormalizedItem } from "@/core/opportunities/types";
import { sfTechnicalRegionalBulletin, sfTechnicalTenderPortal } from "@/sources/opportunities/demo/sf-technical-tenders";
import { providerInfo } from "@/sources/opportunities/registry";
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

/** Demo sources read nothing from the network; `now` is per request so deadlines stay right. */
const demoIo = (): ProviderIO => ({
  now: new Date(),
  getJson: async () => ({}),
  cache: { get: async () => null, set: async () => {} },
});

const fitLabel = (m: MatchResult) => (m.score === null ? "Not scored" : `Fit ${m.score}/100 · ${Math.round(m.coverage * 100)}% data`);

/** Every value a field was published with, each with the names of the sources that said so. */
function statedBy(field: Field | undefined): { value: string; sources: string }[] {
  return (field?.alternatives ?? []).map((a) => ({
    value: a.raw ?? "Unknown",
    sources: [...new Set(a.evidence.map((e) => providerInfo(e.provider)?.name ?? e.provider))].join(", "),
  }));
}

function scoreBadgeTone(score: number | null): string {
  if (score === null) return "unknown";
  if (score >= 70) return "ready";
  if (score >= 45) return "hold";
  return "archive";
}

export async function ShowcaseView({ signedIn }: { signedIn: boolean }) {
  const brand = activeBrand();
  const io = demoIo();
  const q = tenderQuery.parse({ mode: "demo" });
  const [p1, p2] = await Promise.all([
    sfTechnicalTenderPortal.search(q, io),
    sfTechnicalRegionalBulletin.search(q, io),
  ]);

  const merged = dedupe([...p1.items, ...p2.items]);
  const rankCtx = { profile: SHOWCASE_PROFILE, now: io.now };
  const kept = merged.filter((it) => tenders.keep(it, q, rankCtx));
  const matches = tenders.rank(kept, q, rankCtx);

  const ranked = kept
    .map((item, idx) => ({ item, match: matches[idx] }))
    .sort((a, b) => (b.match.score ?? -1) - (a.match.score ?? -1));

  const conflictItem = ranked.find((r) =>
    r.item.fields.budget?.state === "conflict"
  );
  const topTenders = ranked.slice(0, 6);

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
              {brand.appName} · Showcase
            </div>
            <h1 style={{ margin: 0 }}>{brand.productName}</h1>
          </div>
        </div>

        <p className="intro" style={{ maxWidth: "70ch", marginBottom: "1rem" }}>
          Find engineering tenders, decide which are worth bidding for, and get each bid ready on time.
          Every fact links to its source, and anything a notice leaves out is shown as unknown.
        </p>

        <div className="row" style={{ gap: ".5rem", marginBottom: "1.25rem" }}>
          <span className="badge ready">Every fact sourced</span>
          <span className="badge checking">Scores show their working</span>
          <span className="badge hold">Conflicts flagged</span>
          <span className="badge">Connects to AI assistants</span>
        </div>

        <div className="row" style={{ gap: ".75rem" }}>
          <Link href={signedIn ? "/opportunities" : "/login"} className="button primary big">
            {signedIn ? "Open workspace" : "Sign in"}
          </Link>
          {signedIn && (
            <Link href="/opportunities/connect" className="button">
              Connect an AI assistant
            </Link>
          )}
        </div>
      </section>

      {/* ── 4-Stage Pipeline ── */}
      <section>
        <h2 style={{ marginTop: 0 }}>From notice to submitted bid</h2>
        <div className="tiles">
          <div className="tile checking">
            <div className="t">1. Find</div>
            <div className="d">Watch UK public notices for your kind of work, or log a tender that arrived by email or PDF.</div>
          </div>
          <div className="tile hold">
            <div className="t">2. Check</div>
            <div className="d">See the issuer&apos;s own wording beside every fact. Missing budgets stay unknown, and sources that disagree are both shown.</div>
          </div>
          <div className="tile ready">
            <div className="t">3. Decide</div>
            <div className="d">Each tender is scored against your services, regions, contract range and certifications. Your team records the go or no-go.</div>
          </div>
          <div className="tile review">
            <div className="t">4. Prepare</div>
            <div className="d">Requirements, documents, pricing, quotes and the written response in one place, with the next action on the bid board.</div>
          </div>
        </div>
      </section>

      {/* ── Conflict Detection Spotlight ── */}
      {conflictItem && (
        <section className="card" style={{ borderLeft: "5px solid var(--warn)" }}>
          <div className="spread">
            <div>
              <span className="badge hold">Demo: sources disagree</span>
              <h2 style={{ margin: ".4rem 0 .2rem" }}>{conflictItem.item.title}</h2>
              <p className="muted small" style={{ margin: 0 }}>
                Notice Reference: <code>{String(valueOf(conflictItem.item.fields.reference) ?? "")}</code> ·{" "}
                {conflictItem.item.subtitle}
              </p>
            </div>
            <span className={`pill ${scoreBadgeTone(conflictItem.match.score)}`}>
              {fitLabel(conflictItem.match)}
            </span>
          </div>

          <div className="note" style={{ marginTop: "1rem" }}>
            <strong>Two sources published different budgets for this tender.</strong> Both are kept, so you can ask the
            buyer before you price it:
            <ul style={{ margin: ".5rem 0 0", paddingLeft: "1.2rem" }}>
              {statedBy(conflictItem.item.fields.budget).map((a) => (
                <li key={a.value}>
                  <strong>{a.value}</strong> ({a.sources})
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
            <h2 style={{ margin: 0 }}>Tenders ranked by fit</h2>
            <p className="muted small" style={{ margin: ".2rem 0 0" }}>
              Scored against a sample company: {SHOWCASE_PROFILE.services.join(", ")}.
            </p>
          </div>
          <span className="badge">◆ Demo data, fictional</span>
        </div>

        <div className="grid cols-2">
          {topTenders.map(({ item, match }) => (
            <TenderPreviewCard key={item.key} item={item} match={match} />
          ))}
        </div>
      </section>

      {/* ── End-to-End Bid Workspace Preview ── */}
      <section>
        <h2 style={{ marginTop: 0 }}>Inside every tender</h2>
        <div className="tiles">
          <div className="tile checking">
            <div className="t">Requirements</div>
            <div className="d">
              Mark each requirement met, missing, pending or not applicable, with the certificate or note that proves it.
            </div>
          </div>
          <div className="tile hold">
            <div className="t">Tender documents</div>
            <div className="d">
              Track ITTs, drawings and addenda by revision, from needed to ready. Documents named in the notice import in one click.
            </div>
          </div>
          <div className="tile ready">
            <div className="t">BOQ and costing</div>
            <div className="d">
              Price each line, then add prelims, risk, overheads and margin. Unpriced lines are always called out.
            </div>
          </div>
          <div className="tile review">
            <div className="t">Supplier quotes</div>
            <div className="d">
              Compare quotes in the same currency and apply the chosen rate to your BOQ.
            </div>
          </div>
        </div>
      </section>

      <section>
        <h2 style={{ marginTop: 0 }}>Around every bid</h2>
        <div className="tiles">
          <div className="tile checking">
            <div className="t">Market</div>
            <div className="d">See who buys your kind of work, who wins it, and which contracts end soon, from published awards.</div>
          </div>
          <div className="tile hold">
            <div className="t">Suppliers and frameworks</div>
            <div className="d">Find firms by the public contracts they have won, and frameworks you could still join.</div>
          </div>
          <div className="tile ready">
            <div className="t">Company library</div>
            <div className="d">Keep certificates, insurance and case studies once, and use them as evidence in every bid.</div>
          </div>
          <div className="tile review">
            <div className="t">Bid results</div>
            <div className="d">Record what you won and lost, and why, to see your win rate and what to change.</div>
          </div>
        </div>
      </section>

      {/* ── Checklist & MCP Preview ── */}
      <section className="grid cols-2">
        <div className="card">
          <h3>Requirements checklist</h3>
          <p className="muted small">
            Import the eligibility and document requirements from a notice, then work through them:
          </p>
          <ul className="plain">
            {sampleChecklist.map((c) => (
              <li key={c.label} className="row" style={{ gap: ".6rem", flexWrap: "nowrap" }}>
                <span className={`icon ${c.done ? "pass" : "unknown"}`}>{c.done ? "✓" : "○"}</span>
                <span style={{ textDecoration: c.done ? "line-through" : "none", color: c.done ? "var(--muted)" : "inherit" }}>
                  {c.label}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="card">
          <h3>Works with AI assistants</h3>
          <p className="muted small">
            Connect Claude, Antigravity or another assistant over MCP. It can read and add notes, but it
            can&apos;t decide to bid, submit a bid or contact anyone:
          </p>
          <ul className="plain small">
            <li>
              <code>sf_search_tenders</code>: Search demo or live UK notices with filters
            </li>
            <li>
              <code>sf_create_manual_tender</code>: Log offline emails/PDFs into the workspace
            </li>
            <li>
              <code>sf_get_tender_detail</code>: Inspect evidence, conflicts, checklist, docs &amp; BOQ
            </li>
            <li>
              <code>sf_get_bid_board</code>: See every saved tender with its deadline and next action
            </li>
            <li>
              <code>sf_get_boq_costing</code>: Read costing totals and unpriced lines
            </li>
            <li>
              <code>sf_add_checklist_item</code> &amp; <code>sf_add_tender_note</code>: Update bid readiness safely
            </li>
          </ul>
          <p className="small" style={{ marginTop: ".75rem" }}>
            <Link href={signedIn ? "/opportunities/connect" : "/login"}>
              {signedIn ? "Get your connection settings" : "Sign in to create a connection key"}
            </Link>
          </p>
        </div>
      </section>
    </div>
  );
}

function TenderPreviewCard({ item, match }: { item: NormalizedItem; match: MatchResult }) {
  const { score, reasons, flags } = match;
  const text = (key: string) => tenders.columns.find((c) => c.key === key)?.text(item) ?? "Unknown";
  const budget = text("budget");
  const deadline = text("deadline");
  const ref = String(valueOf(item.fields.reference) ?? "");

  return (
    <article className="card" style={{ display: "flex", flexDirection: "column", gap: ".6rem" }}>
      <div className="spread" style={{ gap: ".5rem" }}>
        <span className="mono muted">{ref}</span>
        <span className={`badge ${scoreBadgeTone(score)}`}>
          {fitLabel(match)}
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
