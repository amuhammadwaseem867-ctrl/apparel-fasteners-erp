/*
 * D-068: Costing history downloads as Excel — the filtered list (a row
 * per costing, plus cost items) and one costing on its own.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import ExcelJS from "exceljs";

import { costingHistoryWorkbook, costingRecordWorkbook } from "../../server/costing/costing-excel.ts";
import { deleteCostingRecord, saveQuickCosting } from "../../server/costing/costing.service.ts";

const read = async (buffer) => {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const sheets = {};
  for (const sheet of book.worksheets) {
    sheets[sheet.name] = [];
    sheet.eachRow((row) => sheets[sheet.name].push(row.values.slice(1)));
  }
  return sheets;
};

test("costing history and one costing download as Excel", async () => {
  const actor = randomUUID();
  const ref = `XLC-${Date.now()}`;
  const saved = await saveQuickCosting({
    customerName: "Excel costing test", reference: ref, date: "2031-05-04",
    lines: [
      { productName: "#5 Metal Zipper Close End", size: "7 Inch", finish: "Antique Brass", quantity: 1000, unitPrice: 25 },
      { productName: "Courier charges", size: "", finish: "", quantity: 1, unitPrice: 500 },
    ],
  }, actor);
  try {
    const history = await costingHistoryWorkbook({ search: ref });
    assert.match(history.fileName, /^costing-history-.*\.xlsx$/);
    const sheets = await read(history.buffer);
    const list = sheets["Costing history"];
    assert.equal(list[0][0], "Costing no.");
    assert.equal(list.length, 3, "header, the one costing, total");
    const row = list[1];
    assert.deepEqual(row.slice(0, 5), [saved.recordNumber, "2031-05-04", "Quick", ref, "Excel costing test"]);
    assert.equal(row[6], Number(saved.revenue));
    assert.equal(row[7].toFixed(2), Number(saved.data.totals.materialCost).toFixed(2));
    assert.equal(row[8].toFixed(2), Number(saved.profit).toFixed(2));
    const items = sheets["Cost items"].slice(1);
    assert.ok(items.length > 0 && items.every((item) => item[0] === saved.recordNumber));
    assert.ok(items.some((item) => item[5] === "Brass"));

    const one = await costingRecordWorkbook(saved.id);
    assert.equal(one.fileName, `${saved.recordNumber}_${ref}.xlsx`);
    const single = await read(one.buffer);
    assert.deepEqual(Object.keys(single), ["Costing", "Lines sold", "Consumption", "Cost items", "Not costed"]);
    assert.ok(single.Costing.some((r) => r[0] === "Profit" && r[1].toFixed(2) === Number(saved.profit).toFixed(2)));
    assert.equal(single["Lines sold"].length, 3);
    assert.ok(single["Not costed"].some((r) => r[1] === "Courier charges"));
    const total = single["Cost items"].find((r) => r[0] === "TOTAL MATERIAL COST");
    assert.equal(total[7].toFixed(2), Number(saved.data.totals.materialCost).toFixed(2));
  } finally {
    await deleteCostingRecord(saved.id, actor);
  }
});
