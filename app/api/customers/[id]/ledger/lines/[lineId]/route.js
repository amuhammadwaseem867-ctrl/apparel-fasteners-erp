import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { AppError } from "@/server/core/errors/app-error";
import { deleteOldLedgerLine, updateOldLedgerLine } from "@/server/finance/customer-account.service";

/* An old customer ledger line (D-108): correct it (PATCH) or delete it (DELETE). finance:approve, as the ledger. */
export function PATCH(request, { params }) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "finance:approve");
    const { id, lineId } = await params;
    let body;
    try {
      body = await request.json();
    } catch (cause) {
      throw new AppError("Request body must be valid JSON.", { code: "INVALID_JSON", status: 400, cause });
    }
    return { data: await updateOldLedgerLine(id, lineId, body, user.id) };
  });
}

export function DELETE(request, { params }) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "finance:approve");
    const { id, lineId } = await params;
    return { data: await deleteOldLedgerLine(id, lineId, user.id) };
  });
}
