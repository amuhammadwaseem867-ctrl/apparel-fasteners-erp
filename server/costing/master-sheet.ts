/*
 * A costing laid out like the owner's Master Sheet-Costing.xlsx (D-071):
 * navy order details, then per section (gauge and end) the blue-titled
 * blocks of the master sheet — material unit prices, chain roll
 * consumption, brass per piece, wastage, brass scrap recoverable,
 * material requirement & consumption, total material cost against order
 * and the stock-out receipt. The side notes of the master sheet are left out.
 * Values are the engine's own numbers (the same as the printed costing).
 */

import type ExcelJS from "exceljs";

export type MasterItem = { key?: string; name: string; unit: string; required: number; rejection: number; total: number; unitPrice: number; rejectionValue?: number; expense: number; perPiece: number };
export type MasterLine = {
  lineNo: number; productName: string; finish?: string | null; size?: string | null; quantity: number; sizeCm?: number; cutCm?: number;
  meters: number; rolls: number; tapeKg: number; teethCm?: number; brassGramsPerZipper?: number; brassKg: number;
};
export type MasterSection = {
  gauge: string; end: string; material: string; chainSource?: string; countUnit?: string; pieces: number; meters: number; rolls?: number; tapeKg: number; brassKg: number;
  lines: MasterLine[]; items: MasterItem[]; wastage?: { kg: number; rolls: number; meters: number; brassKg: number; tapeKg: number };
  scrap: { kg: number; value: number; perPiece?: number }; totalExpense: number; rejectionValue?: number; materialCost: number; perPiece: number;
};
export type MasterCosting = {
  recordNumber: string; reference: string; customerName: string; documentDate: string; source: string;
  revenue: number; materialCost: number; profit: number; notCostedRevenue: number;
  sections: MasterSection[]; skipped: { lineNo: number; productName: string; reason: string }[];
};

const NAVY = "FF002060";
const LIGHT = "FFDCE6F1";
const MID = "FFB8CCE4";
const QTY = "#,##0.###";
const KG = "#,##0.000";
const MONEY = "#,##0.00;[Red]-#,##0.00";
const RATE = "#,##0.0000";
const SIZE = 12;

const thin = { style: "thin" as const, color: { argb: "FF000000" } };
const BORDER = { top: thin, left: thin, bottom: thin, right: thin };
const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });

/* The master sheet's column widths (A to H). */
export const MASTER_WIDTHS = [28, 22, 22, 24, 22, 22, 22, 24];

type Style = { bg?: string; bold?: boolean; white?: boolean; format?: string; size?: number; left?: boolean };

function put(sheet: ExcelJS.Worksheet, row: number, col: number, value: unknown, style: Style = {}) {
  const cell = sheet.getCell(row, col);
  cell.value = (value ?? null) as ExcelJS.CellValue;
  cell.font = { size: style.size ?? SIZE, bold: style.bold ?? false, color: { argb: style.white ? "FFFFFFFF" : "FF000000" } };
  cell.alignment = { horizontal: style.left ? "left" : "center", vertical: "middle", wrapText: true };
  cell.border = BORDER;
  if (style.bg) cell.fill = fill(style.bg);
  if (style.format) cell.numFmt = style.format;
  return cell;
}

/* A merged title bar across columns from..to. */
function bar(sheet: ExcelJS.Worksheet, row: number, text: string, from: number, to: number, style: Style = {}) {
  for (let c = from; c <= to; c += 1) put(sheet, row, c, null, style);
  sheet.mergeCells(row, from, row, to);
  put(sheet, row, from, text, { bold: true, ...style });
}

/* Every block is as wide as the sheet: columns A to H. */
const WIDTH = 8;

/*
 * One row of a block: each value takes `spans[i]` columns (merged), so
 * that every block lines up from A to H. Styles may differ per cell.
 */
function cells(sheet: ExcelJS.Worksheet, row: number, values: unknown[], spans: number[], style: Style | Style[] = {}) {
  let col = 1;
  values.forEach((value, index) => {
    const span = spans[index] ?? 1;
    const cellStyle = Array.isArray(style) ? style[index] ?? {} : style;
    for (let c = col; c < col + span; c += 1) put(sheet, row, c, null, cellStyle);
    if (span > 1) sheet.mergeCells(row, col, row, col + span - 1);
    put(sheet, row, col, value, cellStyle);
    col += span;
  });
}

const HEAD: Style = { bold: true, bg: NAVY, white: true };
const SUB: Style = { bold: true, bg: LIGHT };

function header(sheet: ExcelJS.Worksheet, row: number, titles: string[], spans = titles.map(() => 1), style: Style = HEAD, height = 36) {
  cells(sheet, row, titles, spans, style);
  sheet.getRow(row).height = height;
}

/* A block's title: a light-blue bar from A to H. */
const title = (sheet: ExcelJS.Worksheet, row: number, text: string) => bar(sheet, row, text, 1, WIDTH, { bg: LIGHT, size: 13 });

const day = (iso: string) => (iso ? new Date(`${iso}T00:00:00Z`) : null);
const unitLabel = (section: MasterSection) => (section.countUnit === "Mtr" ? "MTR" : section.countUnit === "Kg" ? "KG" : "PCS");
export const masterSectionTitle = (section: MasterSection) => section.end === "Moulding" ? `Injection moulding, ${(section.lines?.[0] as { mouldingRate?: { name: string } } | undefined)?.mouldingRate?.name ?? ""}` : `${section.gauge}#, ${section.end}${section.material === "Aluminium" ? " (Aluminium)" : ""}${
  section.chainSource === "no-chain" ? " (customer's chain)" : section.chainSource === "plating-only" ? " (plating job)" : ""}`;

/* Items handed out from the store for this section (the master sheet's stock-out receipt). */
const ISSUED = new Set(["tape", "brass", "aluminium-chain", "aluminium-teeth", "aluminium-teeth-plain", "bottom-stop", "pin-box", "two-way-pin-box", "puller", "top-stop"]);

/* Writes one costing from `row`; returns the next free row. */
export function writeMasterCosting(sheet: ExcelJS.Worksheet, start: number, costing: MasterCosting) {
  let row = start;
  const DATA = 20;

  // Order details, once per costing.
  bar(sheet, row, `${costing.recordNumber} · Order Details`, 1, WIDTH, { bg: NAVY, white: true, size: 16 });
  sheet.getRow(row).height = 28;
  row += 1;
  header(sheet, row, ["Date", "Order NO.", "Customer Name", "Costing no."], [1, 2, 3, 2], { ...HEAD, size: 13 }, 24);
  row += 1;
  cells(sheet, row, [day(costing.documentDate), costing.reference || "—", costing.customerName || "—", costing.recordNumber], [1, 2, 3, 2],
    [{ format: "dd-mmm-yyyy", size: 13 }, { size: 13 }, { size: 13 }, { size: 13 }]);
  sheet.getRow(row).height = 24;
  row += 2;

  for (const section of costing.sections) {
    const name = masterSectionTitle(section);
    const brass = section.material !== "Aluminium" && (section.chainSource ?? "full") === "full" && section.brassKg > 0;
    const isPart = section.end === "Tape" || section.end === "Slider" || section.end === "Pin" || section.end === "Moulding";

    // Section name.
    bar(sheet, row, name, 1, WIDTH, { bg: NAVY, white: true, size: 14 });
    sheet.getRow(row).height = 26;
    row += 2;

    // Just material unit price: up to 8 per row, the last one widened to H.
    const priced = section.items.filter((item) => item.unitPrice);
    if (priced.length) {
      title(sheet, row, "Just Material Unit Price");
      row += 1;
      for (let from = 0; from < priced.length; from += WIDTH) {
        const chunk = priced.slice(from, from + WIDTH);
        const spans = chunk.map((_, index) => (index === chunk.length - 1 ? WIDTH - (chunk.length - 1) : 1));
        header(sheet, row, chunk.map((item) => `${item.name}/ ${item.unit} (PKR)`), spans, SUB, 36);
        row += 1;
        cells(sheet, row, chunk.map((item) => item.unitPrice), spans, { format: RATE });
        sheet.getRow(row).height = DATA;
        row += 1;
      }
      row += 1;
    }

    // Chain roll consumption.
    if (!isPart && section.lines.some((line) => line.meters > 0)) {
      const firstLine = section.lines[0];
      const margin = firstLine?.cutCm !== undefined && firstLine?.sizeCm !== undefined ? (firstLine.cutCm ?? 0) - (firstLine.sizeCm ?? 0) : 0;
      title(sheet, row, `${section.gauge}# Chain Roll Consumption- Size in CM`);
      row += 1;
      header(sheet, row, ["SR#", `QTY (${unitLabel(section)})`, "SIZE IN (CM)", `SIZE IN CM WITH +${Number(margin.toFixed(2))} CM MARGIN`, "CM", "Meters", "ROLLS", "TAPE IN KG"]);
      row += 1;
      const first = row;
      for (const line of section.lines) {
        cells(sheet, row, [line.lineNo, line.quantity, line.sizeCm ?? null, line.cutCm ?? null, (line.cutCm ?? 0) * line.quantity, line.meters, line.rolls, line.tapeKg],
          [1, 1, 1, 1, 1, 1, 1, 1], [{}, { format: QTY }, { format: "0.00" }, { format: "0.00" }, { format: "#,##0.00" }, { format: "#,##0.00" }, { format: RATE }, { format: KG }]);
        sheet.getRow(row).height = DATA;
        row += 1;
      }
      const last = row - 1;
      cells(sheet, row, [
        `TOTAL ${unitLabel(section)}`, { formula: `SUM(B${first}:B${last})`, result: section.pieces }, "TOTAL MTR REQUIRED",
        { formula: `SUM(F${first}:F${last})`, result: section.meters },
        { formula: `SUM(G${first}:G${last})`, result: section.rolls ?? section.lines.reduce((sum, line) => sum + line.rolls, 0) },
        { formula: `SUM(H${first}:H${last})`, result: section.tapeKg },
      ], [1, 1, 3, 1, 1, 1], [HEAD, { ...HEAD, format: QTY }, HEAD, { ...HEAD, format: "#,##0.00" }, { ...HEAD, format: RATE }, { ...HEAD, format: KG }]);
      sheet.getRow(row).height = 22;
      row += 1;
      cells(sheet, row, ["", "Meters", "Rolls", "Tape in Kg"], [5, 1, 1, 1], [{}, SUB, SUB, SUB]);
      row += 2;
    }

    // Brass per piece and complete order.
    if (brass) {
      title(sheet, row, "Brass Calculation Per Piece and Complete Order");
      row += 1;
      header(sheet, row, ["S.No", "Size in CM", "Qty", "Zipper Size in Meter", "Per Meter Brass (g)", "Per Zipper Brass Weight (g)", "Total Brass Weight (g)", "Total Brass Weight (Kg)"]);
      row += 1;
      const first = row;
      for (const line of section.lines) {
        const teethM = (line.teethCm ?? 0) / 100;
        cells(sheet, row, [line.lineNo, line.teethCm ?? null, line.quantity, teethM, teethM ? (line.brassGramsPerZipper ?? 0) / teethM : null, line.brassGramsPerZipper ?? null, line.brassKg * 1000, line.brassKg],
          [1, 1, 1, 1, 1, 1, 1, 1], [{}, { format: "0.00" }, { format: QTY }, { format: RATE }, { format: "0.00" }, { format: "0.000" }, { format: "#,##0.00" }, { format: KG }]);
        sheet.getRow(row).height = DATA;
        row += 1;
      }
      const last = row - 1;
      cells(sheet, row, ["Total", { formula: `SUM(C${first}:C${last})`, result: section.pieces }, "", { formula: `SUM(G${first}:G${last})`, result: section.brassKg * 1000 },
        { formula: `G${row}/1000`, result: section.brassKg }], [2, 1, 3, 1, 1], [HEAD, { ...HEAD, format: QTY }, HEAD, { ...HEAD, format: "#,##0.00" }, { ...HEAD, format: KG }]);
      sheet.getRow(row).height = 22;
      row += 2;
    }

    // Wastage and brass scrap recoverable.
    if (brass && section.wastage) {
      const w = section.wastage;
      const spans = [2, 1, 1, 2, 2];
      title(sheet, row, "Wastage");
      row += 1;
      header(sheet, row, ["Total Weight (KG)", "Wastage in Rolls", "Wastage in Meters", "Brass Wastage (KG)", "Tape Wastage (KG)"], spans, SUB);
      row += 1;
      cells(sheet, row, [w.kg, w.rolls, w.meters, w.brassKg, w.tapeKg], spans, { format: RATE });
      sheet.getRow(row).height = DATA;
      row += 2;
      const scrapSpans = [2, 3, 3];
      title(sheet, row, "Brass Scrap Recoverable");
      row += 1;
      header(sheet, row, ["Brass Scrap (KG)", "Recoverable Value (PKR)", "Recoverable Value Against Each Piece"], scrapSpans, SUB);
      row += 1;
      cells(sheet, row, [section.scrap.kg, section.scrap.value, section.scrap.perPiece ?? (section.pieces ? section.scrap.value / section.pieces : 0)], scrapSpans,
        [{ format: RATE }, { bold: true, format: MONEY }, { format: RATE }]);
      sheet.getRow(row).height = DATA;
      row += 2;
    }

    // Material requirement & consumption.
    title(sheet, row, "Material Requirement & Consumption");
    row += 1;
    header(sheet, row, ["Item Name", "Required Material", "Rejection in (Kg, Pcs)", "Total Utilized Material (Kg, Pcs)", "Unit Price/(KG, Pcs)", "Rejection Value PKR", "Total Expense", "Per Piece Cost Against Order (PKR)"],
      undefined, HEAD, 48);
    row += 1;
    const first = row;
    for (const item of section.items) {
      const pcs = item.unit === "Pcs";
      cells(sheet, row, [`${item.name} (${item.unit})`, item.required, item.rejection || null, item.total, item.unitPrice, item.rejectionValue ?? item.rejection * item.unitPrice, item.expense, item.perPiece],
        [1, 1, 1, 1, 1, 1, 1, 1], [{ ...SUB, left: true }, { format: pcs ? "#,##0" : KG }, { format: RATE }, { format: pcs ? "#,##0" : KG }, { format: RATE }, { format: MONEY }, { format: MONEY }, { format: RATE }]);
      sheet.getRow(row).height = 22;
      row += 1;
    }
    const last = row - 1;
    cells(sheet, row, ["Total", { formula: `SUM(F${first}:F${last})`, result: section.rejectionValue ?? 0 }, { formula: `SUM(G${first}:G${last})`, result: section.totalExpense },
      { formula: `SUM(H${first}:H${last})`, result: section.pieces ? section.totalExpense / section.pieces : 0 }],
    [5, 1, 1, 1], [HEAD, { ...HEAD, format: MONEY }, { ...HEAD, format: MONEY }, { ...HEAD, format: RATE }]);
    sheet.getRow(row).height = 22;
    const totalRow = row;
    row += 2;

    // Total material cost against order (expense less brass scrap).
    header(sheet, row, ["Total Material Cost Against Order", "Per Piece"], [6, 2], { ...HEAD, size: 13 }, 24);
    row += 1;
    const scrap = section.scrap.value ? `-${section.scrap.value}` : "";
    cells(sheet, row, [{ formula: `G${totalRow}${scrap}`, result: section.materialCost }, section.perPiece], [6, 2],
      [{ bold: true, bg: MID, format: MONEY, size: 14 }, { bold: true, bg: MID, format: RATE, size: 14 }]);
    sheet.getRow(row).height = 26;
    row += 2;

    // Stock-out receipt.
    const issued = section.items.filter((item) => (item.key ? ISSUED.has(item.key) : item.name !== "Packing"));
    if (issued.length) {
      bar(sheet, row, "Stock-Out Receipt – Inventory Issued to Production", 1, WIDTH, { bg: NAVY, white: true, size: 14 });
      sheet.getRow(row).height = 26;
      row += 1;
      cells(sheet, row, ["FD/Order No.:", costing.reference || costing.recordNumber, "Customer:", costing.customerName || "—"], [1, 3, 1, 3], [SUB, {}, SUB, {}]);
      sheet.getRow(row).height = 22;
      row += 1;
      title(sheet, row, "Order Description Details");
      row += 1;
      const finish = [...new Set(section.lines.map((line) => line.finish).filter(Boolean))].join(", ") || "—";
      cells(sheet, row, ["Item", name, "Finish", finish], [1, 3, 1, 3], [SUB, {}, SUB, {}]);
      sheet.getRow(row).height = 22;
      row += 1;
      title(sheet, row, "📦 Stock-Out Details");
      row += 1;
      const spans = [1, 2, 1, 1, 1, 1, 1];
      header(sheet, row, ["S. No.", "Item Description", "Quantity Issued", "UOM", "Item Code", "Rack Location", "Remarks"], spans);
      row += 1;
      issued.forEach((item, index) => {
        cells(sheet, row, [index + 1, item.name, item.total, item.unit, null, null, null], spans, [{}, { left: true }, { format: item.unit === "Pcs" ? "#,##0" : KG }, {}, {}, {}, {}]);
        sheet.getRow(row).height = DATA;
        row += 1;
      });
      cells(sheet, row, ["Date:", day(costing.documentDate), ""], [1, 2, 5], [SUB, { format: "dd-mmm-yyyy" }, {}]);
      sheet.getRow(row).height = DATA;
      row += 3;
    }
  }

  // The costing's value and profit (the ERP's own summary, after the sections).
  bar(sheet, row, "Order Value & Profit", 1, WIDTH, { bg: NAVY, white: true, size: 14 });
  sheet.getRow(row).height = 26;
  row += 1;
  const valueSpans = [2, 2, 2, 1, 1];
  header(sheet, row, ["Order Value (before GST)", "Total Material Cost", "Profit", "Margin", "Lines not costed (value)"], valueSpans, SUB);
  row += 1;
  const hasPrice = costing.revenue > 0;
  cells(sheet, row, [costing.revenue, costing.materialCost, hasPrice ? costing.profit : "no prices", hasPrice ? costing.profit / costing.revenue : "—", costing.notCostedRevenue], valueSpans,
    [{ bold: true, format: MONEY }, { bold: true, format: MONEY }, { bold: true, format: MONEY }, { bold: true, format: "0.0%;[Red]-0.0%" }, { format: MONEY }]);
  sheet.getRow(row).height = 24;
  row += 1;
  if (costing.skipped.length) {
    row += 1;
    title(sheet, row, "Lines not costed");
    row += 1;
    header(sheet, row, ["#", "Item", "Why"], [1, 4, 3], SUB, 22);
    row += 1;
    for (const line of costing.skipped) {
      cells(sheet, row, [line.lineNo, line.productName, line.reason], [1, 4, 3], [{}, { left: true }, { left: true }]);
      sheet.getRow(row).height = 30;
      row += 1;
    }
  }
  return row + 1;
}
