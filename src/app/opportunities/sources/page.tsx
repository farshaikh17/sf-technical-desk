import { copyFor } from "@/brand/copy";
import { Chip, ExtLink, ModeChip } from "@/components/opportunities/ui";
import { syncNowAction } from "../actions";
import { fmtWhen } from "@/components/format";
import { PendingButton } from "@/components/opportunities/client";
import { Flash, type SearchParams } from "@/components/ui";
import { fmtDate } from "@/core/opportunities/dates";
import { MODULE_IDS } from "@/core/opportunities/types";
import { aiEnrichmentStatus } from "@/sources/opportunities/ai-enricher";
import { allProviders, PLANNED_LIVE } from "@/sources/opportunities/registry";
import { FEEDS, historyDays, syncStates } from "@/services/opportunities/sync";
import { getCtx } from "@/services/request";
import { LIMITS } from "@/services/opportunities/usage";

export const dynamic = "force-dynamic";

export const maxDuration = 120;

export default async function SourcesPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const states = await syncStates(ctx.db);
  const feeds = FEEDS.filter((f) => f.on()).map((f) => ({ id: f.id, name: f.name, target: new Date(new Date().getTime() - f.days() * 86_400_000).toISOString(), days: f.days(), s: states.find((x) => x.provider === f.id) }));
  const scopes = allProviders().filter((p) => p.coverage);
  const { mod } = copyFor();
  const providers = allProviders();
  const ai = aiEnrichmentStatus();
  return (
    <>
      <Flash sp={sp} />
      <h1>Sources</h1>
      <p className="intro">Every data source this workspace can search, how its data may be used, and what each planned source still needs. Credentials stay on the server; nothing here is sent to the browser.</p>
      <section className="op-panel" aria-labelledby="sync-h">
        <div className="spread" style={{ alignItems: "center" }}>
          <h2 id="sync-h" style={{ margin: 0 }}>
            Background sync
          </h2>
          {feeds.length > 0 && (
            <form action={syncNowAction}>
              <input type="hidden" name="back" value="/opportunities/sources" />
              <PendingButton className="primary" pending="Reading notices…">
                Sync now
              </PendingButton>
            </form>
          )}
        </div>
        <p className="muted small">
          Reads new notices and contract awards every 30 minutes on the deployed site, and works back up to {historyDays()} days. Each run takes a slice, so the first history needs several runs. Watches, Market, Suppliers and Frameworks use what it has read.
        </p>
        {feeds.length === 0 && <p>No live source is switched on.</p>}
        <ul className="plain">
          {feeds.map(({ id, name, target, days, s }) => {
            const whole = !!s && s.releases > 0 && s.coveredFrom.slice(0, 10) <= target.slice(0, 10);
            return (
              <li key={id}>
                <div className="op-line">
                  <strong>{name}</strong>
                  {!s || !s.releases ? <Chip tone="warn">Not read yet</Chip> : s.lastError ? <Chip tone="bad">Last run failed</Chip> : whole ? <Chip tone="ok">Up to date</Chip> : <Chip tone="info">Reading the history</Chip>}
                </div>
                {s && s.releases > 0 && (
                  <div className="muted small">
                    Has read {s.releases.toLocaleString("en-GB")} notices published {fmtDate(s.coveredFrom.slice(0, 10))} to {fmtDate(s.coveredTo.slice(0, 10))}
                    {whole ? "" : ` (goal: ${days} days back)`}. Last success {fmtWhen(s.lastOkAt)}.
                  </div>
                )}
                {s?.lastError && <div className="small op-over">{s.lastError}</div>}
              </li>
            );
          })}
        </ul>
      </section>
      {MODULE_IDS.map((m) => (
        <section key={m} className="op-panel" aria-labelledby={`src-${m}`}>
          <h2 id={`src-${m}`}>{mod(m, "name")}</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">Mode</th>
                  <th scope="col">Status</th>
                  <th scope="col">Licence & storage</th>
                </tr>
              </thead>
              <tbody>
                {providers
                  .filter((p) => p.module === m)
                  .map((p) => {
                    const a = p.available();
                    return (
                      <tr key={p.id}>
                        <td className="wrap">
                          <strong>{p.homepage ? <ExtLink href={p.homepage}>{p.name}</ExtLink> : p.name}</strong>
                          <div className="muted small">{p.description}</div>
                        </td>
                        <td>
                          <ModeChip mode={p.mode} />
                        </td>
                        <td>{a.ok ? <Chip tone="ok">Available</Chip> : <Chip tone="warn" title={a.reason}>Unavailable</Chip>}</td>
                        <td className="wrap small">
                          {p.licenceUrl ? <ExtLink href={p.licenceUrl}>{p.licence ?? "Licence"}</ExtLink> : p.licence}
                          <div className="muted">{p.storagePolicy}</div>
                          {p.attribution && <div className="muted">Attribution: {p.attribution}</div>}
                        </td>
                      </tr>
                    );
                  })}
                {PLANNED_LIVE.filter((p) => p.module === m).map((p) => (
                  <tr key={p.name}>
                    <td className="wrap">
                      <strong>{p.name}</strong>
                    </td>
                    <td>
                      <Chip>Planned</Chip>
                    </td>
                    <td>
                      <Chip tone="neutral">Not connected</Chip>
                    </td>
                    <td className="wrap small">Needs: {p.needs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {scopes.length > 0 && (
        <section className="op-panel">
          <h2>Live coverage</h2>
          {scopes.map((p) => (
            <p key={p.id}>{p.coverage!()}</p>
          ))}
          <p className="muted small">A live search that finds nothing means nothing matched among the records it read — not that nothing exists.</p>
        </section>
      )}
      <section className="op-panel">
        <h2>AI enrichment and usage limits</h2>
        <ul>
          <li>
            AI summaries: {ai.enabled ? "on" : `off — ${ai.reason}`} Summaries are optional, made on request for one record at a time, schema-validated, and always labelled.
          </li>
          <li>
            AI model: <code>{ai.model}</code> · automatic fallback to another model: <strong>{ai.fallbacks}</strong> · per request: up to {ai.maxInputChars.toLocaleString("en-GB")} characters in, {ai.maxOutputTokens.toLocaleString("en-GB")} tokens out (low effort)
          </li>
          <li>Searches per minute per workspace: {LIMITS.searchesPerMinute()}</li>
          <li>Live searches per day per workspace: {LIMITS.liveSearchesPerDay()}</li>
          <li>AI summaries per day per workspace: {LIMITS.aiSummariesPerDay()}</li>
        </ul>
      </section>
    </>
  );
}
