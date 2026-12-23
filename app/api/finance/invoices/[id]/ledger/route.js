import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { updateInvoiceLedger } from "@/server/finance/finance.service";

/* POST: "Update customer ledger" (D-104): the issued invoice into the customer ledger at its current amounts (finance:approve). */
export function POST(request, { params }) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "finance:approve");
    const { id } = await params;
    return { data: await updateInvoiceLedger(id, user.id) };
  });
}
