import { authorizeRequest } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { listArchivedInvoices } from "@/server/finance/invoice-archive.service";

/* Invoice archive (D-080): documents from before the ERP, a record only. */
export function GET(request) {
  return runRoute(request, async () => {
    await authorizeRequest(request, "finance:view");
    return { data: await listArchivedInvoices(Object.fromEntries(new URL(request.url).searchParams)) };
  });
}
