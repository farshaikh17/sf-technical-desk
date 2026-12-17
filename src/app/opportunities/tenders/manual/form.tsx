"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { manualIntakeAction } from "./actions";

function SubmitBtn() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="primary" disabled={pending} aria-busy={pending}>
      {pending ? "Saving…" : "Add tender"}
    </button>
  );
}

const TENDER_TYPES = [
  "Works",
  "Services",
  "Goods / supplies",
  "Framework agreement",
  "RFP / request for proposals",
  "RFQ / request for quotation",
  "Other",
];

export function ManualIntakeForm() {
  const [state, action] = useActionState(manualIntakeAction, null);

  return (
    <form action={action} style={{ marginTop: "var(--space-4)" }}>
      {state?.error && (
        <p role="alert" className="op-field-error" style={{ color: "var(--bad)", marginBottom: "var(--space-3)" }}>
          {state.error}
        </p>
      )}

      <fieldset className="op-fieldset">
        <legend>What is it?</legend>

        <label htmlFor="title" className="op-label required">
          Tender title <span aria-hidden="true">*</span>
        </label>
        <input
          id="title"
          name="title"
          type="text"
          required
          maxLength={400}
          placeholder="e.g. Civil engineering works — road resurfacing and drainage"
          className="op-input"
          autoComplete="off"
        />

        <label htmlFor="buyer" className="op-label">
          Issuing organisation / buyer
        </label>
        <input
          id="buyer"
          name="buyer"
          type="text"
          maxLength={300}
          placeholder="e.g. Granfield District Council"
          className="op-input"
        />

        <label htmlFor="reference" className="op-label">
          Reference number
        </label>
        <input
          id="reference"
          name="reference"
          type="text"
          maxLength={100}
          placeholder="e.g. GDC-2026-0301"
          className="op-input"
        />

        <label htmlFor="opportunityType" className="op-label">
          Type
        </label>
        <select id="opportunityType" name="opportunityType" className="op-input">
          <option value="">— select —</option>
          {TENDER_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <label htmlFor="categories" className="op-label">
          Categories
          <span className="op-hint">Comma-separated, e.g. Civil engineering, Drainage</span>
        </label>
        <input
          id="categories"
          name="categories"
          type="text"
          maxLength={500}
          placeholder="e.g. Civil engineering, Road works, Drainage"
          className="op-input"
        />
      </fieldset>

      <fieldset className="op-fieldset">
        <legend>Where and when?</legend>

        <label htmlFor="geography" className="op-label">
          Location / delivery area
        </label>
        <input
          id="geography"
          name="geography"
          type="text"
          maxLength={300}
          placeholder="e.g. Granfield, United Kingdom"
          className="op-input"
        />

        <label htmlFor="deadline" className="op-label">
          Submission deadline
          <span className="op-hint">
            Any format, e.g. &ldquo;28 Nov 2026, 12:00 GMT&rdquo; or &ldquo;2026-11-28&rdquo;
          </span>
        </label>
        <input
          id="deadline"
          name="deadline"
          type="text"
          maxLength={100}
          placeholder="e.g. 28 Nov 2026, 12:00 GMT"
          className="op-input"
        />

        <label htmlFor="sourceUrl" className="op-label">
          Source URL
          <span className="op-hint">Original notice or portal link</span>
        </label>
        <input
          id="sourceUrl"
          name="sourceUrl"
          type="url"
          maxLength={2000}
          placeholder="https://…"
          className="op-input"
        />
      </fieldset>

      <fieldset className="op-fieldset">
        <legend>Value and requirements</legend>

        <label htmlFor="budget" className="op-label">
          Budget / estimated value
          <span className="op-hint">Leave blank if not published, e.g. &ldquo;£1,850,000&rdquo;</span>
        </label>
        <input
          id="budget"
          name="budget"
          type="text"
          maxLength={100}
          placeholder="e.g. £1,850,000 or £400k – £600k p.a."
          className="op-input"
        />

        <label htmlFor="eligibility" className="op-label">
          Eligibility and selection criteria
          <span className="op-hint">One criterion per line</span>
        </label>
        <textarea
          id="eligibility"
          name="eligibility"
          rows={4}
          maxLength={3000}
          placeholder={"Contractors must hold CHAS accreditation.\nISO 9001 is mandatory."}
          className="op-input"
        />

        <label htmlFor="requiredDocuments" className="op-label">
          Required documents
          <span className="op-hint">One per line</span>
        </label>
        <textarea
          id="requiredDocuments"
          name="requiredDocuments"
          rows={4}
          maxLength={2000}
          placeholder={"ITT document\nBill of Quantities\nHealth and safety policy"}
          className="op-input"
        />

        <label htmlFor="submissionMethod" className="op-label">
          Submission method
        </label>
        <input
          id="submissionMethod"
          name="submissionMethod"
          type="text"
          maxLength={500}
          placeholder="e.g. Via the council's e-tendering portal only"
          className="op-input"
        />
      </fieldset>

      <fieldset className="op-fieldset">
        <legend>Summary</legend>
        <label htmlFor="summary" className="op-label">
          Description / scope summary
        </label>
        <textarea
          id="summary"
          name="summary"
          rows={5}
          maxLength={5000}
          placeholder="Paste or type a summary of the tender scope here…"
          className="op-input"
        />
      </fieldset>

      <p className="small muted" style={{ marginTop: "var(--space-3)" }}>
        All fields you fill in will be recorded with evidence kind <em>user input</em> and linked to
        your account. The app never contacts the buyer and never submits a bid.
      </p>

      <div className="row" style={{ gap: "var(--space-3)", marginTop: "var(--space-4)" }}>
        <SubmitBtn />
        <Link href="/opportunities/tenders" className="button">
          Cancel
        </Link>
      </div>
    </form>
  );
}
