/**
 * Sub-navigation tabs shared across a Tender's Bid Workspace pages:
 * Overview & Evidence, Requirements Checklist, Documents, BOQ & Costing, Supplier Quotes, Written response and the Bid summary.
 */
import Link from "next/link";

export type TenderTabId = "overview" | "checklist" | "documents" | "boq" | "quotes" | "response" | "summary";

export function TenderBidTabs({
  module,
  id,
  active,
  searchId,
  counts,
}: {
  module: string;
  id: string;
  active: TenderTabId;
  searchId?: string;
  counts?: { checklist?: string; docs?: string; boq?: string; quotes?: string };
}) {
  if (module !== "tenders") return null;
  const qs = searchId ? `?search=${encodeURIComponent(searchId)}` : "";
  const base = `/opportunities/tenders/${id}`;

  const tabs: { key: TenderTabId; href: string; label: string; count?: string }[] = [
    { key: "overview", href: `${base}${qs}`, label: "Overview & Evidence" },
    { key: "checklist", href: `${base}/checklist${qs}`, label: "Checklist", count: counts?.checklist },
    { key: "documents", href: `${base}/documents${qs}`, label: "Documents", count: counts?.docs },
    { key: "boq", href: `${base}/boq${qs}`, label: "BOQ & Costing", count: counts?.boq },
    { key: "quotes", href: `${base}/quotes${qs}`, label: "Supplier Quotes", count: counts?.quotes },
    { key: "response", href: `${base}/response${qs}`, label: "Written response" },
    { key: "summary", href: `${base}/summary${qs}`, label: "Bid summary" },
  ];

  return (
    <nav
      className="op-tabs"
      aria-label="Tender bid workspace"
      style={{ marginTop: "var(--space-2)", marginBottom: "var(--space-3)" }}
    >
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={active === tab.key ? "page" : undefined}
        >
          {tab.label}
          {tab.count ? <span className="muted small" style={{ marginLeft: ".25rem" }}>({tab.count})</span> : null}
        </Link>
      ))}
    </nav>
  );
}
