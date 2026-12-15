/*
 * D-067: an invoice downloads as an Excel file with the printed invoice's
 * details: number, customer, every line with its finish, colour and size,
 * and totals as numbers.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import ExcelJS from "exceljs";

import { changeInvoice, createManualInvoice } from "../../server/finance/finance.service.ts";
import { manualInvoiceSchema } from "../../server/finance/finance.validation.ts";
import { invoiceWorkbook } from "../../server/finance/invoice-excel.ts";
import { createCustomer } from "../../server/sales/sales.service.ts";

test("an invoice downloads as an Excel workbook with its lines and totals", async () => {
  const run = `XL${Date.now().toString(36).toUpperCase()}`;
  const actor = randomUUID();
  const customer = await createCustomer({ code: run, name: `Excel test ${run}` }, actor);
  const created = await createManualInvoice(manualInvoiceSchema.parse({
    idempotencyKey: randomUUID(), paymentTermsDays: 30,
    sheet: { customerId: customer.id, customerPo: `PO-${run}`, orderDate: "2026-12-15", lines: [
      { product: "#5 Metal Zipper Open End", finish: "Antique Brass", tapeColor: "Black", size: "24 Inch", unit: "Pcs", quantity: 1000, unitPrice: 42 },
      { product: "#3 Nylon Zipper Close End", finish: "Shiny Silver", tapeColor: "Navy", size: "7 Inch", unit: "Pcs", quantity: 500, unitPrice: 10.5 },
    ] },
  }), actor);
  await changeInvoice(created.id, "issue", "", actor);

  const { buffer, fileName } = await invoiceWorkbook(created.id);
  assert.equal(fileName, `${created.invoiceNumber}.xlsx`);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const sheet = book.worksheets[0];
  const rows = [];
  sheet.eachRow((row) => rows.push(row.values.slice(1).map((cell) => (cell && typeof cell === "object" && "result" in cell ? cell.result : cell))));
  const find = (text) => rows.find((row) => row.includes(text));
  assert.ok(find("SALES TAX INVOICE"));
  assert.ok(find(created.invoiceNumber));
  assert.ok(find(`Excel test ${run}`));
  const zipper = rows.find((row) => String(row[1] ?? "").includes("#5 Metal Zipper"));
  assert.deepEqual(zipper.slice(2, 12), ["Antique Brass", "Black", "24 Inch", "Pcs", 1000, 42, 42000, 18, 7560, 49560]);
  assert.equal(find("Invoice total").at(-1), 55755);
  assert.equal(rows.findLast((row) => row[10] === "GST").at(-1), 8505);
});
