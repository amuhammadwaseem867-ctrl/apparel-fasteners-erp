/*
 * Costing history as Excel (D-068): the whole list (with the page's
 * filters) as one workbook — a row per costing plus every cost item —
 * and one costing on its own: lines, consumption, cost items, totals.
 */

import ExcelJS from "exceljs";

import { db } from "../core/database/client";
import { costingRecordQuerySchema, getCostingRecord } from "./costing.service";
import { MASTER_WIDTHS, type MasterCosting, type MasterSection, writeMasterCosting } from "./master-sheet";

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

const MONEY = "#,##0.00;[Red]-#,##0.00";
const QTY = "#,##0.###";
const RATE = "#,##0.0000";
const PCT = "0.0%;[Red]-0.0%";
const bold = { bold: true };
const STYLE = "TableStyleMedium2";

export const sectionLabel = (section: Section) => section.end === "Moulding" ? `Injection moulding · ${(section.lines?.[0] as { mouldingRate?: { name: string } } | undefined)?.mouldingRate?.name ?? ""}` : `#${section.gauge} ${section.end}${section.material === "Aluminium" ? " · Aluminium" : ""}${
  section.chainSource === "no-chain" ? " · customer's chain" : section.chainSource === "plating-only" ? " · plating job" : ""}`;

const typeOf = (source: string) => (source === "INVOICE" ? "Invoice" : "Quick");
const marginOf = (revenue: number, profit: number) => (revenue > 0 ? profit / revenue : null);

/* A column of an Excel table: its header, width, number format and what its totals row shows. */
type Column = { name: string; width?: number; format?: string; total?: "sum" | "label" | { formula: (rows: { first: number; last: number }) => string } };

let tableCount = 0;

/* Every sheet prints landscape on A4, one page wide. */
const PAGE = { pageSetup: { paperSize: 9, orientation: "landscape" as const, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } } };

/*
 * Writes a real Excel table (banded rows, filter buttons, header style,
 * optional totals row) at `row`, with an optional bold title above it.
 * Returns the first free row after it, leaving one blank row.
 */
function table(sheet: ExcelJS.Worksheet, row: number, columns: Column[], data: unknown[][], options: { title?: string; totals?: boolean } = {}) {
  let top = row;
  if (options.title) {
    const title = sheet.getRow(top);
    title.getCell(1).value = options.title;
    title.font = { bold: true, size: 12, color: { argb: "FF1F2A44" } };
    top += 1;
  }
  const totals = Boolean(options.totals) && data.length > 0;
  const rows = data.length ? data : [columns.map(() => null)];
  const first = top + 1;
  const last = top + rows.length;
  tableCount += 1;
  sheet.addTable({
    name: `T${tableCount}_${sheet.name.replace(/[^A-Za-z0-9]/g, "")}`.slice(0, 250),
    ref: `A${top}`,
    headerRow: true,
    totalsRow: totals,
    style: { theme: STYLE, showRowStripes: true },
    columns: columns.map((column, index) => {
      const total = column.total;
      if (!totals || !total) return { name: column.name, filterButton: true };
      if (total === "label" || (index === 0 && total !== "sum")) return { name: column.name, filterButton: true, totalsRowLabel: "TOTAL" };
      if (total === "sum") return { name: column.name, filterButton: true, totalsRowFunction: "sum" };
      return { name: column.name, filterButton: true, totalsRowFunction: "custom", totalsRowFormula: total.formula({ first, last }) };
    }),
    rows,
  });
  columns.forEach((column, index) => {
    const cells = sheet.getColumn(index + 1);
    if (column.width && (!cells.width || cells.width < column.width)) cells.width = column.width;
    if (!column.format) return;
    for (let r = first; r <= last + (totals ? 1 : 0); r += 1) sheet.getCell(r, index + 1).numFmt = column.format;
  });
  // Paint the table on the cells too, so it looks the same in Excel, WPS, LibreOffice and Google Sheets.
  const thin = { style: "thin" as const, color: { argb: "FFB8C2D6" } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });
  for (let c = 1; c <= columns.length; c += 1) {
    const head = sheet.getCell(top, c);
    head.font = { bold: true, color: { argb: "FFFFFFFF" } };
    head.fill = fill("FF1F2A44");
    head.border = border;
    for (let r = first; r <= last; r += 1) {
      const cell = sheet.getCell(r, c);
      cell.border = border;
      if ((r - first) % 2 === 1) cell.fill = fill("FFEEF2F8");
    }
    if (totals) {
      const cell = sheet.getCell(last + 1, c);
      cell.font = bold;
      cell.fill = fill("FFD9E1F2");
      cell.border = { ...border, top: { style: "medium", color: { argb: "FF1F2A44" } } };
    }
  }
  sheet.getRow(top).alignment = { vertical: "middle", wrapText: true };
  sheet.getRow(top).height = 30;
  return last + (totals ? 1 : 0) + 2;
}

const letter = (index: number) => String.fromCharCode(65 + index);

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
      -- D-107: injection moulding costings (INJ-…) only under Injection moulding, and only they there.
      and ((upper(coalesce(reference, '')) like 'INJ-%') = (${filters.business} = 'MOULDING'))
      and (${filters.from} = '' or "documentDate" >= ${filters.from})
      and (${filters.to} = '' or "documentDate" <= ${filters.to})
    order by "documentDate" desc, "recordNumber" desc
  `.returnsRow({
    recordNumber: "pg/text@1", source: "pg/text@1", documentDate: "pg/text@1", customerName: "pg/text@1", reference: "pg/text@1",
    pieces: "pg/text@1", revenue: "pg/text@1", materialCost: "pg/text@1", profit: "pg/text@1", notCostedRevenue: "pg/text@1", data: "pg/text@1",
  }).build());

  const book = new ExcelJS.Workbook();
  book.created = new Date();
  const list = book.addWorksheet("Costing history", { ...PAGE, views: [{ state: "frozen", ySplit: 1 }] });
  const value = 6; // column G: value
  table(list, 1, [
    { name: "Costing no.", width: 17, total: "label" },
    { name: "Date", width: 11 },
    { name: "Type", width: 9 },
    { name: "Invoice / reference", width: 18 },
    { name: "Customer", width: 30 },
    { name: "Pieces", width: 11, format: "#,##0", total: "sum" },
    { name: "Value (before GST)", width: 17, format: MONEY, total: "sum" },
    { name: "Material cost", width: 15, format: MONEY, total: "sum" },
    { name: "Profit", width: 15, format: MONEY, total: "sum" },
    // Margin on the costings that have prices: profit / their value.
    { name: "Margin", width: 9, format: PCT, total: { formula: ({ first, last }) => `IFERROR(SUBTOTAL(109,I${first}:I${last})/SUMIFS(${letter(value)}${first}:${letter(value)}${last},H${first}:H${last},"<>"),"")` } },
    { name: "Not costed lines", width: 15, format: MONEY, total: "sum" },
  ], records.map((record) => {
    const revenue = Number(record.revenue);
    const priced = revenue > 0;
    return [
      record.recordNumber, record.documentDate, typeOf(record.source), record.reference, record.customerName, Number(record.pieces), revenue,
      priced ? Number(record.materialCost) : null, priced ? Number(record.profit) : null, marginOf(revenue, Number(record.profit)), Number(record.notCostedRevenue),
    ];
  }), { totals: true });

  // Every costing in the list, one after another, laid out like the master costing sheet (D-071).
  const master = masterSheet(book, "All costings");
  let at = 1;
  for (const record of records) {
    at = writeMasterCosting(master, at, toMaster(record, JSON.parse(record.data) as Saved));
    master.getRow(at - 1).addPageBreak();
    at += 1;
  }

  const items = book.addWorksheet("Cost items", { ...PAGE, views: [{ state: "frozen", ySplit: 1 }] });
  const itemRows: unknown[][] = [];
  for (const record of records) {
    const saved = JSON.parse(record.data) as Saved;
    for (const section of saved.sections ?? []) {
      for (const item of section.items) {
        itemRows.push([record.recordNumber, record.documentDate, record.reference, record.customerName, sectionLabel(section), item.name, item.unit,
          item.required, item.rejection, item.total, item.unitPrice, item.expense, item.perPiece]);
      }
      if (section.scrap?.value > 0) {
        itemRows.push([record.recordNumber, record.documentDate, record.reference, record.customerName, sectionLabel(section), "Less: brass scrap recovered", "Kg",
          section.scrap.kg, null, section.scrap.kg, null, -section.scrap.value, null]);
      }
    }
  }
  table(items, 1, [
    { name: "Costing no.", width: 17, total: "label" }, { name: "Date", width: 11 }, { name: "Invoice / reference", width: 18 }, { name: "Customer", width: 26 },
    { name: "Section", width: 30 }, { name: "Item", width: 28 }, { name: "Unit", width: 7 },
    { name: "Required", width: 12, format: QTY }, { name: "Wastage", width: 11, format: QTY }, { name: "Total qty", width: 12, format: QTY },
    { name: "Rate", width: 11, format: RATE }, { name: "Expense", width: 14, format: MONEY, total: "sum" }, { name: "Per piece", width: 11, format: RATE },
  ], itemRows, { totals: true });

  const buffer = await book.xlsx.writeBuffer();
  const stamp = filters.from || filters.to ? `${filters.from || "start"}_to_${filters.to || "today"}` : new Date().toISOString().slice(0, 10);
  return { buffer: Buffer.from(buffer), fileName: `costing-history-${stamp}.xlsx` };
}

/* A sheet set up like the master costing sheet: its column widths, A4 portrait one page wide. */
function masterSheet(book: ExcelJS.Workbook, name: string) {
  const sheet = book.addWorksheet(name, {
    pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
  });
  MASTER_WIDTHS.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
  return sheet;
}

function toMaster(record: { recordNumber: string; reference: string; customerName: string; documentDate: string; source: string; revenue: string; materialCost: string; profit: string; notCostedRevenue: string }, saved: Saved): MasterCosting {
  return {
    recordNumber: record.recordNumber, reference: record.reference, customerName: record.customerName, documentDate: record.documentDate, source: record.source,
    revenue: Number(record.revenue), materialCost: Number(record.materialCost), profit: Number(record.profit), notCostedRevenue: Number(record.notCostedRevenue),
    sections: (saved.sections ?? []) as unknown as MasterSection[], skipped: saved.skipped ?? [],
  };
}

/* One costing, laid out like the master costing sheet (D-071), plus the lines sold. */
export async function costingRecordWorkbook(id: string) {
  const record = await getCostingRecord(id);
  const saved = (typeof record.data === "string" ? JSON.parse(record.data) : record.data) as Saved;
  const book = new ExcelJS.Workbook();
  book.created = new Date();
  writeMasterCosting(masterSheet(book, "Costing"), 1, toMaster(record, saved));

  const sold = book.addWorksheet("Lines sold", PAGE);
  table(sold, 1, [
    { name: "#", width: 5, total: "label" }, { name: "Item", width: 50 }, { name: "Size", width: 12 }, { name: "Finish", width: 16 }, { name: "Tape colour", width: 14 },
    { name: "Unit", width: 8 }, { name: "Quantity", width: 12, format: QTY, total: "sum" }, { name: "Amount", width: 15, format: MONEY, total: "sum" },
  ], (saved.order?.lines ?? []).map((line, index) => [line.lineNo ?? index + 1, line.productName, line.size ?? "", line.finish ?? "", line.tapeColor ?? "", line.unit ?? "", line.quantity, line.amount ?? null]), { totals: true });

  const buffer = await book.xlsx.writeBuffer();
  return { buffer: Buffer.from(buffer), fileName: `${record.recordNumber}${record.reference ? `_${record.reference}` : ""}.xlsx`.replace(/[^\w.-]+/g, "_") };
}
