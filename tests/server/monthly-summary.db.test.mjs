/*
 * D-064: the monthly summary gives one row per month of the year, and the
 * year's totals are the sum of the months. A saved costing shows in its
 * month with its value and profit.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { deleteCostingRecord, saveQuickCosting } from "../../server/costing/costing.service.ts";
import { getMonthlySummary } from "../../server/sales/monthly-summary.service.ts";

const year = 2031;

test("monthly summary: twelve months, totals add up, a costing lands in its month", async () => {
  const before = await getMonthlySummary({ year });
  assert.equal(before.year, year);
  assert.deepEqual(before.months.map((row) => row.month), Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`));

  const saved = await saveQuickCosting({
    customerName: "Summary test", reference: `MS-${Date.now()}`, date: `${year}-03-09`,
    lines: [{ productName: "#5 Metal Zipper Close End", size: "7 Inch", finish: "Antique Brass", quantity: 1000, unitPrice: 25 }],
  }, randomUUID());
  try {
    const after = await getMonthlySummary({ year });
    const march = after.months[2];
    const marchBefore = before.months[2];
    assert.equal(march.costings, marchBefore.costings + 1);
    assert.equal(Number(march.costedValue) - Number(marchBefore.costedValue), 25000);
    assert.equal((Number(march.profit) - Number(marchBefore.profit)).toFixed(2), Number(saved.profit).toFixed(2));
    for (const key of ["orders", "pieces", "invoices", "costings"]) {
      assert.equal(Number(after.totals[key]), after.months.reduce((sum, row) => sum + Number(row[key]), 0), key);
    }
    for (const key of ["value", "invoiced", "received", "costedValue", "materialCost", "profit"]) {
      assert.equal(Number(after.totals[key]).toFixed(2), after.months.reduce((sum, row) => sum + Number(row[key]), 0).toFixed(2), key);
    }
    assert.ok(after.years.includes(year), "the year list offers years that have data");
  } finally {
    await deleteCostingRecord(saved.id, randomUUID());
  }
});

test("monthly summary refuses a year out of range", async () => {
  await assert.rejects(getMonthlySummary({ year: "abc" }), (error) => error.name === "ZodError", "the API turns this into a 400");
});

test("D-069: the monthly summary downloads as Excel, twelve months and a total row", async () => {
  const { monthlySummaryWorkbook } = await import("../../server/sales/monthly-summary-excel.ts");
  const ExcelJS = (await import("exceljs")).default;
  const summary = await getMonthlySummary({ year });
  const { buffer, fileName } = await monthlySummaryWorkbook({ year });
  assert.equal(fileName, `monthly-summary-${year}.xlsx`);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const sheet = book.worksheets[0];
  assert.equal(sheet.getCell("A2").value, `January ${year}`);
  assert.equal(sheet.getCell("A13").value, `December ${year}`);
  assert.equal(sheet.getCell("A14").value, `Total ${year}`);
  assert.equal(sheet.getCell("B14").value.formula, "SUM(B2:B13)");
  assert.equal(sheet.getCell("M4").value, Number(summary.months[2].costedValue));
});
