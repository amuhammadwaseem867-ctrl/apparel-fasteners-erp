/*
 * Customer ledger as Excel in the owner's own layout (D-105, D-109: "jese
 * mene bheja tha vesy", Customer_Ledger_Local-2026-AF-PAK.xlsx): company
 * name and address, "Customer Name:", Opening Balance, then P/I #, Date,
 * PO #, DC #, Description, Debit (Invoice Amount), Credit (Received
 * Amount) and Balance (a running formula, as in the owner's sheets), the
 * Total and the Closing Balance, and the signature block. The old balance
 * (or, for a period, what is brought forward) is the Opening Balance.
 */

import ExcelJS from "exceljs";

import { getCustomerLedger } from "./customer-account.service";
import type { LedgerQuery } from "./finance.validation";

type Ledger = Awaited<ReturnType<typeof getCustomerLedger>>;
export type SheetLedger = Pick<Ledger, "customer" | "from" | "to" | "rows" | "balance">;

/* The owner's sheets: accounting format without paisa, 13 pt. */
export const ACCOUNTING = '_-* #,##0_-;\\-* #,##0_-;_-* "-"??_-;_-@_-';
export const COMPANY = ["APPAREL FASTENER PVT LTD", "Plot# 33 B Block Punjab Small Sundar ", " Industrial Estate II Raiwind Road Lahore"];
const SIZE = 13;
const thin = { style: "thin" as const };
const border = { top: thin, bottom: thin, left: thin, right: thin };

/* Writes one customer's ledger; returns the cell holding the closing balance (e.g. "H24"). */
export function writeLedgerSheet(sheet: ExcelJS.Worksheet, ledger: SheetLedger) {
  sheet.columns = [{ width: 15.4 }, { width: 17.4 }, { width: 13 }, { width: 13 }, { width: 72.4 }, { width: 18.6 }, { width: 21.3 }, { width: 19.3 }];
  const font = (bold = false) => ({ bold, size: SIZE });
  COMPANY.forEach((line, index) => {
    const row = sheet.getRow(index + 1);
    row.getCell(1).value = line;
    row.getCell(1).font = font(true);
    row.getCell(1).alignment = { horizontal: "center" };
    sheet.mergeCells(index + 1, 1, index + 1, 8);
  });
  const name = sheet.getCell("A5");
  name.value = `Customer Name:${ledger.customer.name}`;
  name.font = font(true);
  if (ledger.from || ledger.to) {
    const period = sheet.getCell("F5");
    period.value = `Period: ${ledger.from || "start"} to ${ledger.to || "today"}`;
    period.font = font(true);
    sheet.mergeCells("F5:H5");
  }
  // The old balance, or for a period the balance brought forward, opens the sheet.
  const opening = ledger.rows.filter((row) => row.kind === "OPENING");
  const entries = ledger.rows.filter((row) => row.kind !== "OPENING");
  const openingValue = opening.reduce((sum, row) => sum + Number(row.debit) - Number(row.credit), 0);
  sheet.getCell("G6").value = "Opening Balance";
  sheet.getCell("G6").font = font(true);
  sheet.getCell("H6").value = openingValue;
  sheet.getCell("H6").font = font(true);
  sheet.getCell("H6").numFmt = ACCOUNTING;

  const head = sheet.getRow(7);
  ["P/I #", "Date", "PO #", "DC #", "Description", "      Debit       (Invoice Amount)", "Credit                          (Received Amount)", "Balance"]
    .forEach((label, index) => {
      const cell = head.getCell(index + 1);
      cell.value = label;
      cell.font = font(index > 0);
      cell.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
      cell.border = border;
    });
  head.height = 35.25;

  let at = 8;
  for (const row of entries) {
    const line = sheet.getRow(at);
    const date = row.date ? new Date(`${row.date}T00:00:00Z`) : null;
    const particulars = row.kind === "OLD" ? row.description || row.particulars : row.particulars;
    line.values = [row.reference || null, date, row.poNumber || null, row.dcNumber || null, particulars || null,
      Number(row.debit) || null, Number(row.credit) || null,
      { formula: `+H${at - 1 === 7 ? 6 : at - 1}+F${at}-G${at}`, result: Number(row.balance) }];
    line.eachCell({ includeEmpty: true }, (cell, index) => {
      if (index > 8) return;
      cell.font = font();
      cell.border = border;
      if (index === 2) cell.numFmt = "mm-dd-yy";
      if (index >= 6) cell.numFmt = ACCOUNTING;
    });
    at += 1;
  }
  const lastEntry = at - 1;
  const closingRef = lastEntry >= 8 ? `H${lastEntry}` : "H6";
  const total = sheet.getRow(at);
  total.getCell(1).value = "Total";
  total.getCell(6).value = lastEntry >= 8 ? { formula: `SUM(F8:F${lastEntry})`, result: entries.reduce((sum, row) => sum + Number(row.debit), 0) } : 0;
  total.getCell(7).value = lastEntry >= 8 ? { formula: `SUM(G8:G${lastEntry})`, result: entries.reduce((sum, row) => sum + Number(row.credit), 0) } : 0;
  for (let index = 1; index <= 8; index += 1) {
    const cell = total.getCell(index);
    cell.font = font(true);
    cell.border = border;
    if (index >= 6) cell.numFmt = ACCOUNTING;
  }
  const closing = sheet.getRow(at + 1);
  closing.getCell(1).value = "Closing Balance";
  closing.getCell(8).value = { formula: closingRef, result: Number(ledger.balance) };
  for (let index = 1; index <= 8; index += 1) {
    const cell = closing.getCell(index);
    cell.font = font(true);
    cell.border = border;
    if (index === 8) cell.numFmt = ACCOUNTING;
  }
  const closingCell = `H${at + 1}`;

  // The owner's signature block.
  const sign = at + 9;
  const both = (row: number, left: string, right: string) => {
    sheet.getCell(`A${row}`).value = left;
    sheet.getCell(`F${row}`).value = right;
    sheet.getCell(`A${row}`).font = { bold: true };
    sheet.getCell(`F${row}`).font = { bold: true };
  };
  both(sign, "Customer or Customer Representative", "Apparel Fastener(Pvt Ltd) Representative");
  both(sign + 4, "Name:____________________________", "Name:____________________________");
  both(sign + 9, "Signature:_________________________", "Signature:_________________________");
  both(sign + 14, "Date:_____________________________", "Date:_____________________________");
  sheet.pageSetup = { orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  return closingCell;
}

export async function customerLedgerWorkbook(customerId: string, query: LedgerQuery) {
  const ledger = await getCustomerLedger(customerId, query);
  const book = new ExcelJS.Workbook();
  book.created = new Date();
  writeLedgerSheet(book.addWorksheet((ledger.customer.name.replace(/[:\\/?*[\]']/g, " ").trim().slice(0, 31)) || "Customer ledger"), ledger);
  const buffer = await book.xlsx.writeBuffer();
  const safe = ledger.customer.name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "customer";
  return { buffer: Buffer.from(buffer), fileName: `ledger-${safe}${ledger.from || ledger.to ? `-${ledger.from || "start"}-to-${ledger.to || "today"}` : ""}.xlsx` };
}
