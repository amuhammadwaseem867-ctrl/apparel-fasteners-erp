import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { updateMouldingLedger } from "@/server/moulding/moulding.service";

/* POST: "Update to ledger" (D-120): the delivered moulding order's invoice into the customer ledger. finance:approve. */
export function POST(request, { params }) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "finance:approve");
    const { id } = await params;
    return { data: await updateMouldingLedger(id, user.id) };
  });
}

/* DELETE: takes it out of the customer ledger (D-120). finance:approve. */
export function DELETE(request, { params }) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "finance:approve");
    const { id } = await params;
    return { data: await updateMouldingLedger(id, user.id, true) };
  });
}
