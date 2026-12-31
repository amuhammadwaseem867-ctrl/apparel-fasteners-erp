import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { archivedInvoiceCosting } from "@/server/costing/costing.service";
import { getArchivedInvoice } from "@/server/finance/invoice-archive.service";

/* GET: the material an archived invoice's order takes (D-118), for its order sheet. Calculates only. */
export function GET(request, { params }) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "finance:view");
    const { id } = await params;
    return { data: await archivedInvoiceCosting(await getArchivedInvoice(id)) };
  });
}
