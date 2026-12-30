import { NextResponse } from "next/server";

import { authorizeRequest } from "@/server/core/api/request";
import { parseQuery } from "@/server/core/api/route";
import { handleApiError } from "@/server/core/errors/error-handler";
import { resolveRequestId } from "@/server/core/utils/request-id";
import { allCustomerLedgersWorkbook } from "@/server/finance/all-ledgers-excel";
import { receivablesWorkbook } from "@/server/finance/receivables-excel";
import { ledgerQuerySchema } from "@/server/finance/finance.validation";

/* GET ?from=&to=: every customer's ledger in one .xlsx (D-109): a summary, then a sheet per customer. finance:view. */
export async function GET(request) {
  const requestId = resolveRequestId(request.headers.get("x-request-id"));
  try {
    await authorizeRequest(request, "finance:view");
    // ?balances=true: each customer's balance with the ageing days (D-111).
    const balancesOnly = new URL(request.url).searchParams.get("balances") === "true";
    // D-111: the balances are the Customer balances page's table, with its ageing days.
    const { buffer, fileName } = balancesOnly ? await receivablesWorkbook() : await allCustomerLedgersWorkbook(parseQuery(request, ledgerQuerySchema));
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
