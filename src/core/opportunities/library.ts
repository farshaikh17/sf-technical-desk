/** Which of the company's own records answer a requirement, and whether they are still valid by then. */
import type { CompanyRecordRow } from "@/db/schema";
import { requiredCertifications } from "./modules/tenders";
import { matchedPhrases } from "./text";
import { fmtDate } from "./dates";

export const RECORD_KINDS = [
  { id: "certificate", label: "Certificate or accreditation", plural: "Certificates and accreditations" },
  { id: "insurance", label: "Insurance", plural: "Insurance" },
  { id: "policy", label: "Policy", plural: "Policies" },
  { id: "case_study", label: "Case study", plural: "Case studies" },
  { id: "answer", label: "Standard answer", plural: "Standard answers" },
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number]["id"];

export type Validity = "expired" | "expires_first" | "expiring" | "valid" | "no_date";

const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

/** `neededOn` is the date it has to be valid on, e.g. a tender's deadline. All dates YYYY-MM-DD. */
export function validity(expiresOn: string | null, today: string, neededOn?: string | null): Validity {
  if (!expiresOn) return "no_date";
  if (expiresOn < today) return "expired";
  if (neededOn && expiresOn < neededOn) return "expires_first";
  return expiresOn <= addDays(today, 60) ? "expiring" : "valid";
}

export const usable = (v: Validity) => v !== "expired" && v !== "expires_first";

/** One line that can be pasted as evidence. */
export function evidenceLine(r: CompanyRecordRow): string {
  const amount = r.amount !== null ? `${r.currency === "GBP" || !r.currency ? "£" : `${r.currency} `}${r.amount.toLocaleString("en-GB")}` : null;
  return [r.title, r.issuer, r.reference && `ref. ${r.reference}`, amount, r.expiresOn && `valid to ${fmtDate(r.expiresOn)}`].filter(Boolean).join(", ");
}

const KIND_WORDS: Partial<Record<RecordKind, RegExp>> = {
  insurance: /\b(insurance|insured|indemnity|liability)\b/i,
  policy: /\bpolic(y|ies)\b/i,
  case_study: /\b(case stud|experience|references?|similar (work|contracts?|projects?)|track record)/i,
};

/** Records whose title or keywords appear in the text, best first. Plain word matching: a person decides. */
export function suggestRecords(text: string, records: CompanyRecordRow[], limit = 3): CompanyRecordRow[] {
  const certs = requiredCertifications(text);
  return records
    .map((r) => {
      const named = certs.filter((c) => requiredCertifications(`${r.title} ${r.keywords.join(" ")}`).includes(c)).length;
      const words = matchedPhrases(text, [r.title, ...r.keywords]).length;
      const kind = KIND_WORDS[r.kind as RecordKind]?.test(text) ?? false;
      // The kind alone is enough only for insurance; "policy" or "experience" says too little.
      return { r, score: named * 3 + words * 2 + (kind && (words || r.kind === "insurance") ? 1 : 0) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.r.title.localeCompare(b.r.title))
    .slice(0, limit)
    .map((x) => x.r);
}
