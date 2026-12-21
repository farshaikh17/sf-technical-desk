import { boqToCsvRows } from "@/core/opportunities/costing";
import { toCsv } from "@/services/csv";
import { getBoq } from "@/services/opportunities/boq";
import { getItem, NotFoundError } from "@/services/opportunities/items";
import { getCtx } from "@/services/request";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ module: string; id: string }> }) {
  const { module, id } = await params;
  const ctx = await getCtx();
  try {
    const item = await getItem(ctx, id);
    if (item.module !== module) return new Response("Not found", { status: 404 });
    const boq = await getBoq(ctx, id);
    const csv = toCsv(boqToCsvRows(boq.items));
    const slug = item.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "tender";
    return new Response(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="sf-technical-boq-${slug}.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof NotFoundError) return new Response("Not found", { status: 404 });
    throw e;
  }
}
