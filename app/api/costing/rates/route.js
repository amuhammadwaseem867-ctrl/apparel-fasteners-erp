import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { AppError } from "@/server/core/errors/app-error";
import { deleteMonthRates, getCostingRates, listRateMonths, monthSchema, setCostingRates } from "@/server/costing/costing.service";

/*
 * Costing rates (D-055): read with sales:view, change with sales:update while being tried out.
 * ?month=YYYY-MM reads or saves that month's own rates (D-080); without it, the general rates.
 */
function monthParam(request) {
  const month = new URL(request.url).searchParams.get("month") ?? "";
  if (!month) return null;
  const parsed = monthSchema.safeParse(month);
  if (!parsed.success) throw new AppError("Use a month like 2026-11.", { code: "VALIDATION_FAILED", status: 400 });
  return parsed.data;
}

export function GET(request) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "sales:view");
    const month = monthParam(request);
    const [rates, months] = await Promise.all([getCostingRates(month), listRateMonths()]);
    return { data: { ...rates, months } };
  });
}

export function PUT(request) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "sales:update");
    const month = monthParam(request);
    let body;
    try {
      body = await request.json();
    } catch (cause) {
      throw new AppError("Request body must be valid JSON.", { code: "INVALID_JSON", status: 400, cause });
    }
    const rates = await setCostingRates(body, user.id, month);
    return { data: { ...rates, months: await listRateMonths() } };
  });
}

export function DELETE(request) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "sales:update");
    const month = monthParam(request);
    if (!month) throw new AppError("Name the month whose own rates to remove.", { code: "VALIDATION_FAILED", status: 400 });
    const rates = await deleteMonthRates(month, user.id);
    return { data: { ...rates, months: await listRateMonths() } };
  });
}
