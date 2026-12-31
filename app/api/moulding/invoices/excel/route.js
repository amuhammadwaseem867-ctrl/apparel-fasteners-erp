import { NextResponse } from "next/server";

import { authorizeRequest } from "@/server/core/api/request";
import { handleApiError } from "@/server/core/errors/error-handler";
import { resolveRequestId } from "@/server/core/utils/request-id";
import { mouldingInvoicesWorkbook } from "@/server/moulding/moulding-invoice-excel";

/* GET ?search=: every moulding invoice in one .xlsx, a row per line (D-116). finance:view, as the list. */
export async function GET(request) {
  const requestId = resolveRequestId(request.headers.get("x-request-id"));
  try {
    await authorizeRequest(request, "finance:view");
    const search = (new URL(request.url).searchParams.get("search") ?? "").slice(0, 120);
    const { buffer, fileName } = await mouldingInvoicesWorkbook(search);
    return new NextResponse(buffer, { status: 200, headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" } });
  } catch (error) {
    const handled = handleApiError(error, requestId);
    return NextResponse.json(handled.body, { status: handled.status });
  }
}
