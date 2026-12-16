import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { createMouldingOrder, listMouldingOrders } from "@/server/moulding/moulding.service";

/* Injection moulding orders (D-079). */
export function GET(request) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "sales:view");
    return { data: await listMouldingOrders(Object.fromEntries(new URL(request.url).searchParams)) };
  });
}

export function POST(request) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "sales:create");
    return { data: await createMouldingOrder(await request.json(), user.id), status: 201 };
  });
}
