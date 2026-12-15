import { NextResponse } from "next/server";

import { authorizeRequest } from "@/server/core/api/request";
import { handleApiError } from "@/server/core/errors/error-handler";
import { resolveRequestId } from "@/server/core/utils/request-id";
import { invoiceWorkbook } from "@/server/finance/invoice-excel";

/* GET: the invoice as an .xlsx file (D-067). finance:view, like reading the invoice. */
export async function GET(request, { params }) {
  const requestId = resolveRequestId(request.headers.get("x-request-id"));
  try {
    await authorizeRequest(request, "finance:view");
    const { id } = await params;
    const { buffer, fileName } = await invoiceWorkbook(id);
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
