import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { AppError } from "@/server/core/errors/app-error";
import { refreshInvoiceCosting } from "@/server/costing/costing.service";
import { getArchivedInvoice, setArchivedInvoiceCustomer, updateArchivedInvoice } from "@/server/finance/invoice-archive.service";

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

/* PUT: edit the document (D-117); its costing is worked out again. finance:create, as naming its customer. */
export function PUT(request, { params }) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "finance:create");
    const { id } = await params;
    let body;
    try {
      body = await request.json();
    } catch (cause) {
      throw new AppError("Request body must be valid JSON.", { code: "INVALID_JSON", status: 400, cause });
    }
    const { invoice, costing } = await updateArchivedInvoice(id, body, user.id);
    await refreshInvoiceCosting(costing, user.id);
    return { data: invoice };
  });
}
