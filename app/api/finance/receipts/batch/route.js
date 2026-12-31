import { authorizeRequest, parseRequestBody } from "@/server/core/api/request";
import { runRoute } from "@/server/core/api/route";
import { recordReceiptBatch } from "@/server/finance/finance.service";
import { receiptBatchSchema } from "@/server/finance/finance.validation";

/* POST: one payment spread over the customer's invoices, the rest on account (D-113). finance:create. */
export function POST(request) {
  return runRoute(request, async () => {
    const user = await authorizeRequest(request, "finance:create");
    const input = await parseRequestBody(request, receiptBatchSchema);
    return { data: await recordReceiptBatch(input, user.id), status: 201 };
  });
}
