import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { AppError } from "@/server/core/errors/app-error";
import { getMouldingCostRates, setMouldingCostRates } from "@/server/costing/costing.service";

/* Injection moulding cost rates (D-107): read with sales:view, change with sales:update, as the costing rates. */
export function GET(request) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "sales:view");
    return { data: await getMouldingCostRates() };
  });
}

export function PUT(request) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "sales:update");
    let body;
    try {
      body = await request.json();
    } catch (cause) {
      throw new AppError("Request body must be valid JSON.", { code: "INVALID_JSON", status: 400, cause });
    }
    return { data: await setMouldingCostRates(body, user.id) };
  });
}
