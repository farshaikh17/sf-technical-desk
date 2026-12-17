import { redirect } from "next/navigation";
import { ShowcaseView } from "@/components/showcase/showcase-view";
import { currentSession } from "@/services/request";

export const dynamic = "force-dynamic";

export default async function Home() {
  const session = await currentSession();
  if (session) redirect("/opportunities");
  return <ShowcaseView signedIn={false} />;
}
