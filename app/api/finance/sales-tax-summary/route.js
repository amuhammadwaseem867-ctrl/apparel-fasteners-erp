import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { getSalesTaxSummary } from "@/server/finance/sales-tax-summary";

/* GET ?month=YYYY-MM: the month's sales tax invoices and totals (D-119). finance:view. */
export function GET(request) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "finance:view");
    return { data: await getSalesTaxSummary(new URL(request.url).searchParams.get("month") ?? "") };
  });
}
