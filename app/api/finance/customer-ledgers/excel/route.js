import { NextResponse } from "next/server";

import { authorizeRequest } from "@/server/core/api/request";
import { parseQuery } from "@/server/core/api/route";
import { handleApiError } from "@/server/core/errors/error-handler";
import { resolveRequestId } from "@/server/core/utils/request-id";
import { allCustomerLedgersWorkbook } from "@/server/finance/all-ledgers-excel";
import { ledgerQuerySchema } from "@/server/finance/finance.validation";

/* GET ?from=&to=: every customer's ledger in one .xlsx (D-109): a summary, then a sheet per customer. finance:view. */
export async function GET(request) {
  const requestId = resolveRequestId(request.headers.get("x-request-id"));
  try {
    await authorizeRequest(request, "finance:view");
    // ?balances=true: the Customer Summary alone, each customer's balance (D-109).
    const balancesOnly = new URL(request.url).searchParams.get("balances") === "true";
    const { buffer, fileName } = await allCustomerLedgersWorkbook(parseQuery(request, ledgerQuerySchema), { balancesOnly });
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
