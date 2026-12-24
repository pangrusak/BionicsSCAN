import { listAgentRows } from "@/src/lib/bionic-inventory";
import { readCollection } from "@/src/lib/agent-api.mjs";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ resource: string }> }) {
  const { resource } = await context.params;
  return readCollection(request, resource, listAgentRows);
}
