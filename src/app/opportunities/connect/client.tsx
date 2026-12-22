"use client";

import { useActionState, useSyncExternalStore } from "react";
import { disableMcpKeyAction, rotateMcpKeyAction } from "./actions";

/** This page's own address: it never changes while the page is open. */
const noChanges = () => () => {};

export function McpKeyControls({ configured, updatedAt }: { configured: boolean; updatedAt: string | null }) {
  const [rotState, rotAction, rotPending] = useActionState(rotateMcpKeyAction, {});
  const [disState, disAction, disPending] = useActionState(disableMcpKeyAction, {});
  const origin = useSyncExternalStore(noChanges, () => window.location.origin, () => "https://sf-technical-desk.farshaikh17.workers.dev");

  const token = rotState?.token;
  const displayToken = token ?? "<YOUR_MCP_KEY>";

  const antigravitySnippet = JSON.stringify(
    {
      mcpServers: {
        "sf-technical-desk": {
          serverUrl: `${origin}/api/mcp`,
          headers: {
            Authorization: `Bearer ${displayToken}`,
          },
        },
      },
    },
    null,
    2,
  );

  const cloudConnectorUrl = `${origin}/api/mcp/${displayToken}`;

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <section className="op-panel">
        <div className="spread" style={{ alignItems: "center" }}>
          <div>
            <h2 style={{ margin: 0 }}>MCP Connector Key</h2>
            <p className="muted small" style={{ margin: ".25rem 0 0" }}>
              {configured
                ? `Active (last rotated ${updatedAt ? new Date(updatedAt).toLocaleString() : "recently"}). Only a SHA-256 hash is stored.`
                : "Not configured yet. Generate a key to connect Antigravity MCP or Claude Custom Connectors."}
            </p>
          </div>
          <span className={`op-chip ${configured ? "ok" : "neutral"}`}>
            {configured ? "Enabled" : "Disabled"}
          </span>
        </div>

        {(rotState?.error || disState?.error) && (
          <p className="flash error" style={{ marginTop: "1rem" }}>
            {rotState?.error ?? disState?.error}
          </p>
        )}
        {(rotState?.message || disState?.message) && (
          <p className="flash ok" style={{ marginTop: "1rem" }}>
            {rotState?.message ?? disState?.message}
          </p>
        )}

        {token && (
          <div className="help" style={{ marginTop: "1rem" }}>
            <strong>Your new MCP key (shown once):</strong>
            <pre className="mono" style={{ margin: ".4rem 0 0", overflowX: "auto", userSelect: "all" }}>
              {token}
            </pre>
          </div>
        )}

        <div className="row" style={{ gap: ".75rem", marginTop: "1rem" }}>
          <form action={rotAction}>
            <button type="submit" className="primary" disabled={rotPending}>
              {rotPending ? "Generating…" : configured ? "Rotate MCP key" : "Generate MCP key"}
            </button>
          </form>
          {configured && (
            <form action={disAction}>
              <button type="submit" className="danger" disabled={disPending}>
                {disPending ? "Disabling…" : "Disable MCP access"}
              </button>
            </form>
          )}
        </div>
      </section>

      <section className="op-panel">
        <h2>1. Connect Antigravity MCP</h2>
        <p className="muted small">
          Add this to your Antigravity <code>mcp_config.json</code> (or any Streamable HTTP MCP client
          using Bearer authentication):
        </p>
        <pre className="package mono" style={{ fontSize: ".85rem" }}>
          {antigravitySnippet}
        </pre>
      </section>

      <section className="op-panel">
        <h2>2. Connect Cloud MCP / Claude Custom Connector</h2>
        <p className="muted small">
          For hosted MCP connectors that authenticate via a private connector URL:
        </p>
        <pre className="package mono" style={{ fontSize: ".85rem" }}>
          {cloudConnectorUrl}
        </pre>
      </section>
    </div>
  );
}
