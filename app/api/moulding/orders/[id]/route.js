import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { changeMouldingOrder, getMouldingOrder, updateMouldingOrder } from "@/server/moulding/moulding.service";

export function GET(request, { params }) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "sales:view");
    const { id } = await params;
    return { data: await getMouldingOrder(id) };
  });
}

/* PUT: edit the sheet of a draft order. */
export function PUT(request, { params }) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "sales:update");
    const { id } = await params;
    return { data: await updateMouldingOrder(id, await request.json(), user.id) };
  });
}

/* PATCH { action: confirm | cancel (with reason) } needs sales:approve; { action: stage, stage } needs sales:update. */
export function PATCH(request, { params }) {
  return runRoute(request, async () => {
    const body = await request.json();
    const user = await authorizeRequest(request, body?.action === "stage" ? "sales:update" : "sales:approve");
    const { id } = await params;
    return { data: await changeMouldingOrder(id, body, user.id) };
  });
}
