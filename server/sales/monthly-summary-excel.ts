/*
 * The monthly summary as Excel (D-069): one row per month of the year
 * with a formula total row, the same figures as the page and printout.
 */

import ExcelJS from "exceljs";

import { getMonthlySummary } from "./monthly-summary.service";

const MONEY = "#,##0.00";

export async function monthlySummaryWorkbook(query: unknown) {
  const summary = await getMonthlySummary(query);
  const book = new ExcelJS.Workbook();
  book.created = new Date();
  const sheet = book.addWorksheet(`Monthly summary ${summary.year}`);
  const columns: [string, number, string | null][] = [
    ["Month", 13, null], ["Orders", 9, "#,##0"], ["Customers", 11, "#,##0"], ["Pieces", 12, "#,##0"],
    ["Order value (before GST)", 17, MONEY], ["Order value (with GST)", 17, MONEY], ["Invoices", 9, "#,##0"], ["Invoiced", 15, MONEY],
    ["Deliveries", 10, "#,##0"], ["Pieces delivered", 13, "#,##0"], ["Received", 15, MONEY],
    ["Costings", 9, "#,##0"], ["Sale value (before GST)", 17, MONEY], ["Material cost", 15, MONEY], ["Profit", 15, MONEY], ["Margin", 9, "0.0%"],
  ];
  sheet.columns = columns.map(([header, width]) => ({ header, width }));
  const head = sheet.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2A44" } };
  head.alignment = { vertical: "middle", wrapText: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];

  for (const month of summary.months) {
    const costed = Number(month.costedValue);
    sheet.addRow([
      new Date(`${month.month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }),
      month.orders, month.customers, month.pieces, Number(month.value), Number(month.valueWithTax), month.invoices, Number(month.invoiced),
      month.deliveries, month.deliveredPieces, Number(month.received), month.costings, costed, Number(month.materialCost), Number(month.profit),
      costed > 0 ? Number(month.profit) / costed : null,
    ]);
  }
  const end = summary.months.length + 1;
  const col = (index: number) => String.fromCharCode(65 + index);
  const total = sheet.addRow([`Total ${summary.year}`, ...columns.slice(1).map((_, i) => {
    const letter = col(i + 1);
    if (letter === "C") return null; // customers are not additive across months
    if (letter === "P") return { formula: `IF(M${end + 1}>0,O${end + 1}/M${end + 1},"")` };
    return { formula: `SUM(${letter}2:${letter}${end})` };
  })]);
  total.font = { bold: true };
  columns.forEach(([, , format], index) => { if (format) sheet.getColumn(index + 1).numFmt = format; });
  sheet.addRow([]);
  sheet.addRow(["Order value is before GST unless marked; cancelled orders are left out. Invoiced counts approved invoices. Costing figures come from the Costing history; costings without prices are left out."]);

  const buffer = await book.xlsx.writeBuffer();
  return { buffer: Buffer.from(buffer), fileName: `monthly-summary-${summary.year}.xlsx` };
}
