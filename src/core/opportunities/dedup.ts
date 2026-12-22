/**
 * Provider-independent identity for external records, so the same tender or company found by two
 * providers (or two searches) is one item. Built from stable facts only — never from scores or text
 * that a provider might reword.
 */
import { normalizeText, normalizeUrl } from "@/core/dedup";
import { combine } from "./fields";
import type { Field, ModuleId, NormalizedItem } from "./types";

const clean = (s: string | null | undefined) =>
  (s ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Website host without "www." — the most stable identity for a company. */
export function hostOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function itemKey(module: ModuleId, parts: { id?: string | null; name?: string | null; url?: string | null; extra?: string | null }): string {
  switch (module) {
    case "tenders":
      // A notice's own identifier (e.g. an OCDS ocid) beats its URL; the URL beats title+buyer.
      if (parts.id) return `tender:id:${clean(parts.id)}`;
      if (parts.url) return `tender:url:${normalizeUrl(parts.url)}`;
      return `tender:t:${clean(parts.name)}|${clean(parts.extra)}`;
    case "sponsors":
    case "suppliers": {
      const host = hostOf(parts.url);
      return host ? `${module}:host:${host}` : `${module}:name:${normalizeText(parts.name)}|${clean(parts.extra)}`;
    }
    case "expansion":
      return `area:${clean(parts.id ?? parts.name)}|${clean(parts.extra)}`;
  }
}

/**
 * Merge items with the same key (e.g. two providers returning one tender). List fields are unioned;
 * single values that disagree become conflicts (each value keeps its own evidence) — never silently
 * overwritten.
 */
export function dedupe(items: NormalizedItem[]): NormalizedItem[] {
  const byKey = new Map<string, NormalizedItem>();
  for (const it of items) {
    const prev = byKey.get(it.key);
    if (!prev) {
      byKey.set(it.key, it);
      continue;
    }
    const fields = { ...prev.fields };
    for (const [k, f] of Object.entries(it.fields)) fields[k] = fields[k] ? mergeField(fields[k], f) : f;
    const links = [...prev.links];
    for (const l of it.links) if (!links.some((x) => x.url === l.url)) links.push(l);
    byKey.set(it.key, { ...prev, fields, links, provider: prev.provider === it.provider ? prev.provider : `${prev.provider}+${it.provider}` });
  }
  return [...byKey.values()];
}

/**
 * Join a new reading of a record with an earlier one. What the new reading states wins; what it leaves
 * out keeps the earlier value (with its own evidence and date), so a short update never blanks a known
 * fact. Statements from a source that isn't part of the new reading stay, as a conflict if they differ.
 */
export function mergeOlder(fresh: NormalizedItem, older: Pick<NormalizedItem, "provider" | "title" | "subtitle" | "sourceUrl" | "publishedAt" | "fields" | "links">): NormalizedItem {
  const now = new Set(fresh.provider.split("+"));
  const fields = { ...fresh.fields };
  for (const [k, old] of Object.entries(older.fields)) {
    const f = fields[k];
    if (!f || f.state === "unknown") {
      if (old.state !== "unknown" || !f) fields[k] = old;
      continue;
    }
    const others = old.state === "unknown" ? null : fromOthers(old, now);
    if (others) fields[k] = mergeField(f, others);
  }
  const links = [...fresh.links];
  for (const l of older.links) if (!links.some((x) => x.url === l.url)) links.push(l);
  return {
    ...fresh,
    provider: [...new Set([...now, ...older.provider.split("+")])].join("+"),
    title: isUntitled(fresh.title) ? older.title : fresh.title,
    subtitle: fresh.subtitle ?? older.subtitle,
    sourceUrl: fresh.sourceUrl ?? older.sourceUrl,
    publishedAt: fresh.publishedAt ?? older.publishedAt,
    fields,
    links,
  };
}

const isUntitled = (t: string) => !t.trim() || t.startsWith("(untitled");

/** The part of a field stated by providers outside `now`, or null when there is none. */
function fromOthers(f: Field, now: Set<string>): Field | null {
  const parts = (f.state === "conflict" && f.alternatives ? f.alternatives : [{ value: f.value, raw: f.raw, evidence: f.evidence }])
    .map((p) => ({ ...p, evidence: p.evidence.filter((e) => !now.has(e.provider)) }))
    .filter((p) => p.evidence.length);
  if (!parts.length) return null;
  const fields = parts.map((p): Field => ({ state: "known", ...p, ...(f.note && f.state === "known" ? { note: f.note } : {}), ...(f.meta ? { meta: f.meta } : {}) }));
  return fields.length === 1 ? fields[0] : combine(...fields);
}

function mergeField(a: Field, b: Field): Field {
  if (a.state === "known" && b.state === "known" && Array.isArray(a.value) && Array.isArray(b.value)) {
    const seen = new Set(a.value.map((v) => JSON.stringify(v)));
    const extra = b.value.filter((v) => !seen.has(JSON.stringify(v)));
    return { ...a, value: [...a.value, ...extra], evidence: [...a.evidence, ...b.evidence] };
  }
  const merged = combine(a, b);
  return a.meta || b.meta ? { ...merged, meta: { ...b.meta, ...a.meta } } : merged;
}
