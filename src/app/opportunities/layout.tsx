import "./opportunities.css";
import { copyFor } from "@/brand/copy";
import { WorkspaceTabs } from "@/components/opportunities/client";
import { MODULE_IDS } from "@/core/opportunities/types";
import { getSession } from "@/services/request";

export default async function OpportunitiesLayout({ children }: { children: React.ReactNode }) {
  await getSession(); // every page below requires sign-in
  const { mod } = copyFor();
  const tabs = [
    { href: "/opportunities", label: "Overview", icon: "overview", end: true },
    { href: "/opportunities/board", label: "Bid board", icon: "board" },
    ...MODULE_IDS.map((id) => ({ href: `/opportunities/${id}`, label: mod(id, "name"), icon: id })),
    { href: "/opportunities/saved", label: "Saved & lists", icon: "saved" },
  ];
  return (
    <>
      <WorkspaceTabs tabs={tabs} />
      {children}
    </>
  );
}
