"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createManualTender } from "@/services/opportunities/manual";
import { getCtx } from "@/services/request";

function str(f: FormData, k: string): string {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
}

export async function manualIntakeAction(_prev: unknown, f: FormData) {
  const ctx = await getCtx();

  const title = str(f, "title");
  if (!title) return { error: "Title is required." };

  try {
    const id = await createManualTender(ctx, {
      title,
      buyer: str(f, "buyer"),
      reference: str(f, "reference"),
      sourceUrl: str(f, "sourceUrl"),
      geography: str(f, "geography"),
      summary: str(f, "summary"),
      categories: str(f, "categories"),
      opportunityType: str(f, "opportunityType"),
      deadline: str(f, "deadline"),
      budget: str(f, "budget"),
      eligibility: str(f, "eligibility"),
      requiredDocuments: str(f, "requiredDocuments"),
      submissionMethod: str(f, "submissionMethod"),
    });
    revalidatePath("/opportunities", "layout");
    redirect(`/opportunities/tenders/${id}?ok=Tender+added`);
  } catch (e) {
    if (e instanceof Error && e.message.includes("NEXT_REDIRECT")) throw e;
    const msg = e instanceof Error ? e.message : "Something went wrong — please try again.";
    return { error: msg };
  }
}
