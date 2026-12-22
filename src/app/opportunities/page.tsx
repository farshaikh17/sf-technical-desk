import Link from "next/link";
import { activeBrand } from "@/brand/brands";
import { copyFor } from "@/brand/copy";
import { Banner, Chip, LogoMark, ModeChip, ModuleCard } from "@/components/opportunities/ui";
import { fmtWhen } from "@/components/format";
import { MODULE_IDS, type ModuleId } from "@/core/opportunities/types";
import { savedCounts } from "@/services/opportunities/items";
import { getMcpKeyStatus } from "@/services/opportunities/mcp";
import { getProfile } from "@/services/opportunities/profile";
import { recentSearches } from "@/services/opportunities/search";
import { getBoard, summariseBoard } from "@/services/opportunities/board";
import { listWatches } from "@/services/opportunities/watches";
import { listRecords, needsRenewal } from "@/services/opportunities/library";
import { syncStates } from "@/services/opportunities/sync";
import { isActive } from "@/core/opportunities/readiness";
import { DeadlineChip } from "@/components/opportunities/readiness";
import { getBidDeskSummary } from "@/services/opportunities/summary";
import { getCtx } from "@/services/request";
import { liveAvailability } from "@/sources/opportunities/registry";
import { aiEnrichmentStatus } from "@/sources/opportunities/ai-enricher";

export const dynamic = "force-dynamic";

export default async function OpportunitiesHome() {
  const ctx = await getCtx();
  const brand = activeBrand();
  const { t, mod } = copyFor();
  const [counts, recent, profile, desk, mcp, board, watches, records, syncs] = await Promise.all([
    savedCounts(ctx),
    recentSearches(ctx, undefined, 8),
    getProfile(ctx),
    getBidDeskSummary(ctx),
    getMcpKeyStatus(ctx),
    getBoard(ctx),
    listWatches(ctx),
    listRecords(ctx),
    syncStates(ctx.db),
  ]);
  const fresh = watches.reduce((n, w) => n + w.newCount, 0);
  const renew = needsRenewal(records, new Date().toISOString().slice(0, 10));
  const lastRead = syncs.map((s) => s.lastOkAt).filter((x): x is string => !!x).sort().at(-1);
  const bids = summariseBoard(board);
  const upNext = board.filter((e) => isActive(e.item.status) && e.check.status !== "passed").slice(0, 5);
  const live = MODULE_IDS.filter((m) => liveAvailability(m).ok);
  const ai = aiEnrichmentStatus();
  return (
    <>
      <div className="op-head">
        <div className="row" style={{ gap: "var(--space-3)" }}>
          <LogoMark brand={brand} />
          <div>
            <div className="op-eyebrow">{brand.productName}</div>
            <h1>{t("workspace.title")}</h1>
          </div>
        </div>
        <div className="row" style={{ gap: ".5rem" }}>
          <Link href="/opportunities/tenders/manual" className="button small primary">
            Add tender manually
          </Link>
          <Link href="/opportunities/connect" className="button small">
            MCP: {mcp.configured ? "Connected" : "Set up"}
          </Link>
        </div>
      </div>
      <p className="intro">{t("workspace.intro")}</p>

      {!profile.services.length && (
        <Banner tone="info" title="Add your company profile for better tender matches">
          <p style={{ margin: ".2rem 0" }}>
            Tender results explain how each one fits your services, regions, contract sizes and certifications. <Link href="/opportunities/profile">Set up your profile (or load the 1-click SF Technical sample) →</Link>
          </p>
        </Banner>
      )}

      {renew.length > 0 && (
        <Banner tone="warn" title={`${renew.length} company record${renew.length === 1 ? " has" : "s have"} expired or will within 60 days`}>
          <p style={{ margin: ".2rem 0" }}>
            {renew.slice(0, 3).map((r) => r.title).join(", ")}
            {renew.length > 3 && ` and ${renew.length - 3} more`}. <Link href="/opportunities/library">Open the library</Link>
          </p>
        </Banner>
      )}

      <div className="op-stats">
        <Link href="/opportunities/watches" className={`op-stat ${fresh ? "ok" : ""}`}>
          <span className="n">{watches.length ? fresh : "–"}</span> <span className="t">{watches.length ? "New matches" : "New matches: add a watch"}</span>
        </Link>
        {[
          ["Active bids", bids.active, ""],
          ["Closing within 7 days", bids.closingSoon, bids.closingSoon ? "warn" : ""],
          ["Blocked", bids.blocked, bids.blocked ? "bad" : ""],
          ["Ready to submit", bids.ready, bids.ready ? "ok" : ""],
          ["Submitted", bids.submitted, ""],
        ].map(([label, n, tone]) => (
          <Link key={label} href="/opportunities/board" className={`op-stat ${tone}`}>
            <span className="n">{n}</span> <span className="t">{label}</span>
          </Link>
        ))}
      </div>

      <section className="op-panel op-upnext" aria-labelledby="next-h">
        <div className="spread">
          <h2 id="next-h" style={{ margin: 0 }}>
            Up next
          </h2>
          {board.length > 0 && <Link href="/opportunities/board">Open the bid board</Link>}
        </div>
        {bids.overdue > 0 && (
          <p style={{ color: "var(--warn)" }}>
            {bids.overdue} tender{bids.overdue === 1 ? " has" : "s have"} passed the deadline and need{bids.overdue === 1 ? "s" : ""} a final status.
          </p>
        )}
        {upNext.length ? (
          <ul className="plain">
            {upNext.map((e) => (
              <li key={e.item.id}>
                <div className="who">
                  <Link href={`/opportunities/tenders/${e.item.id}`}>{e.item.title}</Link>
                  <span className="muted small">
                    {[e.item.mode === "demo" ? "Demo" : null, e.item.subtitle].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <DeadlineChip check={e.check} />
                {e.readiness.next ? (
                  <Link className="button small" href={`/opportunities/tenders/${e.item.id}/${e.readiness.next.page}`}>
                    {e.readiness.next.action}
                  </Link>
                ) : (
                  <Link className="button small primary" href={`/opportunities/tenders/${e.item.id}/summary`}>
                    Ready: review and submit
                  </Link>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            No active bids. <Link href="/opportunities/tenders">Search for tenders</Link> and save the ones worth a look, or <Link href="/opportunities/tenders/manual">add one yourself</Link>.
          </p>
        )}
        {desk.savedTenders > 0 && (
          <p className="muted small" style={{ marginBottom: 0 }}>
            Recorded so far: {desk.checklistMet} of {desk.checklistTotal} requirements met, {desk.docsReady} of {desk.docsTotal} documents ready, {desk.boqLines} BOQ lines and {desk.quotesCount} supplier quotes.
          </p>
        )}
      </section>

      <div className="op-modules" style={{ marginBottom: "var(--space-5)" }}>
        {MODULE_IDS.map((id) => (
          <ModuleCard key={id} id={id} saved={counts[id] ?? 0} />
        ))}
      </div>

      <div className="grid cols-2">
        <section className="op-panel" aria-labelledby="recent-h">
          <h2 id="recent-h">Recent searches</h2>
          {recent.length ? (
            <ul className="plain">
              {recent.map((s) => (
                <li key={s.id}>
                  <div className="spread" style={{ gap: ".5rem" }}>
                    <Link href={`/opportunities/${s.module}?search=${s.id}`}>
                      {mod(s.module as ModuleId, "name")}: {s.summary}
                    </Link>
                    <span className="row" style={{ gap: ".3rem" }}>
                      <ModeChip mode={s.mode} />
                      <Chip tone={s.status === "complete" ? "ok" : s.status === "partial" ? "warn" : "bad"}>
                        {s.status === "complete" ? `${s.resultCount} results` : s.status === "partial" ? `Partial · ${s.resultCount}` : "Failed"}
                      </Chip>
                    </span>
                  </div>
                  <div className="muted small">{fmtWhen(s.startedAt)}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No searches yet. Pick a module above — demo mode works straight away.</p>
          )}
        </section>
        <section className="op-panel" aria-labelledby="data-h">
          <h2 id="data-h">Data in this workspace</h2>
          <ul className="op-list-plain">
            <li>
              <ModeChip mode="demo" /> All four modules have fictional demo sources, clearly labelled everywhere.
            </li>
            <li>
              <ModeChip mode="live" /> {live.length ? `Live search available for: ${live.map((m) => mod(m, "name")).join(", ")}.` : "No live sources are switched on."}
            </li>
            <li>
              <Chip tone={lastRead ? "ok" : "warn"}>Background sync</Chip> {lastRead ? `Public notices last read ${fmtWhen(lastRead)}.` : "Has not run yet. Start it from the Sources page."}
            </li>
            <li>
              <Chip tone={ai.enabled ? "ok" : "neutral"}>AI summaries {ai.enabled ? "on" : "off"}</Chip> {ai.enabled ? `On request, using ${ai.model}; always labelled.` : ai.reason}
            </li>
          </ul>
          <p className="small" style={{ marginTop: "var(--space-3)" }}>
            <Link href="/opportunities/sources">See every source, its licence and what it needs →</Link>
          </p>
        </section>
      </div>
    </>
  );
}
