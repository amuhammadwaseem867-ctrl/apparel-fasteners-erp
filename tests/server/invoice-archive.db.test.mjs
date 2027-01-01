/*
 * D-090: the invoice archive records old documents as written; importing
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

test("D-100: the invoices list shows archived invoices in the same date sequence, only when asked, never in balance filters", async () => {
  const { listInvoices } = await import("../../server/finance/finance.service.ts");
  const { invoiceQuerySchema } = await import("../../server/finance/finance.validation.ts");
  const { importArchivedInvoices } = await import("../../server/finance/invoice-archive.service.ts");
  const number = `SEQ-${Date.now().toString(36).toUpperCase()}`;
  await importArchivedInvoices({ invoices: [{ number, kind: "SALES_TAX", date: "2026-09-02", customerName: "", subtotal: 100, taxTotal: 18, totalAmount: 118, lines: [{ description: "Zipper", unit: "Pcs", quantity: 1, rate: 100, amount: 100 }] }] }, randomUUID());
  const list = (query) => listInvoices(invoiceQuerySchema.parse({ search: number, pageSize: 50, ...query }));
  assert.equal((await list({})).invoices.length, 0, "not without includeArchive");
  const [row] = (await list({ includeArchive: "true" })).invoices;
  assert.deepEqual([row.invoiceNumber, row.source, row.status, row.invoiceDate, row.paymentStatus], [number, "ARCHIVE", "ISSUED", "2026-09-02", null]);
  assert.equal((await list({ includeArchive: "true", balance: "paid" })).invoices.length, 0, "no balance of its own");
  const all = (await listInvoices(invoiceQuerySchema.parse({ includeArchive: "true", pageSize: 100 }))).invoices;
  const dates = all.map((item) => item.invoiceDate);
  assert.deepEqual(dates, [...dates].sort().reverse(), "newest first, ERP and archive in one sequence");
});

test("D-107: injection moulding invoices and costings are listed under Injection moulding only", async () => {
  const { listInvoices } = await import("../../server/finance/finance.service.ts");
  const { invoiceQuerySchema } = await import("../../server/finance/finance.validation.ts");
  const { importInvoiceCostings, listCostingRecords, getMouldingCostRates, setMouldingCostRates } = await import("../../server/costing/costing.service.ts");
  const [admin] = await db.runtime().query(db.raw.sql`select id::text as id from erp_users order by "createdAt" limit 1`.returnsRow({ id: "pg/text@1" }).build());
  const run = Date.now().toString(36).toUpperCase();
  const number = `INJ-T${run}`;
  await importArchivedInvoices({ invoices: [{ number, kind: "SALES_TAX", date: "2026-09-07", customerName: "Moulding test", subtotal: 2700, taxTotal: 0, totalAmount: 2700,
    lines: [{ description: "Wax Tag String", unit: "Pcs", quantity: 1000, rate: 2.7, amount: 2700 }] }] }, admin.id);
  const list = (business) => listInvoices(invoiceQuerySchema.parse({ search: number, includeArchive: "true", business }));
  assert.deepEqual((await list("")).invoices.map((row) => row.invoiceNumber), [], "not in the zipper invoices list");
  assert.deepEqual((await list("MOULDING")).invoices.map((row) => row.invoiceNumber), [number]);

  const saved = await getMouldingCostRates();
  try {
    await setMouldingCostRates({ rates: [{ code: "", name: "Wax String", names: "wax tag string", costPerPc: 2 }], notCosted: "" }, admin.id);
    await importInvoiceCostings({ invoices: [{ number, date: "2026-09-07", customerName: "Moulding test", lines: [{ productName: "Wax Tag String", quantity: 1000, unit: "Pcs", amount: 2700 }] }] }, admin.id);
    const costings = (business) => listCostingRecords({ search: number, business });
    assert.equal((await costings("")).records.length, 0, "not in the zipper costing history");
    const [record] = (await costings("MOULDING")).records;
    assert.equal(Number(record.materialCost), 2000, "costed at the saved moulding rate");
    assert.equal(Number(record.profit), 700);
  } finally {
    await setMouldingCostRates({ rates: saved.rates, notCosted: saved.notCosted }, admin.id);
  }
});

test("D-116: moulding invoices download as Excel, one by one and all together", async () => {
  const ExcelJS = (await import("exceljs")).default;
  const { archivedInvoiceWorkbook, mouldingInvoicesWorkbook } = await import("../../server/moulding/moulding-invoice-excel.ts");
  const [admin] = await db.runtime().query(db.raw.sql`select id::text as id from erp_users order by "createdAt" limit 1`.returnsRow({ id: "pg/text@1" }).build());
  const run = Date.now().toString(36).toUpperCase();
  const number = `INJ-X${run}`;
  await importArchivedInvoices({ invoices: [{ number, kind: "SALES_TAX", date: "2026-09-07", customerName: "Excel moulding", subtotal: 2700, taxTotal: 486, totalAmount: 3186,
    lines: [{ description: "Wax Tag String", size: "24 CM", unit: "Pcs", quantity: 1000, rate: 2.7, amount: 2700 }] }] }, admin.id);
  const [archived] = await db.runtime().query(db.raw.sql`select id::text as id from erp_invoice_archive where number = ${number}`.returnsRow({ id: "pg/text@1" }).build());

  const one = await archivedInvoiceWorkbook(archived.id);
  assert.equal(one.fileName, `${number}.xlsx`);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(one.buffer);
  const values = book.worksheets[0].getSheetValues().filter(Boolean).map((row) => row.filter((cell) => cell !== undefined && cell !== null));
  assert.ok(values.some((row) => row.includes("Wax Tag String") && row.includes(1000) && row.includes(2700)), "the line, with numbers as numbers");
  assert.ok(values.some((row) => row.includes("Total") && row.includes(3186)));

  const all = await mouldingInvoicesWorkbook(number);
  const list = new ExcelJS.Workbook();
  await list.xlsx.load(all.buffer);
  const rows = list.worksheets[0].getSheetValues().filter(Boolean);
  const line = rows.find((row) => row[1] === number);
  assert.deepEqual([line[4], line[6], line[10], line[12], line[13], line[14]], ["Excel moulding", "Wax Tag String", 1000, 2700, 486, 3186]);
  assert.equal(rows.at(-1)[1], "TOTAL");
});

test("D-117: a moulding invoice is edited; its total and costing follow", async () => {
  const { updateArchivedInvoice, getArchivedInvoice } = await import("../../server/finance/invoice-archive.service.ts");
  const { refreshInvoiceCosting, importInvoiceCostings, listCostingRecords } = await import("../../server/costing/costing.service.ts");
  const [admin] = await db.runtime().query(db.raw.sql`select id::text as id from erp_users order by "createdAt" limit 1`.returnsRow({ id: "pg/text@1" }).build());
  const run = Date.now().toString(36).toUpperCase();
  const number = `INJ-E${run}`;
  await importArchivedInvoices({ invoices: [{ number, kind: "PROFORMA", date: "2026-09-07", customerName: "Edit moulding", subtotal: 2500, taxTotal: 0, totalAmount: 2500,
    lines: [{ description: "Wax Tag String", unit: "Pcs", quantity: 1000, rate: 2.5, amount: 2500 }] }] }, admin.id);
  await importInvoiceCostings({ invoices: [{ number, date: "2026-09-07", customerName: "Edit moulding", lines: [{ productName: "Wax Tag String", quantity: 1000, unit: "Pcs", amount: 2500 }] }] }, admin.id);
  const [archived] = await db.runtime().query(db.raw.sql`select id::text as id from erp_invoice_archive where number = ${number}`.returnsRow({ id: "pg/text@1" }).build());
  const before = (await listCostingRecords({ search: number, business: "MOULDING" })).records[0];

  await assert.rejects(() => updateArchivedInvoice(archived.id, { kind: "SALES_TAX", date: "2026-09-08", lines: [] }, admin.id));
  const { invoice, costing } = await updateArchivedInvoice(archived.id, {
    kind: "SALES_TAX", date: "2026-09-08", customerName: "Edit moulding", customerPo: "PO-55",
    lines: [{ description: "Wax Tag String", size: "24 CM", unit: "Pcs", quantity: 2000, rate: 2.7 }, { description: "Tag String", unit: "Pcs", quantity: 1000, rate: 0.5 }],
  }, admin.id);
  assert.deepEqual([invoice.number, invoice.kind, invoice.documentDate, invoice.customerPo, Number(invoice.subtotal), Number(invoice.taxTotal), Number(invoice.totalAmount)],
    [number, "SALES_TAX", "2026-09-08", "PO-55", 5900, 1062, 6962], "the number stays; 18% on a sales tax invoice");
  assert.deepEqual((await getArchivedInvoice(archived.id)).lines.map((line) => [line.description, Number(line.amount)]), [["Wax Tag String", 5400], ["Tag String", 500]]);

  await refreshInvoiceCosting(costing, admin.id);
  const after = (await listCostingRecords({ search: number, business: "MOULDING" })).records;
  assert.equal(after.length, 1, "the same costing, not a second one");
  assert.equal(after[0].recordNumber, before.recordNumber);
  assert.deepEqual([after[0].documentDate, Number(after[0].revenue), Number(after[0].materialCost)], ["2026-09-08", 5900, 2000 * 2.5 + 1000 * 0.3]);
});

test("D-118: an archived invoice's order sheet material, chain and tape rolls included", async () => {
  const { archivedInvoiceCosting } = await import("../../server/costing/costing.service.ts");
  const { getArchivedInvoice } = await import("../../server/finance/invoice-archive.service.ts");
  const [admin] = await db.runtime().query(db.raw.sql`select id::text as id from erp_users order by "createdAt" limit 1`.returnsRow({ id: "pg/text@1" }).build());
  const number = `AF-T${Date.now().toString(36).toUpperCase()}`;
  await importArchivedInvoices({ invoices: [{ number, kind: "SALES_TAX", date: "2026-10-01", customerName: "Sheet test", subtotal: 50000, taxTotal: 9000, totalAmount: 59000,
    lines: [{ description: "#5 Metal Zipper Close End", size: "20 CM", unit: "PCS", quantity: 1000, rate: 50, amount: 50000 }, { description: "Courier charges", unit: "Lot", quantity: 1, rate: 500, amount: 500 }] }] }, admin.id);
  const [row] = await db.runtime().query(db.raw.sql`select id::text as id from erp_invoice_archive where number = ${number}`.returnsRow({ id: "pg/text@1" }).build());
  const result = await archivedInvoiceCosting(await getArchivedInvoice(row.id));
  const [section] = result.sections;
  assert.equal(section.gauge, "5");
  assert.ok(section.meters > 0 && section.rolls > 0, "the chain the order takes, in meters and rolls");
  assert.ok(section.items.some((item) => item.key === "tape") && section.items.some((item) => item.key === "brass"));
  assert.deepEqual(result.skipped.map((line) => line.productName), ["Courier charges"], "a line with no rates is listed apart");
});

test("D-119: the sales tax summary lists the month's sales tax invoices, ERP and archive, with totals", async () => {
  const ExcelJS = (await import("exceljs")).default;
  const { getSalesTaxSummary, salesTaxSummaryWorkbook } = await import("../../server/finance/sales-tax-summary.ts");
  const [admin] = await db.runtime().query(db.raw.sql`select id::text as id from erp_users order by "createdAt" limit 1`.returnsRow({ id: "pg/text@1" }).build());
  const run = Date.now().toString(36).toUpperCase();
  const month = "2031-03";
  const before = await getSalesTaxSummary(month);
  await importArchivedInvoices({ invoices: [
    { number: `AF-S${run}`, kind: "SALES_TAX", date: `${month}-10`, customerName: "Tax Co", customerNtn: "1234567-8", subtotal: 1000, taxTotal: 180, totalAmount: 1180,
      lines: [{ description: "Tag String", unit: "Pcs", quantity: 500, rate: 2, amount: 1000 }] },
    { number: `AF-P${run}`, kind: "PROFORMA", date: `${month}-11`, customerName: "Tax Co", subtotal: 500, taxTotal: 0, totalAmount: 500,
      lines: [{ description: "Tag String", unit: "Pcs", quantity: 250, rate: 2, amount: 500 }] },
    { number: `AF-N${run}`, kind: "SALES_TAX", date: "2031-04-01", customerName: "Tax Co", subtotal: 700, taxTotal: 126, totalAmount: 826,
      lines: [{ description: "Tag String", unit: "Pcs", quantity: 350, rate: 2, amount: 700 }] },
  ] }, admin.id);
  const after = await getSalesTaxSummary(month);
  const mine = after.rows.find((row) => row.number === `AF-S${run}`);
  assert.deepEqual([mine.company, mine.ntn, mine.description, mine.quantity, mine.amount, mine.tax, mine.total], ["Tax Co", "1234567-8", "Tag String", 500, 1000, 180, 1180]);
  assert.ok(!after.rows.some((row) => row.number === `AF-P${run}` || row.number === `AF-N${run}`), "a proforma and another month are left out");
  assert.equal(Math.round((after.totals.tax - before.totals.tax) * 100) / 100, 180);
  await assert.rejects(() => getSalesTaxSummary("2031-13"), (error) => error.code === "VALIDATION_FAILED");

  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await salesTaxSummaryWorkbook(month)).buffer);
  const sheet = book.worksheets[0];
  assert.equal(sheet.name, "Mar 2031");
  assert.deepEqual(sheet.getRow(1).values.slice(1, 4), ["Sr No", "Order No", "Company Name"]);
  assert.equal(sheet.getRow(sheet.rowCount).getCell(1).value, "Total");
  assert.equal(sheet.getRow(sheet.rowCount).getCell(9).value.result, after.totals.tax);
});
