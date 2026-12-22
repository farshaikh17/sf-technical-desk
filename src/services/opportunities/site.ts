/** Site check for a workspace: usage limit, short-lived cache, and the district's official figures. */
import type { NormalizedItem } from "@/core/opportunities/types";
import { cleanPostcode } from "@/core/opportunities/uk-regions";
import { safeGetJson } from "@/sources/opportunities/safe-fetch";
import { checkSite, SITE_HOSTS, type SiteCheck } from "@/sources/opportunities/site-check";
import { readDistricts, toArea, ukAreas } from "@/sources/opportunities/uk-areas";
import type { Ctx } from "../context";
import { HOUR, readCache, writeCache } from "../source-cache";
import { LIMITS, minuteBucket, reserve, UsageLimitError } from "./usage";

export interface SiteDeps {
  now?: Date;
  getJson?: (url: string, allowHosts: readonly string[]) => Promise<unknown>;
}

export async function siteReport(ctx: Ctx, postcode: string, deps: SiteDeps = {}): Promise<{ site: SiteCheck; district: NormalizedItem | null }> {
  const now = deps.now ?? new Date();
  const get = (hosts: readonly string[]) => (url: string) => (deps.getJson ? deps.getJson(url, hosts) : safeGetJson(url, { allowHosts: hosts, retries: 1 }));
  const key = `opp:site:v1:${cleanPostcode(postcode) ?? ""}`;
  // Flood warnings change during the day.
  let site = (await readCache<SiteCheck>(ctx.db, key, HOUR))?.value ?? null;
  if (!site) {
    if (!(await reserve(ctx, minuteBucket("site", now), LIMITS.searchesPerMinute()))) throw new UsageLimitError("That's a lot of checks in a minute. Please wait a moment and try again.");
    site = await checkSite(postcode, { getJson: get(SITE_HOSTS), now });
    const complete = site.floods !== null && site.designations !== null;
    if (complete || site.country !== "England") await writeCache(ctx.db, key, site);
  }
  let district: NormalizedItem | null = null;
  try {
    const cache = { get: async (k: string, age: number) => (await readCache<unknown>(ctx.db, k, age))?.value ?? null, set: async (k: string, v: unknown) => void (await writeCache(ctx.db, k, v)) };
    const all = await readDistricts({ getJson: get(ukAreas.allowHosts ?? []), cache });
    const d = all.find((x) => x.code === site.districtCode) ?? all.find((x) => x.name === site.district);
    district = d ? toArea(d, now) : null;
  } catch (e) {
    console.warn("district figures skipped:", e instanceof Error ? e.message : e);
  }
  return { site, district };
}
