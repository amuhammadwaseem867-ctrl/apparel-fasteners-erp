/*
 * D-080: the invoice archive records old documents as written; importing
 * again replaces a document by number; a customer is linked by name; it
 * never creates ERP invoices, orders, receipts or khata lines.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { db } from "../../server/core/database/client.ts";
import { getArchivedInvoice, importArchivedInvoices, listArchivedInvoices, setArchivedInvoiceCustomer } from "../../server/finance/invoice-archive.service.ts";
import { createCustomer } from "../../server/sales/sales.service.ts";

const counts = async () => {
  const [row] = await db.runtime().query(db.raw.sql`
    select (select count(*) from erp_invoices)::text as invoices, (select count(*) from erp_sales_orders)::text as orders,
      (select count(*) from erp_customer_receipts)::text as receipts, (select count(*) from erp_customer_ledger_entries)::text as khata,
      (select count(*) from erp_journal_entries)::text as journal
  `.returnsRow({ invoices: "pg/text@1", orders: "pg/text@1", receipts: "pg/text@1", khata: "pg/text@1", journal: "pg/text@1" }).build());
  return row;
};

test("archive: import as written, replace by number, link the customer, list totals, name a customer", async () => {
  const actor = randomUUID();
  const run = Date.now().toString(36).toUpperCase();
  const customer = await createCustomer({ code: `IA-${run}`, name: `Archive Customer ${run}` }, actor);
  const before = await counts();
  const doc = (number, extra = {}) => ({
    number, kind: "SALES_TAX", date: "2026-09-05", customerName: `archive customer ${run} `, customerNtn: "123", customerPo: "PO-1",
    subtotal: 1000, taxTotal: 180, totalAmount: 1180, notes: ["read from the file"], file: `INV# ${number}.xlsx`,
    lines: [
      { description: "#5 Metal Zipper Open End", tapeColor: "Black", finish: "Antique Brass", size: "24 Inch", unit: "PCS", quantity: 20, rate: 40, amount: 800 },
      { description: "Courier charges", unit: "Lot", quantity: 1, rate: null, amount: 200 },
    ],
    ...extra,
  });
  const first = await importArchivedInvoices({ invoices: [doc(`AF-${run}`), doc(`OS-${run}`, { kind: "ORDER_SHEET", customerName: "", subtotal: 0, taxTotal: 0, totalAmount: 0, lines: [{ description: "Zipper", unit: "Pcs", quantity: 5 }] })] }, actor);
  assert.deepEqual([first.saved, first.linked], [2, 1], "the name matches the customer whatever the case or spaces");
  const again = await importArchivedInvoices({ invoices: [doc(`AF-${run}`, { subtotal: 1100, totalAmount: 1280, lines: [{ description: "Changed", unit: "Pcs", quantity: 1, rate: 1100, amount: 1100 }] })] }, actor);
  assert.equal(again.saved, 1);

  const list = await listArchivedInvoices({ search: run });
  assert.equal(list.invoices.length, 2);
  const af = list.invoices.find((row) => row.number === `AF-${run}`);
  assert.deepEqual([af.customerId, af.subtotal, af.lines], [customer.id, "1100", "1"], "replaced, not added twice; the customer stays linked");
  assert.deepEqual([list.totals.count, list.totals.subtotal], ["2", "1100"]);
  assert.equal((await listArchivedInvoices({ search: run, kind: "ORDER_SHEET" })).invoices.length, 1);

  const detail = await getArchivedInvoice(af.id);
  assert.deepEqual(detail.lines.map((line) => [line.description, line.amount]), [["Changed", "1100"]]);
  assert.equal(detail.customerNtn, "123");
  const os = list.invoices.find((row) => row.number === `OS-${run}`);
  assert.equal(os.customerId, "");
  const named = await setArchivedInvoiceCustomer(os.id, { customerName: `Archive Customer ${run}` }, actor);
  assert.equal(named.customerId, customer.id);
  assert.deepEqual(await counts(), before, "no ERP invoice, order, receipt, khata line or journal entry");
});
