import { handleMcpGet, handleMcpPost } from "@/lib/mcp-http";

export const dynamic = "force-dynamic";

export async function GET() {
  return handleMcpGet();
}

export async function POST(req: Request) {
  return handleMcpPost(req);
}
