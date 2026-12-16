import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { recordMouldingStock } from "@/server/moulding/moulding.service";

/* POST { itemId, movementType: RECEIPT | ISSUE | ADJUSTMENT, quantity, reference, note }. An adjustment (a count) needs inventory:adjust. */
export function POST(request) {
  return runRoute(request, async () => {
    const body = await request.json();
    const user = await authorizeRequest(request, body?.movementType === "ADJUSTMENT" ? "inventory:adjust" : "inventory:create");
    return { data: await recordMouldingStock(body, user.id), status: 201 };
  });
}
