/**
 * Manual tender intake form — SF Technical.
 * Lets a user enter a tender found offline (LinkedIn, email, PDF, word of mouth) so it can be
 * tracked alongside search results. All fields are marked "user_input" in the evidence chain.
 * The app never contacts anyone and never submits bids.
 */
import Link from "next/link";
import { Banner } from "@/components/opportunities/ui";
import { ManualIntakeForm } from "./form";

export const dynamic = "force-dynamic";

export default async function ManualIntakePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const error = typeof sp?.error === "string" ? sp.error : null;

  return (
    <div className="op-panel" style={{ maxWidth: "720px" }}>
      <nav className="op-breadcrumb" aria-label="Breadcrumb">
        <Link href="/opportunities">Opportunities</Link>
        <span aria-hidden="true"> / </span>
        <Link href="/opportunities/tenders">Tenders &amp; Contracts</Link>
        <span aria-hidden="true"> / </span>
        <span aria-current="page">Add tender manually</span>
      </nav>

      <h1 style={{ marginTop: "var(--space-3)" }}>Add a tender manually</h1>
      <p className="muted">
        Enter a tender you found offline — in a PDF, email, LinkedIn or word of mouth. Every field
        you fill in is recorded as <strong>user input</strong> in the evidence chain so it stays
        traceable. The app never submits bids or contacts anyone.
      </p>

      {error && (
        <Banner tone="bad" title="Could not save">
          <p style={{ margin: ".2rem 0" }}>{error}</p>
        </Banner>
      )}

      <ManualIntakeForm />
    </div>
  );
}
