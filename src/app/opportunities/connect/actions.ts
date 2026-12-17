"use server";

import { revalidatePath } from "next/cache";
import { disableMcpKey, rotateMcpKey } from "@/services/opportunities/mcp";
import { getCtx } from "@/services/request";

export async function rotateMcpKeyAction(): Promise<{ token?: string; message?: string; error?: string }> {
  try {
    const ctx = await getCtx();
    const token = await rotateMcpKey(ctx);
    revalidatePath("/opportunities/connect");
    return { token, message: "New MCP key generated. Copy it now — it will not be shown again." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not generate MCP key" };
  }
}

export async function disableMcpKeyAction(): Promise<{ message?: string; error?: string }> {
  try {
    const ctx = await getCtx();
    await disableMcpKey(ctx);
    revalidatePath("/opportunities/connect");
    return { message: "MCP access disabled. Previous keys no longer work." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not disable MCP access" };
  }
}
