import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { getMouldingItem, updateMouldingItem } from "@/server/moulding/moulding.service";

export function GET(request, { params }) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "products:view");
    const { id } = await params;
    return { data: await getMouldingItem(id) };
  });
}

export function PUT(request, { params }) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "products:update");
    const { id } = await params;
    return { data: await updateMouldingItem(id, await request.json(), user.id) };
  });
}
