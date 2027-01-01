/*
 * D-079: injection moulding is a separate section. Items (products and raw
 * material) have their own stock with a kept history; orders are numbered
 * INJ-YY-NNNN, edited only as drafts, confirmed, moved through the
 * (provisional) stages and cancelled; nothing touches the zipper tables.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { db } from "../../server/core/database/client.ts";
import {
  changeMouldingOrder, createMouldingItem, createMouldingOrder, getMouldingItem, getMouldingOrder,
  listMouldingItems, listMouldingOrders, recordMouldingStock, updateMouldingItem, updateMouldingOrder,
} from "../../server/moulding/moulding.service.ts";
import { createCustomer } from "../../server/sales/sales.service.ts";

const actor = randomUUID();
const run = Date.now().toString(36).toUpperCase();
const PICTURE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const zipperCounts = async () => {
  const [row] = await db.runtime().query(db.raw.sql`
    select (select count(*) from erp_sales_orders)::text as orders, (select count(*) from erp_invoices)::text as invoices,
      (select count(*) from erp_products)::text as products, (select count(*) from erp_stock_movements)::text as stock
  `.returnsRow({ orders: "pg/text@1", invoices: "pg/text@1", products: "pg/text@1", stock: "pg/text@1" }).build());
  return row;
};
const expectCode = async (promise, code) => assert.rejects(promise, (error) => error.code === code || error.name === "ZodError" && code === "ZOD");

test("moulding items: products and raw material, a picture, unique codes, own stock with history", async () => {
  const before = await zipperCounts();
  const tipping = await createMouldingItem({ code: `TIP-${run}`, name: "Plastic tipping", kind: "PRODUCT", category: "Tipping", color: "Black", size: "12 mm", unit: "Pcs", unitPrice: 1.25, minimumStock: 100, image: PICTURE }, actor);
  assert.equal(tipping.image, PICTURE);
  assert.equal(tipping.onHand, "0");
  await expectCode(createMouldingItem({ code: `TIP-${run}`, name: "Again", category: "Tipping" }, actor), "MOULDING_ITEM_CODE_TAKEN");
  await expectCode(createMouldingItem({ code: `BAD-${run}`, name: "Bad picture", category: "Tipping", image: "data:text/html;base64,PGI+" }, actor), "ZOD");
  const granules = await createMouldingItem({ code: `PP-${run}`, name: "PP granules", kind: "RAW_MATERIAL", category: "Plastic granules", unit: "Kg" }, actor);

  await recordMouldingStock({ itemId: tipping.id, movementType: "RECEIPT", quantity: 500, reference: "GRN-1" }, actor);
  await recordMouldingStock({ itemId: tipping.id, movementType: "ISSUE", quantity: 120, reference: "INJ test" }, actor);
  await expectCode(recordMouldingStock({ itemId: tipping.id, movementType: "ISSUE", quantity: 1000 }, actor), "MOULDING_STOCK_INSUFFICIENT");
  const counted = await recordMouldingStock({ itemId: tipping.id, movementType: "ADJUSTMENT", quantity: 375, note: "count" }, actor);
  assert.deepEqual([counted.onHand, counted.change], ["375", -5]);
  await expectCode(recordMouldingStock({ itemId: tipping.id, movementType: "ADJUSTMENT", quantity: 375 }, actor), "MOULDING_STOCK_UNCHANGED");
  const detail = await getMouldingItem(tipping.id);
  assert.equal(detail.onHand, "375");
  assert.deepEqual(detail.movements.map((row) => [row.movementType, Number(row.quantity), Number(row.balanceAfter)]), [["ADJUSTMENT", -5, 375], ["ISSUE", -120, 380], ["RECEIPT", 500, 500]]);

  const kept = await updateMouldingItem(tipping.id, { code: `TIP-${run}`, name: "Plastic tipping 12mm", kind: "PRODUCT", category: "Tipping", unit: "Pcs", unitPrice: 1.3 }, actor);
  assert.equal(kept.image, PICTURE, "editing without a picture keeps it");
  const products = await listMouldingItems({ kind: "PRODUCT", search: run });
  assert.deepEqual(products.items.map((row) => row.code), [`TIP-${run}`]);
  assert.equal(products.items[0].hasImage, true);
  assert.deepEqual((await listMouldingItems({ kind: "RAW_MATERIAL", search: run })).items.map((row) => row.id), [granules.id]);
  assert.deepEqual(await zipperCounts(), before, "no zipper order, invoice, product or stock row");
});

test("moulding orders: INJ numbers, totals with GST, draft-only edits, confirm, stage and cancel", async () => {
  const before = await zipperCounts();
  const customer = await createCustomer({ code: `MO-${run}`, name: `Moulding customer ${run}` }, actor);
  const item = await createMouldingItem({ code: `WTS-${run}`, name: "Wax tagstring", category: "Wax tagstring", color: "Natural", size: "6 inch", unit: "Pcs", unitPrice: 2, image: PICTURE }, actor);
  const sheet = (lines, extra = {}) => ({ customerId: customer.id, customerPo: "PO-9", orderDate: "2026-12-16", deliveryDate: "2026-12-30", invoiceType: "SALES_TAX", paymentTermsDays: 30, lines, ...extra });
  const order = await createMouldingOrder(sheet([
    { itemId: item.id, productName: "Wax tagstring", color: "Natural", size: "6 inch", unit: "Pcs", quantity: 10000, unitPrice: 2 },
    { productName: "Plastic tipping (typed)", color: "Black", size: "12 mm", unit: "Pcs", quantity: 5000, unitPrice: 1.5 },
  ]), actor);
  assert.match(order.orderNumber, /^INJ-26-\d{4}$/);
  assert.equal(order.status, "DRAFT");
  assert.deepEqual([order.subtotal, order.taxTotal, order.totalAmount], ["27500.00", "4950.00", "32450.00"]);
  assert.deepEqual(order.lines.map((line) => [line.lineNo, line.productName, line.image === PICTURE]), [[1, "Wax tagstring", true], [2, "Plastic tipping (typed)", false]]);
  const next = await createMouldingOrder(sheet([{ productName: "Tipping", unit: "Pcs", quantity: 1 }], { invoiceType: "NON_TAX" }), actor);
  assert.equal(Number(next.orderNumber.slice(-4)), Number(order.orderNumber.slice(-4)) + 1, "the next order takes the next INJ number");
  assert.deepEqual([next.taxTotal, next.totalAmount], ["0.00", "0.00"], "non sales tax, no rate: no amounts");

  const edited = await updateMouldingOrder(order.id, sheet([{ itemId: item.id, productName: "Wax tagstring", unit: "Pcs", quantity: 12000, unitPrice: 2 }]), actor);
  assert.deepEqual([edited.lines.length, edited.subtotal], [1, "24000.00"]);
  await expectCode(changeMouldingOrder(order.id, { action: "stage", stage: "production" }, actor), "MOULDING_ORDER_NOT_CONFIRMED");
  const confirmed = await changeMouldingOrder(order.id, { action: "confirm" }, actor);
  assert.deepEqual([confirmed.status, confirmed.stage], ["CONFIRMED", "order-received"]);
  // D-117: a confirmed order (its invoice) can still be edited, and stays confirmed.
  const reEdited = await updateMouldingOrder(order.id, sheet([{ itemId: item.id, productName: "Wax tagstring", unit: "Pcs", quantity: 15000, unitPrice: 2 }]), actor);
  assert.deepEqual([reEdited.status, reEdited.lines[0].quantity, reEdited.subtotal], ["CONFIRMED", "15000", "30000.00"]);
  assert.equal((await changeMouldingOrder(order.id, { action: "stage", stage: "production" }, actor)).stage, "production");
  await expectCode(changeMouldingOrder(order.id, { action: "stage", stage: "plating" }, actor), "VALIDATION_FAILED");
  const cancelled = await changeMouldingOrder(next.id, { action: "cancel", reason: "Customer changed the order" }, actor);
  assert.equal(cancelled.status, "CANCELLED");
  assert.match(cancelled.notes, /Cancelled: Customer changed the order/);
  await expectCode(updateMouldingOrder(next.id, sheet([{ productName: "X", unit: "Pcs", quantity: 1 }]), actor), "MOULDING_ORDER_NOT_EDITABLE");

  const listed = await listMouldingOrders({ search: run });
  assert.deepEqual(listed.orders.map((row) => row.orderNumber).sort(), [order.orderNumber, next.orderNumber].sort());
  assert.equal((await getMouldingOrder(order.id)).customerName, `Moulding customer ${run}`);
  await expectCode(createMouldingOrder(sheet([{ productName: "X", unit: "Pcs", quantity: 1 }], { deliveryDate: "2026-12-01" }), actor), "ZOD");
  assert.deepEqual(await zipperCounts(), before, "no zipper order, invoice, product or stock row");
});

test("D-120: Order delivered, then Update to ledger posts the moulding invoice to the customer ledger", async () => {
  const { updateMouldingLedger } = await import("../../server/moulding/moulding.service.ts");
  const { getCustomerLedger, getCustomerAccount, openOldInvoices } = await import("../../server/finance/customer-account.service.ts");
  const { recordReceiptBatch, getReceivables } = await import("../../server/finance/finance.service.ts");
  const { receiptBatchSchema } = await import("../../server/finance/finance.validation.ts");
  const [admin] = await db.runtime().query(db.raw.sql`select id::text as id from erp_users order by "createdAt" limit 1`.returnsRow({ id: "pg/text@1" }).build());
  const customer = await createCustomer({ code: `ML-${run}`, name: `Moulding ledger ${run}` }, actor);
  const sheet = (quantity) => ({ customerId: customer.id, customerPo: "PO-L", orderDate: "2026-12-10", invoiceType: "SALES_TAX", paymentTermsDays: 30,
    lines: [{ productName: "Wax tagstring", unit: "Pcs", quantity, unitPrice: 2 }] });
  const order = await createMouldingOrder(sheet(10000), actor);
  await expectCode(updateMouldingLedger(order.id, admin.id), "MOULDING_ORDER_NOT_CONFIRMED");

  const delivered = await changeMouldingOrder(order.id, { action: "deliver" }, actor);
  assert.deepEqual([delivered.status, delivered.stage, delivered.inLedger], ["CONFIRMED", "delivered", false], "a draft is confirmed and delivered in one step");
  const posted = await updateMouldingLedger(order.id, admin.id);
  assert.deepEqual([posted.inLedger, posted.ledgerUpToDate, Number(posted.ledgerAmount)], [true, true, 23600], "20,000 + 18% GST");
  assert.equal((await updateMouldingLedger(order.id, admin.id)).ledgerAmount, posted.ledgerAmount, "pressing it again changes nothing");

  const ledger = await getCustomerLedger(customer.id);
  assert.deepEqual(ledger.rows.map((row) => [row.kind, row.reference, row.debit, row.balance]), [["MOULDING", order.orderNumber, "23600.00", "23600.00"]]);
  assert.equal((await getCustomerAccount(customer.id)).summary.balance, "23600.00");
  assert.equal((await getReceivables()).customers.find((row) => row.customerId === customer.id).total, "23600.00", "in Customer balances");
  assert.deepEqual((await openOldInvoices(customer.id)).map((row) => [row.reference, row.outstanding, row.moulding]), [[order.orderNumber, "23600.00", true]], "in Receive payment's list");

  // Edited: the ledger keeps its amount until Update to ledger again.
  const edited = await updateMouldingOrder(order.id, sheet(12000), actor);
  assert.deepEqual([edited.ledgerUpToDate, Number(edited.ledgerAmount), Number(edited.totalAmount)], [false, 23600, 28320]);
  const again = await updateMouldingLedger(order.id, admin.id);
  assert.deepEqual([again.ledgerUpToDate, Number(again.ledgerAmount)], [true, 28320]);

  // A payment against it (by its number); then it cannot be cancelled or taken out.
  await recordReceiptBatch(receiptBatchSchema.parse({ customerId: customer.id, receiptDate: "2026-12-20", method: "CASH", amount: 10000, idempotencyKey: randomUUID(),
    allocations: [{ ledgerReference: order.orderNumber, amount: 10000 }] }), admin.id);
  assert.equal((await getCustomerAccount(customer.id)).summary.balance, "18320.00");
  await expectCode(updateMouldingLedger(order.id, admin.id, true), "MOULDING_ORDER_HAS_PAYMENTS");
  await expectCode(changeMouldingOrder(order.id, { action: "cancel", reason: "test cancel" }, actor), "MOULDING_ORDER_HAS_PAYMENTS");

  // Another order, taken out again and cancelled: the ledger follows.
  const second = await createMouldingOrder(sheet(1000), actor);
  await changeMouldingOrder(second.id, { action: "deliver" }, actor);
  await updateMouldingLedger(second.id, admin.id);
  const cancelled = await changeMouldingOrder(second.id, { action: "cancel", reason: "customer cancelled" }, actor);
  assert.deepEqual([cancelled.status, cancelled.inLedger], ["CANCELLED", false], "a cancelled order leaves the ledger");
  assert.equal((await getCustomerAccount(customer.id)).summary.balance, "18320.00");
});
