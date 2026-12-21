import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { getArchivedInvoice, setArchivedInvoiceCustomer } from "@/server/finance/invoice-archive.service";

export function GET(request, { params }) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "finance:view");
    const { id } = await params;
    return { data: await getArchivedInvoice(id) };
  });
}

/* PATCH { customerName }: name the customer (e.g. an order sheet that had none). */
export function PATCH(request, { params }) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "finance:create");
    const { id } = await params;
    return { data: await setArchivedInvoiceCustomer(id, await request.json(), user.id) };
  });
}
