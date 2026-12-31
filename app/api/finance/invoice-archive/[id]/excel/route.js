import { NextResponse } from "next/server";

import { authorizeRequest } from "@/server/core/api/request";
import { handleApiError } from "@/server/core/errors/error-handler";
import { resolveRequestId } from "@/server/core/utils/request-id";
import { archivedInvoiceWorkbook } from "@/server/moulding/moulding-invoice-excel";

/* GET: an archived invoice (e.g. INJ-26-041) as .xlsx (D-116). finance:view. */
export async function GET(request, { params }) {
  const requestId = resolveRequestId(request.headers.get("x-request-id"));
  try {
    await authorizeRequest(request, "finance:view");
    const { id } = await params;
    const { buffer, fileName } = await archivedInvoiceWorkbook(id);
    return new NextResponse(buffer, { status: 200, headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" } });
  } catch (error) {
    const handled = handleApiError(error, requestId);
    return NextResponse.json(handled.body, { status: handled.status });
  }
}
