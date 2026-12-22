import "./opportunities.css";
import { copyFor } from "@/brand/copy";
import { WorkspaceTabs } from "@/components/opportunities/client";
import { MODULE_IDS } from "@/core/opportunities/types";
import { newMatchCount } from "@/services/opportunities/watches";
import { getCtx } from "@/services/request";

export default async function OpportunitiesLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getCtx(); // every page below requires sign-in
  const fresh = await newMatchCount(ctx);
  const { mod } = copyFor();
  const tabs = [
    { href: "/opportunities", label: "Overview", icon: "overview", end: true },
    { href: "/opportunities/watches", label: "New matches", icon: "bell", badge: fresh },
    { href: "/opportunities/board", label: "Bid board", icon: "board" },
    ...MODULE_IDS.map((id) => ({ href: `/opportunities/${id}`, label: mod(id, "name"), icon: id })),
    { href: "/opportunities/market", label: "Market", icon: "market" },
    { href: "/opportunities/saved", label: "Saved", icon: "saved" },
  ];
  return (
    <>
      <WorkspaceTabs tabs={tabs} />
      {children}
    </>
  );
}
