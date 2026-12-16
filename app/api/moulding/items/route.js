import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { createMouldingItem, listMouldingItems } from "@/server/moulding/moulding.service";

/* Injection moulding items (D-079): products and raw material, with stock. */
export function GET(request) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "products:view");
    return { data: await listMouldingItems(Object.fromEntries(new URL(request.url).searchParams)) };
  });
}

export function POST(request) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "products:create");
    return { data: await createMouldingItem(await request.json(), user.id), status: 201 };
  });
}
