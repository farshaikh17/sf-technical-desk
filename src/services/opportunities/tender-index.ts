/**
 * Memory of open live notices, shared by the deployment. Each live search reads a few days of updates;
 * what it finds is kept here until the notice closes, so later searches cover more than their window.
 *
 * It only speeds up and widens a search. If the table is unavailable (e.g. the migration hasn't run
 * yet) the search carries on with what it read.
 */
import { and, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { deadlineWindow } from "@/core/opportunities/dates";
import { deadlineOf } from "@/core/opportunities/modules/tenders";
import type { NormalizedItem } from "@/core/opportunities/types";
import type { Db } from "@/db/client";
import { liveTenders } from "@/db/schema";
import type { NoticeIndex } from "@/sources/opportunities/types";

const DAY = 86_400_000;
/** Notices without a readable deadline are kept this long after publication. */
const NO_DEADLINE_DAYS = 45;
/** Most notices one search adds from memory (bounds a Worker's memory and time). */
export const MAX_REMEMBERED = 1500;
const PAGE = 300;
/** One bound value may be 2 MB in D1. */
const MAX_BYTES = 1_000_000;

function expiry(it: NormalizedItem, now: Date): string {
  const d = deadlineOf(it);
  const w = d && deadlineWindow(d);
  if (w) return new Date(w.latest).toISOString();
  const from = Date.parse(it.publishedAt ?? "") || now.getTime();
  return new Date(from + NO_DEADLINE_DAYS * DAY).toISOString();
}

export function tenderIndex(db: Db, provider: string, now: Date): NoticeIndex {
  const nowIso = now.toISOString();
  const known = new Map<string, string>();
  const quietly = async <T>(what: string, fallback: T, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      console.warn(`tender index ${what} skipped:`, e instanceof Error ? e.message : e);
      return fallback;
    }
  };
  return {
    open: () =>
      quietly("read", [], async () => {
        const out: NormalizedItem[] = [];
        for (let offset = 0; offset < MAX_REMEMBERED; offset += PAGE) {
          const rows = await db
            .select({ key: liveTenders.key, item: liveTenders.item })
            .from(liveTenders)
            .where(and(eq(liveTenders.provider, provider), gt(liveTenders.expiresAt, nowIso)))
            .orderBy(desc(liveTenders.publishedAt), liveTenders.key)
            .limit(PAGE)
            .offset(offset);
          for (const r of rows) {
            const it = r.item as unknown as NormalizedItem;
            known.set(r.key, it.sourceUrl ?? "");
            out.push(it);
          }
          if (rows.length < PAGE) break;
        }
        return out;
      }),
    update: (open, gone) =>
      quietly("update", undefined, async () => {
        // Only notices that are new or changed since they were stored (each notice version has its own URL).
        const rows = open
          .filter((it) => known.get(it.key) !== (it.sourceUrl ?? ""))
          .map((it) => ({ key: it.key, item: it, publishedAt: it.publishedAt, expiresAt: expiry(it, now) }))
          .filter((r) => r.expiresAt > nowIso)
          .map((r) => JSON.stringify(r));
        const enc = new TextEncoder();
        let batch: string[] = [];
        let size = 0;
        // The whole batch travels as one bound value, so it costs one statement rather than one per few rows.
        const flush = async () => {
          if (!batch.length) return;
          const json = `[${batch.join(",")}]`;
          await db.run(sql`insert into ${liveTenders} (key, provider, item, published_at, expires_at, seen_at)
            select json_extract(value, '$.key'), ${provider}, json_extract(value, '$.item'), json_extract(value, '$.publishedAt'), json_extract(value, '$.expiresAt'), ${nowIso}
            from json_each(${json}) where true
            on conflict (key) do update set provider = excluded.provider, item = excluded.item, published_at = excluded.published_at, expires_at = excluded.expires_at, seen_at = excluded.seen_at`);
          batch = [];
          size = 0;
        };
        for (const r of rows) {
          const b = enc.encode(r).length + 1;
          if (b > MAX_BYTES) continue;
          if (size + b > MAX_BYTES) await flush();
          batch.push(r);
          size += b;
        }
        await flush();
        for (let i = 0; i < gone.length; i += 90) await db.delete(liveTenders).where(inArray(liveTenders.key, gone.slice(i, i + 90)));
        await db.delete(liveTenders).where(lt(liveTenders.expiresAt, nowIso));
      }),
  };
}
