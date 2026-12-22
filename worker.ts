/**
 * Worker entry point: the OpenNext-built site plus a schedule (wrangler.jsonc → triggers.crons) that
 * reads the public sources in the background.
 */
// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- the file exists only after a build
// @ts-ignore: written by `opennextjs-cloudflare build`
import site from "./.open-next/worker.js";
import { drizzle } from "drizzle-orm/d1";
import type { Db } from "./src/db/client";
import * as schema from "./src/db/schema";
import { backgroundRound } from "./src/services/opportunities/background";

// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- the file exists only after a build
// @ts-ignore: written by `opennextjs-cloudflare build`
export { BucketCachePurge, DOQueueHandler, DOShardedTagCache } from "./.open-next/worker.js";

const worker = {
  fetch: site.fetch,
  async scheduled(_event: unknown, env: { DB?: Parameters<typeof drizzle>[0] }) {
    if (!env.DB) return;
    const results = await backgroundRound(drizzle(env.DB, { schema }) as unknown as Db);
    for (const r of results) console.log(`sync ${r.provider}: ${r.busy ? "busy" : r.ok ? "ok" : r.error}, ${r.releases} notices, ${r.awards} awards`);
  },
};

export default worker;
