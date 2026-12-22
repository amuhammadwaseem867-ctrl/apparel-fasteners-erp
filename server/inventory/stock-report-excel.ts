/*
 * The stock report as Excel (D-093), in the pattern of AF7's workbook:
 * one sheet for sliders, stops, pin boxes and chain rolls, section by
 * section with a grand total row each, and one sheet per tape library.
 */

import ExcelJS from "exceljs";

import { getStockReport, type StockReportRow } from "./stock-report.service";

const NAVY = "FF1F2A44";
type Column = [string, number, string | null, (row: StockReportRow) => string | number | null];

const COLUMNS: Record<string, Column[]> = {
  pieces: [
    ["SKU Code", 11, null, (r) => r.sku], ["Description", 30, null, (r) => r.name], ["Logo", 13, null, (r) => r.logo], ["Colour", 15, null, (r) => r.colour],
    ["Material", 11, null, (r) => r.material], ["Weight / KG", 11, "#,##0.##", (r) => r.piecesPerKg], ["Quantity in KG", 13, "#,##0.000", (r) => r.kg],
    ["Quantity in Pieces", 15, "#,##0", (r) => r.quantity], ["Unit Price", 11, "#,##0.00", (r) => r.unitPrice || null], ["Amount", 15, "#,##0.00", (r) => r.amount || null],
    ["Placement", 16, null, (r) => r.placement],
  ],
  chain: [
    ["SKU Code", 11, null, (r) => r.sku], ["Description", 40, null, (r) => r.name], ["Roll / CM", 12, null, (r) => r.rollType], ["Colour", 15, null, (r) => r.colour],
    ["Material", 11, null, (r) => r.material], ["Size in Meters", 12, "#,##0", (r) => r.rollMeters], ["Quantity in Meters", 15, "#,##0.000", (r) => r.quantity],
    ["No of Chain Rolls", 14, "#,##0.000", (r) => r.rolls], ["Unit Price", 11, "#,##0.00", (r) => r.unitPrice || null], ["Amount", 15, "#,##0.00", (r) => r.amount || null],
    ["Placement", 16, null, (r) => r.placement],
  ],
  tape: [
    ["SKU Code", 10, null, (r) => r.sku], ["Book Page #", 11, null, (r) => r.page], ["Description", 13, null, (r) => r.name], ["Logo", 20, null, (r) => r.logo],
    ["Colour", 16, null, (r) => r.colour], ["Specific Shade", 32, null, (r) => r.shade], ["Material", 11, null, (r) => r.material],
    ["Quantity in KG", 13, "#,##0.000", (r) => r.quantity], ["Unit Price", 11, "#,##0.00", (r) => r.unitPrice || null], ["Amount", 14, "#,##0.00", (r) => r.amount || null],
    ["Placement", 16, null, (r) => r.placement],
  ],
};
// The columns a section's grand total row adds up.
const TOTALLED: Record<string, string[]> = {
  pieces: ["Quantity in KG", "Quantity in Pieces", "Amount"],
  chain: ["Quantity in Meters", "No of Chain Rolls", "Amount"],
  tape: ["Quantity in KG", "Amount"],
};

const letter = (index: number) => String.fromCharCode(65 + index);
const thin = { style: "thin" as const, color: { argb: "FFB8C1D1" } };
const border = { top: thin, bottom: thin, left: thin, right: thin };

export async function stockReportWorkbook() {
  const report = await getStockReport();
  const book = new ExcelJS.Workbook();
  book.created = new Date();
  const today = new Date().toISOString().slice(0, 10);
  const sheets = new Map<string, ExcelJS.Worksheet>();

  for (const section of report.sections) {
    const sheetName = section.kind === "tape" ? section.title.replace("#", "").replace(/\s+/g, " ") : "Sales & Stock Detail";
    let sheet = sheets.get(sheetName);
    const columns = COLUMNS[section.kind];
    if (!sheet) {
      sheet = book.addWorksheet(sheetName);
      sheets.set(sheetName, sheet);
      sheet.columns = columns.map(([, width]) => ({ width }));
      const title = sheet.addRow([`AF7 Stock Report as on ${today}`]);
      title.font = { bold: true, size: 13, color: { argb: NAVY } };
    }
    sheet.addRow([]);
    const heading = sheet.addRow([section.title]);
    heading.font = { bold: true, size: 12, color: { argb: NAVY } };
    const head = sheet.addRow(columns.map(([name]) => name));
    head.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      cell.border = border;
    });
    const first = sheet.rowCount + 1;
    for (const row of section.rows) {
      const added = sheet.addRow(columns.map(([, , , value]) => value(row)));
      added.eachCell({ includeEmpty: true }, (cell, index) => {
        cell.border = border;
        const format = columns[index - 1]?.[2];
        if (format) cell.numFmt = format;
      });
    }
    const last = sheet.rowCount;
    const total = sheet.addRow(columns.map(([name], index) => {
      if (index === 0) return "Grand Total";
      if (!TOTALLED[section.kind].includes(name) || last < first) return null;
      return { formula: `SUM(${letter(index)}${first}:${letter(index)}${last})` };
    }));
    total.eachCell({ includeEmpty: true }, (cell, index) => {
      cell.font = { bold: true };
      cell.border = border;
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE6EAF2" } };
      const format = columns[index - 1]?.[2];
      if (format) cell.numFmt = format;
    });
  }
  for (const sheet of sheets.values()) sheet.views = [{ state: "frozen", ySplit: 1 }];

  const buffer = await book.xlsx.writeBuffer();
  return { buffer: Buffer.from(buffer), fileName: `stock-report-${today}.xlsx` };
}
