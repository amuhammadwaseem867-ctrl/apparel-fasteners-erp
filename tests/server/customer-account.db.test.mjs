/*
 * D-052: one customer's account: old balance, invoices, installments on
 * account or per invoice, the ledger with its running balance, and the
 * receivables that agree with it.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { db } from "../../server/core/database/client.ts";
import { getCustomerAccount, getCustomerLedger, setOpeningBalance } from "../../server/finance/customer-account.service.ts";
import { customerBalances } from "../../server/finance/customer-ledger.ts";
import { changeInvoice, createManualInvoice, getReceivables, recordReceipt, updateInvoiceLedger, voidReceipt } from "../../server/finance/finance.service.ts";
import { manualInvoiceSchema, openingBalanceSchema, receiptInputSchema } from "../../server/finance/finance.validation.ts";
import { createCustomer } from "../../server/sales/sales.service.ts";

const run = `CA${Date.now().toString(36).toUpperCase()}`;
const actor = randomUUID();
const ctx = {};

const receipt = (input) => recordReceipt(receiptInputSchema.parse({ idempotencyKey: randomUUID(), method: "BANK_TRANSFER", ...input }), actor);
const opening = (amount, date = "2026-01-01") => setOpeningBalance(ctx.customer.id, openingBalanceSchema.parse({ amount, date }), actor);
const arPosted = async () => {
  const [row] = await db.runtime().query(db.raw.sql`
    select coalesce(sum(l.debit - l.credit), 0)::text as total from erp_journal_lines l
    join erp_journal_entries e on e.id = l."entryId" join erp_ledger_accounts a on a.id = l."accountId"
    where a."systemKey" = 'AR' and e."sourceType" = 'CustomerOpening' and e."sourceId" = ${ctx.customer.id}::uuid
  `.returnsRow({ total: "pg/text@1" }).build());
  return Number(row.total);
};

test.before(async () => {
  ctx.customer = await createCustomer({ code: `CA-${run}`, name: `Account ${run}` }, actor);
  ctx.other = await createCustomer({ code: `CB-${run}`, name: `Other ${run}` }, actor);
  const created = await createManualInvoice(manualInvoiceSchema.parse({
    idempotencyKey: randomUUID(), paymentTermsDays: 30, invoiceType: "NON_TAX",
    sheet: { customerId: ctx.customer.id, orderDate: "2026-10-01", lines: [{ product: "#5 Metal Zipper", size: "20 Inch", unit: "Pcs", quantity: 1000, unitPrice: 50 }] },
  }), actor);
  await changeInvoice(created.id, "issue", "", actor);
  ctx.invoice = await updateInvoiceLedger(created.id, actor);
});

test("the old balance opens the ledger and is posted to the general ledger by its change", async () => {
  await opening(20000);
  assert.equal(await arPosted(), 20000);
  await opening(15000);
  assert.equal(await arPosted(), 15000, "lowering it posts the difference back");
  const account = await getCustomerAccount(ctx.customer.id);
  assert.equal(account.summary.openingBalance, "15000.00");
  assert.equal(account.summary.balance, "65000.00", "old 15,000 + invoice 50,000");
});

test("installments on account and on the invoice are credits; the running balance adds up", async () => {
  const first = await receipt({ customerId: ctx.customer.id, receiptDate: "2026-10-05", amount: 10000, reference: "CHQ-1" });
  assert.equal(first.invoiceId, null);
  assert.equal(first.invoiceNumber, null);
  await receipt({ invoiceId: ctx.invoice.id, receiptDate: "2026-10-10", amount: 20000 });
  await assert.rejects(receipt({ invoiceId: ctx.invoice.id, customerId: ctx.other.id, receiptDate: "2026-10-10", amount: 1 }), (error) => error.code === "RECEIPT_CUSTOMER_MISMATCH");
  assert.equal(receiptInputSchema.safeParse({ idempotencyKey: randomUUID(), method: "CASH", receiptDate: "2026-10-10", amount: 1 }).success, false, "needs an invoice or a customer");
  const voided = await receipt({ customerId: ctx.customer.id, receiptDate: "2026-10-12", amount: 999 });
  await voidReceipt(voided.id, "Entered twice", actor);

  const ledger = await getCustomerLedger(ctx.customer.id);
  assert.deepEqual(ledger.rows.map((row) => [row.kind, row.debit, row.credit, row.balance]), [
    ["OPENING", "15000.00", "0.00", "15000.00"],
    ["INVOICE", "50000.00", "0.00", "65000.00"],
    ["RECEIPT", "0.00", "10000.00", "55000.00"],
    ["RECEIPT", "0.00", "20000.00", "35000.00"],
  ]);
  assert.match(ledger.rows[2].particulars, /on account/);
  assert.match(ledger.rows[3].particulars, new RegExp(`for ${ctx.invoice.invoiceNumber}`));
  assert.deepEqual([ledger.totalDebit, ledger.totalCredit, ledger.balance], ["65000.00", "30000.00", "35000.00"]);

  // A period: everything before it is brought forward.
  const october = await getCustomerLedger(ctx.customer.id, { from: "2026-10-06", to: "2026-10-31" });
  assert.deepEqual(october.rows.map((row) => [row.particulars, row.balance]), [["Brought forward", "55000.00"], [october.rows[1].particulars, "35000.00"]]);

  assert.equal((await customerBalances([ctx.customer.id])).get(ctx.customer.id), "35000.00");
  const account = await getCustomerAccount(ctx.customer.id);
  assert.deepEqual([account.summary.received, account.summary.onAccount], ["30000.00", "10000.00"]);
  assert.equal(account.invoices[0].outstanding, "30000.00", "the invoice shows what was paid on it");
  assert.equal(account.orders.length, 1);
});

test("receivables count the old balance and settle payments on account oldest first", async () => {
  const receivables = await getReceivables("2026-11-30");
  const mine = receivables.customers.find((row) => row.customerId === ctx.customer.id);
  assert.equal(mine.total, "35000.00", "matches the ledger balance");
  // Old 15,000 is settled by 10,000 on account (5,000 left, 90+); the invoice has 30,000 left.
  assert.equal(mine.buckets["90+"], "5000.00");
});

test("the old khata's lines (D-057) are in the ledger in sheet order, the account and receivables", async () => {
  const old = await createCustomer({ code: `CK-${run}`, name: `Khata ${run}` }, actor);
  await db.runtime().query(db.raw.sql`
    insert into erp_customer_ledger_entries (id, "customerId", "lineNo", "entryDate", "dateMissing", reference, "poNumber", "dcNumber", description, debit, credit) values
      (gen_random_uuid(), ${old.id}::uuid, 1, '2025-01-10', false, 'AF-25-1', 'PO-7', null, 'Metal Zipper', 50000, 0),
      (gen_random_uuid(), ${old.id}::uuid, 2, '2025-02-01', false, null, null, null, 'Payment Received', 0, 20000),
      (gen_random_uuid(), ${old.id}::uuid, 3, '2025-02-01', true, null, null, null, 'Adjustment of withholding tax', 0, 1000)
    returning id
  `.returnsRow({ id: "pg/uuid@1" }).build());
  const ledger = await getCustomerLedger(old.id);
  assert.deepEqual(ledger.rows.map((row) => [row.kind, row.reference, row.balance]), [
    ["OLD", "AF-25-1", "50000.00"], ["OLD", "", "30000.00"], ["OLD", "", "29000.00"],
  ]);
  assert.equal(ledger.rows[0].particulars, "Metal Zipper · PO PO-7");
  assert.equal(ledger.rows[2].particulars, "Adjustment of withholding tax · date not in the sheet");
  const account = await getCustomerAccount(old.id);
  assert.deepEqual([account.summary.oldLines, account.summary.oldBalance, account.summary.balance], [3, "29000.00", "29000.00"]);
  const mine = (await getReceivables("2026-11-30")).customers.find((row) => row.customerId === old.id);
  assert.equal(mine.total, "29000.00", "old invoices are dues, old payments settle them");
});

test("D-105 / D-109: a customer's ledger and the whole ledger download as Excel in the owner's layout", async () => {
  const { customerLedgerWorkbook } = await import("../../server/finance/customer-ledger-excel.ts");
  const { allCustomerLedgersWorkbook } = await import("../../server/finance/all-ledgers-excel.ts");
  const ExcelJS = (await import("exceljs")).default;
  const ledger = await getCustomerLedger(ctx.customer.id, {});
  const { buffer, fileName } = await customerLedgerWorkbook(ctx.customer.id, {});
  assert.match(fileName, /^ledger-.*\.xlsx$/);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const sheet = book.worksheets[0];
  assert.equal(sheet.getCell("A1").value, "APPAREL FASTENER PVT LTD");
  assert.equal(sheet.getCell("A5").value, `Customer Name:${ctx.customer.name}`);
  assert.deepEqual(sheet.getRow(7).values.slice(1, 3), ["P/I #", "Date"]);
  const opening = ledger.rows.filter((row) => row.kind === "OPENING").reduce((sum, row) => sum + Number(row.debit) - Number(row.credit), 0);
  assert.equal(sheet.getCell("H6").value, opening, "the old balance is the opening balance");
  const entries = ledger.rows.filter((row) => row.kind !== "OPENING");
  entries.forEach((row, index) => {
    const cell = sheet.getCell(`H${8 + index}`).value;
    assert.equal(cell.formula, `+H${index === 0 ? 6 : 7 + index}+F${8 + index}-G${8 + index}`);
    assert.equal(cell.result, Number(row.balance), "the running balance, row by row");
  });
  assert.equal(sheet.getCell(`A${8 + entries.length}`).value, "Total");
  assert.equal(sheet.getCell(`A${9 + entries.length}`).value, "Closing Balance");
  assert.equal(sheet.getCell(`H${9 + entries.length}`).value.result, Number(ledger.balance));

  const all = new ExcelJS.Workbook();
  await all.xlsx.load((await allCustomerLedgersWorkbook({})).buffer);
  const summary = all.getWorksheet("Customer Summary");
  assert.equal(summary.getCell("A5").value, "Customer Outstanding Summary");
  let mine = null;
  summary.eachRow((row) => { if (row.getCell(2).value?.text === ctx.customer.name) mine = row; });
  assert.ok(mine, "the customer is in the summary");
  const link = mine.getCell(4).value;
  assert.equal(link.result, Number(ledger.balance), "outstanding = the customer's closing balance");
  const [sheetName, cellRef] = link.formula.replace(/'/g, "").split("!");
  assert.equal(all.getWorksheet(sheetName).getCell(cellRef).value.result, Number(ledger.balance), "the formula points at that sheet's closing balance");

  // D-111: the balances download is the Customer balances page's table, with its ageing days.
  const { receivablesWorkbook } = await import("../../server/finance/receivables-excel.ts");
  const report = await getReceivables();
  const balances = await receivablesWorkbook();
  assert.match(balances.fileName, /^customer-balances-/);
  const only = new ExcelJS.Workbook();
  await only.xlsx.load(balances.buffer);
  const sheet2 = only.worksheets[0];
  assert.deepEqual(sheet2.getRow(6).values.slice(1), ["S.No", "Customer Name", "Invoices", "Not yet due", "1–30 days", "31–60 days", "61–90 days", "Over 90 days", "Total", "Contact No"]);
  report.customers.slice(0, 5).forEach((customer, index) => {
    const row = sheet2.getRow(7 + index);
    assert.equal(row.getCell(2).value, customer.customerName, "same order as the page");
    assert.deepEqual([4, 5, 6, 7, 8].map((column) => row.getCell(column).value), report.buckets.map((bucket) => Number(customer.buckets[bucket])));
    assert.equal(row.getCell(9).value, Number(customer.total));
  });
  const totalRow = sheet2.getRow(7 + report.customers.length);
  assert.equal(totalRow.getCell(9).value.result, Number(report.totals.total));
});

test("D-108: an old ledger line is corrected or deleted, and the books follow; an invoice is taken out of the ledger and put back", async () => {
  const { updateOldLedgerLine, deleteOldLedgerLine } = await import("../../server/finance/customer-account.service.ts");
  const { removeInvoiceFromLedger, getInvoice } = await import("../../server/finance/finance.service.ts");
  const old = await createCustomer({ code: `CE-${run}`, name: `Edit ${run}` }, actor);
  await db.runtime().query(db.raw.sql`
    insert into erp_customer_ledger_entries (id, "customerId", "lineNo", "entryDate", "dateMissing", reference, description, debit, credit) values
      (gen_random_uuid(), ${old.id}::uuid, 1, '2025-01-10', false, 'AF-25-9', 'Metal Zipper', 50000, 0),
      (gen_random_uuid(), ${old.id}::uuid, 2, '2025-02-01', true, null, 'Payment Received', 0, 20000)
    returning id
  `.returnsRow({ id: "pg/uuid@1" }).build());
  const posted = async () => {
    const [row] = await db.runtime().query(db.raw.sql`
      select coalesce(sum(l.debit - l.credit), 0)::text as total from erp_journal_lines l
      join erp_journal_entries e on e.id = l."entryId" join erp_ledger_accounts a on a.id = l."accountId"
      where a."systemKey" = 'AR' and e."sourceType" = 'CustomerOpening' and e."sourceId" = ${old.id}::uuid
    `.returnsRow({ total: "pg/text@1" }).build());
    return Number(row.total);
  };
  let ledger = await getCustomerLedger(old.id);
  const [invoiceLine, paymentLine] = ledger.rows;
  assert.equal(invoiceLine.description, "Metal Zipper");

  ledger = await updateOldLedgerLine(old.id, invoiceLine.sourceId, { date: "2025-01-15", reference: "AF-25-9", description: "Metal Zipper #5", debit: 45000, credit: 0 }, actor);
  assert.deepEqual(ledger.rows.map((row) => [row.date, row.particulars, row.balance]), [["2025-01-15", "Metal Zipper #5", "45000.00"], ["2025-02-01", "Payment Received · date not in the sheet", "25000.00"]]);
  assert.equal(await posted(), -5000, "the books take the 5,000 less");

  ledger = await updateOldLedgerLine(old.id, paymentLine.sourceId, { date: "2025-02-03", reference: "", description: "Payment Received", debit: 0, credit: 20000 }, actor);
  assert.equal(ledger.rows[1].particulars, "Payment Received", "a dated line is no longer marked undated");
  assert.equal(await posted(), -5000, "a date change alone posts nothing");

  ledger = await deleteOldLedgerLine(old.id, paymentLine.sourceId, actor);
  assert.deepEqual(ledger.rows.map((row) => row.balance), ["45000.00"]);
  assert.equal(await posted(), 15000, "the deleted payment's 20,000 back on the books");
  await assert.rejects(() => updateOldLedgerLine(old.id, invoiceLine.sourceId, { date: "2025-01-15", description: "x", debit: 0, credit: 0 }, actor), (error) => error.code === "VALIDATION_FAILED");
  await assert.rejects(() => deleteOldLedgerLine(ctx.other.id, invoiceLine.sourceId, actor), (error) => error.code === "LEDGER_LINE_NOT_FOUND", "another customer's line");

  // An ERP invoice: out of the ledger, then back with Update customer ledger.
  const created = await createManualInvoice(manualInvoiceSchema.parse({
    idempotencyKey: randomUUID(), paymentTermsDays: 30, invoiceType: "NON_TAX",
    sheet: { customerId: old.id, orderDate: "2026-10-05", lines: [{ product: "#5 Metal Zipper", size: "20 Inch", unit: "Pcs", quantity: 100, unitPrice: 50 }] },
  }), actor);
  await changeInvoice(created.id, "issue", "", actor);
  await updateInvoiceLedger(created.id, actor);
  assert.equal((await getCustomerAccount(old.id)).summary.balance, "50000.00");
  const out = await removeInvoiceFromLedger(created.id, actor);
  assert.deepEqual([out.inLedger, out.ledgerUpToDate], [false, false]);
  assert.ok(!(await getCustomerLedger(old.id)).rows.some((row) => row.kind === "INVOICE"), "no longer in the ledger");
  assert.equal((await getCustomerAccount(old.id)).summary.balance, "45000.00");
  await assert.rejects(() => removeInvoiceFromLedger(created.id, actor), (error) => error.code === "INVOICE_NOT_IN_LEDGER");
  const back = await updateInvoiceLedger(created.id, actor);
  assert.equal(back.inLedger, true);
  assert.equal((await getCustomerAccount(old.id)).summary.balance, "50000.00");
  await receipt({ customerId: old.id, invoiceId: created.id, amount: 1000, receiptDate: "2026-10-10" });
  await assert.rejects(() => removeInvoiceFromLedger(created.id, actor), (error) => error.code === "INVOICE_HAS_PAYMENTS");
  assert.equal((await getInvoice(created.id)).inLedger, true);
});

test("D-113: one payment spread over the customer's invoices, the rest on account", async () => {
  const { recordReceiptBatch, getInvoice } = await import("../../server/finance/finance.service.ts");
  const { receiptBatchSchema } = await import("../../server/finance/finance.validation.ts");
  const who = await createCustomer({ code: `CP-${run}`, name: `Pay ${run}` }, actor);
  const make = async (date, quantity) => {
    const created = await createManualInvoice(manualInvoiceSchema.parse({
      idempotencyKey: randomUUID(), paymentTermsDays: 30, invoiceType: "NON_TAX",
      sheet: { customerId: who.id, orderDate: date, lines: [{ product: "#5 Metal Zipper", size: "20 Inch", unit: "Pcs", quantity, unitPrice: 10 }] },
    }), actor);
    await changeInvoice(created.id, "issue", "", actor);
    return updateInvoiceLedger(created.id, actor);
  };
  const first = await make("2026-08-01", 1000); // 10,000
  const second = await make("2026-09-01", 500); // 5,000
  const batch = (amount, allocations, key = randomUUID()) => recordReceiptBatch(receiptBatchSchema.parse({
    customerId: who.id, receiptDate: "2026-10-01", method: "BANK_TRANSFER", reference: "CHQ-77", amount, idempotencyKey: key, allocations,
  }), actor);

  await assert.rejects(() => batch(1000, [{ invoiceId: first.id, amount: 600 }, { invoiceId: second.id, amount: 600 }]), (error) => error.code === "RECEIPT_ALLOCATION_EXCEEDS");
  await assert.rejects(() => batch(20000, [{ invoiceId: second.id, amount: 6000 }]), (error) => error.code === "RECEIPT_EXCEEDS_OUTSTANDING");
  assert.equal((await getCustomerAccount(who.id)).summary.balance, "15000.00", "a refused payment records nothing");

  const key = randomUUID();
  const result = await batch(9000, [{ invoiceId: second.id, amount: 5000 }, { invoiceId: first.id, amount: 3000 }], key);
  assert.deepEqual(result.receipts.map((receipt) => [receipt.invoiceNumber ?? null, receipt.amount, receipt.reference]),
    [[second.invoiceNumber, "5000.00", "CHQ-77"], [first.invoiceNumber, "3000.00", "CHQ-77"], [null, "1000.00", "CHQ-77"]], "one receipt per invoice, the rest on account");
  assert.equal((await getInvoice(second.id)).outstanding, "0.00");
  assert.equal((await getInvoice(first.id)).outstanding, "7000.00");
  assert.equal((await getCustomerAccount(who.id)).summary.balance, "6000.00");
  const again = await batch(9000, [{ invoiceId: second.id, amount: 5000 }, { invoiceId: first.id, amount: 3000 }], key);
  assert.equal(again.receipts.length, 3, "the same request again records nothing new");
  assert.equal((await getCustomerAccount(who.id)).summary.balance, "6000.00");
});

test("D-113: payments against the previous ledger's invoices settle those invoices first", async () => {
  const { recordReceiptBatch, openDues } = await import("../../server/finance/finance.service.ts");
  const { receiptBatchSchema } = await import("../../server/finance/finance.validation.ts");
  const { openOldInvoices } = await import("../../server/finance/customer-account.service.ts");
  const who = await createCustomer({ code: `CQ-${run}`, name: `Old pay ${run}` }, actor);
  await db.runtime().query(db.raw.sql`
    insert into erp_customer_ledger_entries (id, "customerId", "lineNo", "entryDate", "dateMissing", reference, description, debit, credit) values
      (gen_random_uuid(), ${who.id}::uuid, 1, '2025-01-10', false, 'AF-25-1', 'Zipper', 10000, 0),
      (gen_random_uuid(), ${who.id}::uuid, 2, '2025-02-10', false, 'AF-25-2', 'Zipper', 8000, 0),
      (gen_random_uuid(), ${who.id}::uuid, 3, '2025-03-01', false, null, 'Payment Received', 0, 3000)
    returning id
  `.returnsRow({ id: "pg/uuid@1" }).build());
  // The old ledger's own payment settles the oldest first.
  assert.deepEqual((await openOldInvoices(who.id)).map((row) => [row.reference, row.outstanding]), [["AF-25-1", "7000.00"], ["AF-25-2", "8000.00"]]);
  const pay = (amount, allocations) => recordReceiptBatch(receiptBatchSchema.parse({
    customerId: who.id, receiptDate: "2026-10-01", method: "CASH", amount, idempotencyKey: randomUUID(), allocations,
  }), actor);
  await assert.rejects(() => pay(9000, [{ ledgerReference: "AF-25-2", amount: 9000 }]), (error) => error.code === "RECEIPT_EXCEEDS_OUTSTANDING");
  await assert.rejects(() => pay(100, [{ ledgerReference: "AF-99", amount: 100 }]), (error) => error.code === "RECEIPT_NOTHING_OUTSTANDING");
  const result = await pay(8500, [{ ledgerReference: "AF-25-2", amount: 8000 }]);
  assert.deepEqual(result.receipts.map((receipt) => [receipt.invoiceNumber, receipt.ledgerReference ?? null, receipt.amount]),
    [["AF-25-2", "AF-25-2", "8000.00"], [null, null, "500.00"]], "against the old invoice, the rest on account");
  assert.deepEqual((await openOldInvoices(who.id)).map((row) => [row.reference, row.outstanding]), [["AF-25-1", "6500.00"]], "AF-25-2 paid, the 500 on account takes the oldest");
  const dues = await openDues(who.id);
  assert.deepEqual(dues.map((row) => [row.reference, row.outstanding]), [["AF-25-1", "6500.00"]]);
  assert.equal((await getCustomerAccount(who.id)).summary.balance, "6500.00", "the balance is the same either way");
  const ledger = await getCustomerLedger(who.id);
  assert.ok(ledger.rows.some((row) => row.kind === "RECEIPT" && row.particulars.includes("for AF-25-2")), "the ledger says which old invoice was paid");
});
