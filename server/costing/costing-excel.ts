/*
 * Costing history as Excel (D-068): the whole list (with the page's
 * filters) as one workbook — a row per costing plus every cost item —
 * and one costing on its own: lines, consumption, cost items, totals.
 */

import ExcelJS from "exceljs";

import { db } from "../core/database/client";
import { costingRecordQuerySchema, getCostingRecord } from "./costing.service";

type Item = { name: string; unit: string; required: number; rejection: number; total: number; unitPrice: number; expense: number; perPiece: number };
type Line = { lineNo: number; productName: string; finish?: string | null; size?: string | null; quantity: number; meters: number; rolls: number; tapeKg: number; brassKg: number };
type Section = {
  gauge: string; end: string; material: string; chainSource?: string; countUnit?: string; pieces: number; meters: number; tapeKg: number; brassKg: number;
  lines: Line[]; items: Item[]; scrap: { kg: number; value: number }; totalExpense: number; materialCost: number; perPiece: number;
};
type Saved = {
  order?: { lines?: { lineNo?: number; productName: string; size?: string; finish?: string; tapeColor?: string; unit?: string; quantity: number; amount?: number | null }[] };
  sections?: Section[]; skipped?: { lineNo: number; productName: string; reason: string }[]; notes?: string[];
};

const MONEY = "#,##0.00";
const QTY = "#,##0.###";
const bold = { bold: true };

export const sectionLabel = (section: Section) => `#${section.gauge} ${section.end}${section.material === "Aluminium" ? " · Aluminium" : ""}${
  section.chainSource === "no-chain" ? " · customer's chain" : section.chainSource === "plating-only" ? " · plating job" : ""}`;

const typeOf = (source: string) => (source === "INVOICE" ? "Invoice" : "Quick");
const marginOf = (revenue: number, profit: number) => (revenue > 0 ? profit / revenue : null);

function header(sheet: ExcelJS.Worksheet, titles: string[], widths: number[]) {
  sheet.columns = titles.map((title, index) => ({ header: title, width: widths[index] ?? 14 }));
  const row = sheet.getRow(1);
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2A44" } };
  row.alignment = { vertical: "middle", wrapText: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

const formats = (sheet: ExcelJS.Worksheet, columns: Record<string, string>) => {
  for (const [key, format] of Object.entries(columns)) sheet.getColumn(key).numFmt = format;
};

/* Every costing matching the filters (no paging), with its cost items. */
export async function costingHistoryWorkbook(query: unknown) {
  const filters = costingRecordQuerySchema.parse(query ?? {});
  const like = `%${filters.search.toLowerCase()}%`;
  const records = await db.runtime().query(db.raw.sql`
    select "recordNumber", source, "documentDate", coalesce("customerName", '') as "customerName", coalesce(reference, '') as reference,
      pieces::text as pieces, revenue::text as revenue, "materialCost"::text as "materialCost", profit::text as profit, "notCostedRevenue"::text as "notCostedRevenue", data
    from erp_costing_records
    where (${filters.search} = '' or lower(coalesce("customerName", '') || ' ' || coalesce(reference, '') || ' ' || "recordNumber") like ${like})
      and (${filters.source} = '' or source = ${filters.source})
      and (${filters.from} = '' or "documentDate" >= ${filters.from})
      and (${filters.to} = '' or "documentDate" <= ${filters.to})
    order by "documentDate" desc, "recordNumber" desc
  `.returnsRow({
    recordNumber: "pg/text@1", source: "pg/text@1", documentDate: "pg/text@1", customerName: "pg/text@1", reference: "pg/text@1",
    pieces: "pg/text@1", revenue: "pg/text@1", materialCost: "pg/text@1", profit: "pg/text@1", notCostedRevenue: "pg/text@1", data: "pg/text@1",
  }).build());

  const book = new ExcelJS.Workbook();
  book.created = new Date();
  const list = book.addWorksheet("Costing history");
  header(list, ["Costing no.", "Date", "Type", "Invoice / reference", "Customer", "Pieces", "Value (before GST)", "Material cost", "Profit", "Margin", "Not costed lines"],
    [16, 11, 9, 18, 30, 11, 16, 15, 15, 9, 15]);
  for (const record of records) {
    const revenue = Number(record.revenue);
    const priced = revenue > 0;
    list.addRow([
      record.recordNumber, record.documentDate, typeOf(record.source), record.reference, record.customerName, Number(record.pieces), revenue,
      priced ? Number(record.materialCost) : null, priced ? Number(record.profit) : null, marginOf(revenue, Number(record.profit)), Number(record.notCostedRevenue),
    ]);
  }
  formats(list, { F: "#,##0", G: MONEY, H: MONEY, I: MONEY, J: "0.0%", K: MONEY });
  if (records.length) {
    const end = records.length + 1;
    const total = list.addRow(["TOTAL", "", "", "", `${records.length} costings`, { formula: `SUM(F2:F${end})` }, { formula: `SUM(G2:G${end})` },
      { formula: `SUM(H2:H${end})` }, { formula: `SUM(I2:I${end})` }, { formula: `IF(G${end + 1}>0,I${end + 1}/SUMIF(H2:H${end},"<>",G2:G${end}),"")` }, { formula: `SUM(K2:K${end})` }]);
    total.font = bold;
  }
  for (const record of records) {
    if (Number(record.revenue) > 0 && Number(record.profit) < 0) {
      const row = list.getRow(records.indexOf(record) + 2);
      row.getCell(9).font = { color: { argb: "FFB42318" } };
    }
  }
  list.autoFilter = { from: "A1", to: "K1" };

  const items = book.addWorksheet("Cost items");
  header(items, ["Costing no.", "Date", "Invoice / reference", "Customer", "Section", "Item", "Unit", "Required", "Wastage", "Total", "Rate", "Expense", "Per piece"],
    [16, 11, 18, 26, 30, 28, 7, 12, 11, 12, 11, 14, 11]);
  for (const record of records) {
    const saved = JSON.parse(record.data) as Saved;
    for (const section of saved.sections ?? []) {
      for (const item of section.items) {
        items.addRow([record.recordNumber, record.documentDate, record.reference, record.customerName, sectionLabel(section), item.name, item.unit,
          item.required, item.rejection, item.total, item.unitPrice, item.expense, item.perPiece]);
      }
      if (section.scrap?.value > 0) {
        items.addRow([record.recordNumber, record.documentDate, record.reference, record.customerName, sectionLabel(section), "Less: brass scrap recovered", "Kg",
          section.scrap.kg, null, section.scrap.kg, null, -section.scrap.value, null]);
      }
    }
  }
  formats(items, { H: QTY, I: QTY, J: QTY, K: "#,##0.0000", L: MONEY, M: "#,##0.0000" });
  items.autoFilter = { from: "A1", to: "M1" };

  const buffer = await book.xlsx.writeBuffer();
  const stamp = filters.from || filters.to ? `${filters.from || "start"}_to_${filters.to || "today"}` : new Date().toISOString().slice(0, 10);
  return { buffer: Buffer.from(buffer), fileName: `costing-history-${stamp}.xlsx` };
}

/* One costing: what was sold, what each section consumes, its cost items and totals. */
export async function costingRecordWorkbook(id: string) {
  const record = await getCostingRecord(id);
  const saved = (typeof record.data === "string" ? JSON.parse(record.data) : record.data) as Saved;
  const revenue = Number(record.revenue);
  const book = new ExcelJS.Workbook();
  book.created = new Date();

  const sheet = book.addWorksheet("Costing");
  sheet.columns = [{ width: 30 }, { width: 40 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 14 }];
  sheet.addRow([record.source === "INVOICE" ? "INVOICE COSTING" : "QUICK COSTING"]).font = { bold: true, size: 13 };
  sheet.addRow([]);
  const facts: [string, string | number | null][] = [
    ["Costing no.", record.recordNumber], ["Date", record.documentDate], ["Invoice / reference", record.reference || "—"], ["Customer", record.customerName || "—"],
    ["Value (before GST)", revenue], ["Material cost", revenue > 0 ? Number(record.materialCost) : null], ["Profit", revenue > 0 ? Number(record.profit) : null],
    ["Margin", marginOf(revenue, Number(record.profit))], ["Lines not costed (value)", Number(record.notCostedRevenue)],
  ];
  for (const [label, value] of facts) {
    const row = sheet.addRow([label, value]);
    row.getCell(1).font = bold;
    if (typeof value === "number") row.getCell(2).numFmt = label === "Margin" ? "0.0%" : MONEY;
    row.getCell(2).alignment = { horizontal: "left" };
  }
  if (revenue <= 0) sheet.addRow(["", "No prices on this costing: no profit or loss."]);
  for (const note of saved.notes ?? []) sheet.addRow(["Note", note]);

  const sold = book.addWorksheet("Lines sold");
  header(sold, ["#", "Item", "Size", "Finish", "Tape colour", "Unit", "Quantity", "Amount"], [5, 50, 12, 16, 14, 8, 12, 14]);
  for (const [index, line] of (saved.order?.lines ?? []).entries()) {
    sold.addRow([line.lineNo ?? index + 1, line.productName, line.size ?? "", line.finish ?? "", line.tapeColor ?? "", line.unit ?? "", line.quantity, line.amount ?? null]);
  }
  formats(sold, { G: QTY, H: MONEY });

  const use = book.addWorksheet("Consumption");
  header(use, ["Section", "#", "Item / finish", "Qty", "Size", "Meters", "Rolls", "Tape (kg)", "Brass (kg)"], [30, 5, 50, 11, 12, 12, 10, 11, 11]);
  for (const section of saved.sections ?? []) {
    for (const line of section.lines) {
      use.addRow([sectionLabel(section), line.lineNo, `${line.productName}${line.finish ? ` · ${line.finish}` : ""}`, line.quantity, line.size ?? "", line.meters, line.rolls, line.tapeKg, line.brassKg]);
    }
    use.addRow([`${sectionLabel(section)} total`, "", "", section.pieces, "", section.meters, null, section.tapeKg, section.brassKg]).font = bold;
  }
  formats(use, { D: QTY, F: "#,##0.000", G: "#,##0.000", H: "#,##0.000", I: "#,##0.000" });

  const cost = book.addWorksheet("Cost items");
  header(cost, ["Section", "Item", "Unit", "Required", "Wastage", "Total", "Rate", "Expense", "Per piece"], [30, 30, 7, 12, 11, 12, 11, 14, 11]);
  for (const section of saved.sections ?? []) {
    for (const item of section.items) cost.addRow([sectionLabel(section), item.name, item.unit, item.required, item.rejection, item.total, item.unitPrice, item.expense, item.perPiece]);
    if (section.scrap?.value > 0) cost.addRow([sectionLabel(section), "Less: brass scrap recovered", "Kg", section.scrap.kg, null, section.scrap.kg, null, -section.scrap.value, null]);
    cost.addRow([`${sectionLabel(section)} material cost`, "", "", null, null, null, null, section.materialCost, section.perPiece]).font = bold;
  }
  if (saved.sections?.length) {
    cost.addRow(["TOTAL MATERIAL COST", "", "", null, null, null, null, Number(record.materialCost), null]).font = bold;
  }
  formats(cost, { D: QTY, E: QTY, F: QTY, G: "#,##0.0000", H: MONEY, I: "#,##0.0000" });

  if (saved.skipped?.length) {
    const skipped = book.addWorksheet("Not costed");
    header(skipped, ["#", "Item", "Why"], [5, 50, 60]);
    for (const line of saved.skipped) skipped.addRow([line.lineNo, line.productName, line.reason]);
  }

  const buffer = await book.xlsx.writeBuffer();
  return { buffer: Buffer.from(buffer), fileName: `${record.recordNumber}${record.reference ? `_${record.reference}` : ""}.xlsx`.replace(/[^\w.-]+/g, "_") };
}
