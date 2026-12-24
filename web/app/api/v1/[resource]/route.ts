import { listBionicInventory } from "@/src/lib/bionic-inventory";
import { formatItemTitle } from "@/src/lib/inventory";
import { readCollection } from "@/src/lib/agent-api.mjs";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ resource: string }> }) {
  const { resource } = await context.params;
  return readCollection(request, resource, async () => {
    const items = await listBionicInventory();
    return items.map(item => ({
      ...item,
      name: formatItemTitle(item.inventoryType, item.size),
    }));
  });
}
