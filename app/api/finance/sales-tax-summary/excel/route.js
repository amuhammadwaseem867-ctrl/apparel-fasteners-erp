import { NextResponse } from "next/server";

import { authorizeRequest } from "@/server/core/api/request";
import { handleApiError } from "@/server/core/errors/error-handler";
import { resolveRequestId } from "@/server/core/utils/request-id";
import { salesTaxSummaryWorkbook } from "@/server/finance/sales-tax-summary";

/* GET ?month=YYYY-MM: the sales tax summary as .xlsx, in the owner's layout (D-119). finance:view. */
export async function GET(request) {
  const requestId = resolveRequestId(request.headers.get("x-request-id"));
  try {
    await authorizeRequest(request, "finance:view");
    const { buffer, fileName } = await salesTaxSummaryWorkbook(new URL(request.url).searchParams.get("month") ?? "");
    return new NextResponse(buffer, { status: 200, headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" } });
  } catch (error) {
    const handled = handleApiError(error, requestId);
    return NextResponse.json(handled.body, { status: handled.status });
  }
}
