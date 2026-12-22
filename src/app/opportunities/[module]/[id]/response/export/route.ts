import { getItem, NotFoundError } from "@/services/opportunities/items";
import { getResponse, toMarkdown } from "@/services/opportunities/response";
import { getCtx } from "@/services/request";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ module: string; id: string }> }) {
  const { module, id } = await params;
  const ctx = await getCtx();
  try {
    const item = await getItem(ctx, id);
    if (module !== "tenders" || item.module !== module) return new Response("Not found", { status: 404 });
    const demo = item.mode === "demo";
    const text = toMarkdown(`${demo ? "[DEMO] " : ""}${item.title}`, item.subtitle, await getResponse(ctx, id));
    return new Response(text, { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="${demo ? "DEMO-" : ""}response-${id.slice(0, 8)}.md"`, "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof NotFoundError) return new Response("Not found", { status: 404 });
    throw e;
  }
}
