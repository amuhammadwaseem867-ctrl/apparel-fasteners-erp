import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { db } from "../../server/core/database/client.ts";

import { changeInvoice, createManualInvoice, getInvoice, updateInvoiceLedger, updateManualInvoice } from "../../server/finance/finance.service.ts";
import { manualInvoiceSchema } from "../../server/finance/finance.validation.ts";
import { createCustomer, getSalesOrder } from "../../server/sales/sales.service.ts";
import { formatOrderNumber } from "../../lib/orders/orderNumber.js";

const run = `IF${Date.now().toString(36).toUpperCase()}`;
const actor = randomUUID();
const ctx = {};
const lines = [
  { product: "#5 Metal Zipper Open End", finish: "Antique Brass", teethType: "Plain Teeth", tapeColor: "Black", size: "24 Inch", unit: "Pcs", quantity: 1000, unitPrice: 42 },
  { product: "#3 Nylon Zipper Close End", finish: "Shiny Silver", tapeColor: "Navy", size: "7 Inch", unit: "Pcs", quantity: 500, unitPrice: 10.5 },
];
const invoice = (extra = {}, sheet = {}) => createManualInvoice(manualInvoiceSchema.parse({
  idempotencyKey: randomUUID(), paymentTermsDays: 30, ...extra,
  sheet: { customerId: ctx.customer.id, customerPo: `PO-${run}`, orderDate: "2026-10-20", lines, ...sheet },
}), actor);

test.before(async () => {
  ctx.customer = await createCustomer({ code: `IF-${run}`, name: `Invoice first ${run}` }, actor);
});

test("order numbers are AF7-<year>-<serial>; only the year part changes", () => {
  assert.equal(formatOrderNumber("2026-10-20", 1), "AF7-26-0001");
  assert.equal(formatOrderNumber("2026-12-31", 154), "AF7-26-0154");
  assert.equal(formatOrderNumber("2027-01-02", 155), "AF7-27-0155");
});

test("a manual invoice makes the draft order and invoice under one number, at 18% sales tax", async () => {
  const created = await invoice();
  assert.match(created.invoiceNumber, /^AF7-26-\d{4}$/);
  assert.equal(created.status, "DRAFT");
  assert.equal(created.shipmentId, null);
  assert.equal(created.salesOrderNumber, created.invoiceNumber, "one number for the invoice and the order");
  assert.deepEqual(created.lines.map((line) => [line.quantity, line.unitPrice, line.taxPercent]), [["1000", "42", 18], ["500", "10.5", 18]]);
  // 42000 + 5250 = 47250; GST 18% = 8505; total 55755.
  assert.deepEqual([created.subtotal, created.taxTotal, created.totalAmount], ["47250.00", "8505.00", "55755.00"]);
  const order = await getSalesOrder(created.salesOrderId);
  assert.equal(order.status, "DRAFT");
  assert.equal(order.orderNumber, created.invoiceNumber);
  assert.deepEqual(order.lines.map((line) => [line.tapeColor, line.finish, line.size]), [["Black", "Antique Brass", "24 Inch"], ["Navy", "Shiny Silver", "7 Inch"]]);

  const next = await invoice({ invoiceType: "NON_TAX" });
  const serial = (number) => Number(number.slice(-4));
  assert.equal(serial(next.invoiceNumber), serial(created.invoiceNumber) + 1, "the next order takes the next serial");
  assert.deepEqual([next.taxTotal, next.totalAmount], ["0.00", "47250.00"], "non sales tax: no GST");
  ctx.first = created;
  ctx.second = next;
});

test("approving the invoice confirms the order; cancelling a draft cancels it", async () => {
  const issued = await changeInvoice(ctx.first.id, "issue", "", actor);
  assert.equal(issued.status, "ISSUED");
  assert.equal((await getSalesOrder(ctx.first.salesOrderId)).status, "APPROVED", "the order goes to Orders, ready for production");

  await changeInvoice(ctx.second.id, "cancel", "Customer changed the order", actor);
  assert.equal((await getSalesOrder(ctx.second.salesOrderId)).status, "CANCELLED");
});

test("a 2027 invoice changes only the year; the serial runs on; every line needs a rate", async () => {
  const before = await invoice();
  const later = await invoice({}, { orderDate: "2027-01-05" });
  assert.match(later.invoiceNumber, /^AF7-27-\d{4}$/);
  assert.equal(Number(later.invoiceNumber.slice(-4)), Number(before.invoiceNumber.slice(-4)) + 1, "the count does not restart");
  assert.equal(later.dueDate, "2027-02-04");
  assert.equal(manualInvoiceSchema.safeParse({
    idempotencyKey: randomUUID(), sheet: { customerId: ctx.customer.id, orderDate: "2026-10-20", lines: [{ ...lines[0], unitPrice: 0 }] },
  }).success, false);
  assert.equal((await getInvoice(later.id)).invoiceNumber, later.invoiceNumber);
});

test("a draft invoice is edited together with its order sheet; an approved one too until production (D-104)", async () => {
  const draft = await invoice();
  const edited = await updateManualInvoice(draft.id, manualInvoiceSchema.parse({
    idempotencyKey: randomUUID(), invoiceType: "NON_TAX", paymentTermsDays: 15,
    sheet: { customerId: ctx.customer.id, orderDate: "2026-10-21", lines: [{ ...lines[0], quantity: 2000 }] },
  }), actor);
  assert.equal(edited.invoiceNumber, draft.invoiceNumber, "the number stays");
  assert.deepEqual([edited.lines.length, edited.lines[0].quantity, edited.totalAmount, edited.dueDate], [1, "2000", "84000.00", "2026-11-05"]);
  const order = await getSalesOrder(draft.salesOrderId);
  assert.deepEqual([order.lines.length, String(order.lines[0].quantity), order.orderDate], [1, "2000", "2026-10-21"]);

  await changeInvoice(draft.id, "issue", "", actor);
  const afterIssue = await updateManualInvoice(draft.id, manualInvoiceSchema.parse({ idempotencyKey: randomUUID(), sheet: { customerId: ctx.customer.id, orderDate: "2026-10-21", lines: [{ ...lines[0], quantity: 1000 }] } }), actor);
  assert.deepEqual([afterIssue.status, afterIssue.lines[0].quantity], ["ISSUED", "1000"], "a confirmed invoice is edited, still confirmed");
  assert.equal((await getSalesOrder(draft.salesOrderId)).status, "APPROVED");
});

test("D-104: the customer ledger gets an invoice only by Update customer ledger, and follows its edits", async () => {
  const { ledgerFor } = await import("../../server/finance/customer-ledger.ts").catch(() => ({}));
  const { db } = await import("../../server/core/database/client.ts");
  const ar = async (id) => Number((await db.runtime().query(db.raw.sql`
    select coalesce(sum(jl.debit - jl.credit), 0)::text as n from erp_journal_entries je join erp_journal_lines jl on jl."entryId" = je.id
    join erp_ledger_accounts la on la.id = jl."accountId" where je."sourceType" = 'Invoice' and je."sourceId" = ${id}::uuid and la."systemKey" = 'AR'
  `.returnsRow({ n: "pg/text@1" }).build()))[0].n);
  void ledgerFor;
  const draft = await invoice();
  await changeInvoice(draft.id, "issue", "", actor);
  assert.equal(await ar(draft.id), 0, "confirming posts nothing");
  const first = await updateInvoiceLedger(draft.id, actor);
  assert.deepEqual([first.inLedger, first.ledgerUpToDate, Number(first.ledgerAmount)], [true, true, Number(first.totalAmount)]);
  assert.equal(await ar(draft.id), Number(first.totalAmount));
  const again = await updateInvoiceLedger(draft.id, actor);
  assert.equal(await ar(again.id), Number(first.totalAmount), "pressing it again changes nothing");

  const edited = await updateManualInvoice(draft.id, manualInvoiceSchema.parse({ idempotencyKey: randomUUID(), sheet: { customerId: ctx.customer.id, orderDate: "2026-10-20", lines: [{ ...lines[0], quantity: 3000 }] } }), actor);
  assert.deepEqual([edited.ledgerUpToDate, Number(edited.ledgerAmount)], [false, Number(first.totalAmount)], "the ledger keeps its amount until updated");
  const updated = await updateInvoiceLedger(draft.id, actor);
  assert.deepEqual([updated.ledgerUpToDate, Number(updated.ledgerAmount)], [true, Number(edited.totalAmount)]);
  assert.equal(await ar(draft.id), Number(edited.totalAmount), "the old posting reversed, the new amount posted");
});

test("production for an approved invoice carries the order's number", async () => {
  const { sendOrderToProduction } = await import("../../server/sales/order-trace.service.ts");
  const fresh = await invoice();
  await changeInvoice(fresh.id, "issue", "", actor);
  const trace = await sendOrderToProduction(fresh.salesOrderId, actor);
  assert.deepEqual(trace.production.map((item) => item.orderNumber).sort(), [`${fresh.invoiceNumber}-1`, `${fresh.invoiceNumber}-2`]);
  // D-115: still editable in production; the order's lines keep their ids, so production stays linked.
  const before = (await getSalesOrder(fresh.salesOrderId)).lines.map((line) => line.id).sort();
  const edited = await updateManualInvoice(fresh.id, manualInvoiceSchema.parse({ idempotencyKey: randomUUID(), sheet: { customerId: ctx.customer.id, orderDate: "2026-10-20", lines: lines.map((line, index) => (index === 0 ? { ...line, quantity: line.quantity + 100 } : line)) } }), actor);
  assert.ok(Number(edited.totalAmount) > Number(fresh.totalAmount), "the edit is saved");
  const after = await getSalesOrder(fresh.salesOrderId);
  assert.deepEqual(after.lines.map((line) => line.id).sort(), before, "the same order lines, edited in place");
  const linked = (await db.runtime().query(db.raw.sql`
    select count(*)::text as n from erp_production_orders p join erp_sales_order_lines l on l.id = p."salesOrderLineId" where p."salesOrderId" = ${fresh.salesOrderId}::uuid
  `.returnsRow({ n: "pg/text@1" }).build()))[0].n;
  assert.equal(Number(linked), 2, "both production orders still point at their lines");
  // A line already in production cannot be dropped.
  await assert.rejects(updateManualInvoice(fresh.id, manualInvoiceSchema.parse({ idempotencyKey: randomUUID(), sheet: { customerId: ctx.customer.id, orderDate: "2026-10-20", lines: lines.slice(0, 1) } }), actor),
    (error) => error.code === "SALES_ORDER_LINE_IN_USE");
});
