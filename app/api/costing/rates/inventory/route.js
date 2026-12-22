import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { inventoryRateSuggestions } from "@/server/costing/inventory-rates";

/* GET: costing rates suggested from the inventory's item prices (D-097). Reads only. */
export function GET(request) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "sales:view");
    return { data: await inventoryRateSuggestions() };
  });
}
