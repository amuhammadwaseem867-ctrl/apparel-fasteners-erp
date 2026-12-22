import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { getStockReport } from "@/server/inventory/stock-report.service";

/* GET: the stock report, section by section, from the live stock (D-093). */
export function GET(request) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "inventory:view");
    return { data: await getStockReport() };
  });
}
