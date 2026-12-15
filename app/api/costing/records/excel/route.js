import { NextResponse } from "next/server";

import { authorizeRequest } from "@/server/core/api/request";
import { handleApiError } from "@/server/core/errors/error-handler";
import { resolveRequestId } from "@/server/core/utils/request-id";
import { costingHistoryWorkbook } from "@/server/costing/costing-excel";

/* GET: the costing history (the page's filters, every page) as .xlsx (D-068). sales:view, like the Costing history page. */
export async function GET(request) {
  const requestId = resolveRequestId(request.headers.get("x-request-id"));
  try {
    await authorizeRequest(request, "sales:view");
    const { buffer, fileName } = await costingHistoryWorkbook(Object.fromEntries(new URL(request.url).searchParams));
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const handled = handleApiError(error, requestId);
    return NextResponse.json(handled.body, { status: handled.status });
  }
}
