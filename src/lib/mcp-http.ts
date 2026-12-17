/**
 * HTTP transport adapter for the SF Technical MCP server.
 * Supports POST (JSON-RPC 2.0 Streamable HTTP) and GET (health/info).
 */
import { getDb } from "@/db/client";
import { ensureWorkspace } from "@/services/context";
import { handleMcpJsonRpc, resolveMcpWorkspace, type JsonRpcRequest } from "@/services/opportunities/mcp";

export async function handleMcpPost(req: Request, explicitToken?: string): Promise<Response> {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const token = explicitToken ?? bearer;

  if (!token) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing MCP key (use Authorization: Bearer <key> or /api/mcp/<key>)" } },
      { status: 401 },
    );
  }

  const db = await getDb();
  await ensureWorkspace(db);
  const ctx = await resolveMcpWorkspace(db, token);
  if (!ctx) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Invalid or disabled MCP key" } },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON body" } },
      { status: 400 },
    );
  }

  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((item) => handleMcpJsonRpc(ctx, item as JsonRpcRequest)))).filter(Boolean);
    if (!out.length) return new Response(null, { status: 202 });
    return Response.json(out);
  }

  const res = await handleMcpJsonRpc(ctx, body as JsonRpcRequest);
  if (!res) return new Response(null, { status: 202 });
  return Response.json(res);
}

export function handleMcpGet(): Response {
  return Response.json({
    name: "sf-technical-opportunity-desk",
    protocol: "mcp",
    transport: "streamable-http",
    status: "ready",
    note: "Send JSON-RPC 2.0 POST requests (initialize, tools/list, tools/call) with your MCP key.",
  });
}
