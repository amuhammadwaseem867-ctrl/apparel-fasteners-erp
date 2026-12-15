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
  sheets.tables = book.worksheets.reduce((count, sheet) => count + Object.keys(sheet.tables ?? {}).length, 0);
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
    const tablesInHistory = sheets.tables;
    delete sheets.tables;
    const list = sheets["Costing history"];
    assert.equal(list[0][0], "Costing no.");
    assert.equal(list.length, 3, "header, the one costing, total");
    const row = list[1];
    assert.deepEqual(row.slice(0, 5), [saved.recordNumber, "2031-05-04", "Quick", ref, "Excel costing test"]);
    assert.equal(row[6], Number(saved.revenue));
    assert.equal(row[7].toFixed(2), Number(saved.data.totals.materialCost).toFixed(2));
    assert.equal(row[8].toFixed(2), Number(saved.profit).toFixed(2));
    const items = sheets["Cost items"].slice(1, -1);
    assert.ok(items.length > 0 && items.every((item) => item[0] === saved.recordNumber));
    assert.equal(sheets["Cost items"].at(-1)[0], "TOTAL", "a totals row under the table");
    assert.ok(items.some((item) => item[5] === "Brass"));

    assert.equal(tablesInHistory, 2, "real Excel tables, not plain cells");
    // D-071: every costing in the list, laid out like the master costing sheet.
    const all = sheets["All costings"];
    const cell = (rows, text) => rows.find((r) => r.some((v) => v === text));
    assert.ok(cell(all, `${saved.recordNumber} · Order Details`));
    assert.ok(cell(all, "5#, Close end"), "a navy bar per section");
    for (const block of ["Just Material Unit Price", "5# Chain Roll Consumption- Size in CM", "Brass Calculation Per Piece and Complete Order", "Wastage",
      "Brass Scrap Recoverable", "Material Requirement & Consumption", "Total Material Cost Against Order", "Stock-Out Receipt – Inventory Issued to Production"]) {
      assert.ok(cell(all, block), block);
    }

    const one = await costingRecordWorkbook(saved.id);
    assert.equal(one.fileName, `${saved.recordNumber}_${ref}.xlsx`);
    const single = await read(one.buffer);
    delete single.tables;
    assert.deepEqual(Object.keys(single), ["Costing", "Lines sold"]);
    const sheet = single.Costing;
    const at = sheet.findIndex((r) => r[0] === "Total Material Cost Against Order");
    const cost = sheet[at + 1][0];
    assert.equal((typeof cost === "object" ? cost.result : cost).toFixed(2), Number(saved.data.totals.materialCost).toFixed(2));
    const profitRow = sheet[sheet.findIndex((r) => r[0] === "Order Value (before GST)") + 1];
    assert.equal(profitRow[4].toFixed(2), Number(saved.profit).toFixed(2), "columns A-B value, C-D cost, E-F profit");
    assert.ok(cell(sheet, "Courier charges"), "lines not costed are listed with the reason");
    assert.equal(single["Lines sold"].length, 4, "header, two lines, totals");
  } finally {
    await deleteCostingRecord(saved.id, actor);
  }
});
