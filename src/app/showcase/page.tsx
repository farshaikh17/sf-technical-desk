import { ShowcaseView } from "@/components/showcase/showcase-view";
import { currentSession } from "@/services/request";

export const dynamic = "force-dynamic";

export default async function ShowcasePage() {
  const session = await currentSession();
  return <ShowcaseView signedIn={!!session} />;
}
