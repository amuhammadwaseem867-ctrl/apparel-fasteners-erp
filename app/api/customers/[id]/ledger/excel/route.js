import { NextResponse } from "next/server";

import { authorizeRequest } from "@/server/core/api/request";
import { parseQuery } from "@/server/core/api/route";
import { handleApiError } from "@/server/core/errors/error-handler";
import { resolveRequestId } from "@/server/core/utils/request-id";
import { customerLedgerWorkbook } from "@/server/finance/customer-ledger-excel";
import { ledgerQuerySchema } from "@/server/finance/finance.validation";

/* GET ?from=&to=: the customer's ledger as .xlsx (D-105), as the printed ledger. finance:view. */
export async function GET(request, { params }) {
  const requestId = resolveRequestId(request.headers.get("x-request-id"));
  try {
    await authorizeRequest(request, "finance:view");
    const { id } = await params;
    const { buffer, fileName } = await customerLedgerWorkbook(id, parseQuery(request, ledgerQuerySchema));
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
