import type { NextRequest } from "next/server";
import { activeBrand } from "@/brand/brands";
import { toIcs } from "@/core/opportunities/ics";
import { calendarEntries, getBoard } from "@/services/opportunities/board";
import { getCtx } from "@/services/request";

export const dynamic = "force-dynamic";

/** Deadlines of active bids as a calendar file, for the signed-in workspace only. */
export async function GET(req: NextRequest) {
  const ctx = await getCtx();
  const now = new Date();
  const entries = calendarEntries(await getBoard(ctx, now), req.nextUrl.origin, now);
  return new Response(toIcs(`${activeBrand().appName} tender deadlines`, entries, now), {
    headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="tender-deadlines.ics"', "cache-control": "no-store" },
  });
}
