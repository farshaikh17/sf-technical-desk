/**
 * MCP Connect page — manage Antigravity MCP and Cloud/Claude MCP connector keys.
 */
import { fmtWhen } from "@/components/format";
import { Banner } from "@/components/opportunities/ui";
import { getMcpKeyStatus } from "@/services/opportunities/mcp";
import { getCtx } from "@/services/request";
import { McpKeyControls } from "./client";

export const dynamic = "force-dynamic";

export default async function ConnectPage() {
  const ctx = await getCtx();
  const status = await getMcpKeyStatus(ctx);

  return (
    <div style={{ maxWidth: "820px", display: "grid", gap: "1.25rem" }}>
      <div className="op-head">
        <div>
          <h1>MCP Connect</h1>
          <p className="intro" style={{ marginBottom: 0 }}>
            Connect Antigravity MCP or a Cloud MCP client (such as Claude Custom Connectors) to read
            tenders, inspect evidence conflicts, and add checklist items or estimator notes.
          </p>
        </div>
      </div>

      <Banner tone="info" title="Safety boundary enforced">
        <p style={{ margin: ".2rem 0" }}>
          MCP clients run as a restricted system actor. They can search, read evidence, and add
          notes or checklist items, but <strong>cannot</strong> submit bids, contact suppliers, or
          change human outreach statuses.
          {status.updatedAt && <> Last key update: {fmtWhen(status.updatedAt)}.</>}
        </p>
      </Banner>

      <McpKeyControls configured={status.configured} updatedAt={status.updatedAt} />

      <section className="op-panel">
        <h2>Available MCP Tools</h2>
        <ul className="plain small">
          <li>
            <code>sf_search_tenders</code> — Search demo or live UK tenders with keywords &amp; geography filters.
          </li>
          <li>
            <code>sf_list_saved_tenders</code> — List saved tenders and their tracking statuses.
          </li>
          <li>
            <code>sf_get_bid_board</code> — See every bid&apos;s deadline, readiness and next action.
          </li>
          <li>
            <code>sf_get_tender_detail</code> — Read full evidence-backed fields, conflicts, notes &amp; checklist.
          </li>
          <li>
            <code>sf_add_checklist_item</code> — Append a requirement to a tender&apos;s checklist.
          </li>
          <li>
            <code>sf_add_tender_note</code> — Append a private estimator note to a tender.
          </li>
          <li>
            <code>sf_get_company_profile</code> — Read the SF Technical company profile used for scoring.
          </li>
          <li>
            <code>sf_create_manual_tender</code> — Log an offline tender (email/PDF) into the workspace as user input.
          </li>
          <li>
            <code>sf_get_boq_costing</code> — Read BOQ line items, percentages, and deterministic costing summary.
          </li>
          <li>
            <code>sf_list_documents</code> — List tracked tender pack documents and statuses.
          </li>
          <li>
            <code>sf_search_suppliers</code> — Find firms that won public contracts for a kind of work.
          </li>
          <li>
            <code>sf_search_frameworks</code> — Find frameworks that are planned, open to bids or awarded.
          </li>
          <li>
            <code>sf_get_market</code> — See who buys, who wins and which contracts end soon.
          </li>
          <li>
            <code>sf_get_buyer_history</code> — Read what a tender&apos;s buyer has bought before.
          </li>
          <li>
            <code>sf_list_new_matches</code> — List tenders that are new for your watches.
          </li>
          <li>
            <code>sf_list_library</code> — Read your certificates, insurance and standard answers.
          </li>
          <li>
            <code>sf_get_results</code> — Read your win rate and lessons.
          </li>
        </ul>
      </section>
    </div>
  );
}
