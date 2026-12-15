import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { getMonthlySummary } from "@/server/sales/monthly-summary.service";

/* Order history by month (D-064). */
export function GET(request) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "sales:view");
    return { data: await getMonthlySummary(Object.fromEntries(new URL(request.url).searchParams)) };
  });
}
