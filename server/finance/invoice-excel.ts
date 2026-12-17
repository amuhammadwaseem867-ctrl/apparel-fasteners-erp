/*
 * An invoice as an Excel workbook (D-067): the same details as the
 * printed invoice — company, customer, lines, totals, payments — with
 * numbers as real numbers so the sheet can be added up and filtered.
 */

import ExcelJS from "exceljs";

import { invoiceBank } from "../../config/company.js";
import { getSetting } from "../settings/settings.service";
import { getInvoice } from "./finance.service";

type Company = Record<string, string | boolean | undefined>;

const num = (value: string | number | null | undefined) => (value === null || value === undefined || value === "" ? null : Number(value));
const TYPE_TITLE: Record<string, string> = { SALES_TAX: "SALES TAX INVOICE", NON_TAX: "NON SALES TAX INVOICE" };

export async function invoiceWorkbook(id: string) {
  const [invoice, company] = await Promise.all([getInvoice(id), getSetting("company.profile") as Promise<Company>]);
  const book = new ExcelJS.Workbook();
  book.creator = String(company.name || "AF7");
  book.created = new Date();
  const sheet = book.addWorksheet(invoice.invoiceNumber.slice(0, 31), { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  sheet.columns = [
    { width: 6 }, { width: 44 }, { width: 14 }, { width: 14 }, { width: 12 }, { width: 8 }, { width: 12 }, { width: 12 }, { width: 14 }, { width: 8 }, { width: 13 }, { width: 15 },
  ];
  const money = "#,##0.00";
  const bold = { bold: true };
  const border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } } as const;

  sheet.addRow([String(company.legalName || company.name || "AF7")]).font = { bold: true, size: 14 };
  if (company.address) sheet.addRow([String(company.address)]);
  const contact = [company.phone && `Tel: ${company.phone}`, company.email, company.website].filter(Boolean).join("  ·  ");
  if (contact) sheet.addRow([contact]);
  if (company.taxRegistration) sheet.addRow([`NTN #: ${company.taxRegistration}`]);
  sheet.addRow([]);
  const title = sheet.addRow([TYPE_TITLE[invoice.invoiceType] ?? "INVOICE"]);
  title.font = { bold: true, size: 13 };
  if (invoice.status !== "ISSUED") sheet.addRow([invoice.status === "DRAFT" ? "DRAFT: not issued. This is not a valid invoice." : "CANCELLED: this invoice is void."]).font = { bold: true, color: { argb: "FFB42318" } };
  sheet.addRow([]);

  const fields: [string, string | null | undefined][] = [
    ["Invoice no.", invoice.invoiceNumber],
    ["Invoice date", invoice.invoiceDate],
    ["Due date", invoice.dueDate],
    ["Customer", invoice.customerName],
    ["Address", invoice.customerAddress],
    ["Contact #", invoice.customerPhone],
    ["Contact person", invoice.customerContactPerson],
    ["Customer NTN #", invoice.customerNtn],
    ["Customer STRN #", invoice.customerStrn],
    ["Customer PO #", invoice.customerPo],
    ["Order no.", invoice.salesOrderNumber],
  ];
  for (const [label, value] of fields) {
    if (!value) continue;
    const row = sheet.addRow(["", label, value]);
    row.getCell(2).font = bold;
  }
  sheet.addRow([]);

  const header = sheet.addRow(["#", "Description", "Finish", "Tape colour", "Size", "Unit", "Quantity", "Rate", "Amount", "GST %", "GST", "Total"]);
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2A44" } };
    cell.border = border;
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  const first = header.number + 1;
  for (const line of invoice.lines) {
    const discount = Number(line.discountPercent) > 0 ? ` (less ${line.discountPercent}%)` : "";
    const row = sheet.addRow([
      line.lineNo, `${line.description}${discount}`, line.finish ?? "", line.color ?? "", line.size ?? "", line.unit,
      num(line.quantity), num(line.unitPrice), Number(line.grossAmount) - Number(line.discountAmount), num(line.taxPercent), num(line.taxAmount), num(line.lineTotal),
    ]);
    row.eachCell({ includeEmpty: true }, (cell) => { cell.border = border; });
    row.getCell(2).alignment = { wrapText: true, vertical: "top" };
  }
  const last = sheet.lastRow!.number;
  for (const col of ["H", "I", "K", "L"]) for (let r = first; r <= last; r += 1) sheet.getCell(`${col}${r}`).numFmt = money;
  for (let r = first; r <= last; r += 1) sheet.getCell(`G${r}`).numFmt = "#,##0.###";

  const total = (label: string, value: string | number, strong = false) => {
    const row = sheet.addRow(["", "", "", "", "", "", "", "", "", "", label, Number(value)]);
    row.getCell(11).font = bold;
    row.getCell(12).numFmt = money;
    if (strong) row.getCell(12).font = bold;
  };
  const totalQuantity = invoice.lines.reduce((sum, line) => sum + Number(line.quantity), 0);
  const qtyRow = sheet.addRow(["", "", "", "", "", "Total qty", totalQuantity]);
  qtyRow.getCell(6).font = bold;
  qtyRow.getCell(7).numFmt = "#,##0.###";
  total("Subtotal", invoice.subtotal);
  if (Number(invoice.discountTotal) > 0) total("Discount", -Number(invoice.discountTotal));
  if (Number(invoice.taxTotal) > 0) total("GST", invoice.taxTotal);
  total("Invoice total", invoice.totalAmount, true);
  if (invoice.status === "ISSUED" && (Number(invoice.credited) > 0 || Number(invoice.received) > 0)) {
    total("Credited", invoice.credited);
    total("Received", invoice.received);
    total("Balance due", invoice.outstanding, true);
  }

  if (invoice.notes) {
    sheet.addRow([]);
    sheet.addRow(["", `Notes: ${invoice.notes}`]);
  }
  const account = invoiceBank(company, invoice.invoiceType);
  const bank: [string, unknown][] = [["Bank name", account.bankName], ["Account title", account.accountName], ["Account no.", account.accountNumber], ["IBAN", account.iban], ["Bank code", account.bankCode], ["Branch code", account.branchCode], ["Branch / address", account.bankBranch]];
  if (bank.some(([, value]) => value)) {
    sheet.addRow([]);
    sheet.addRow(["", "Bank details"]).font = bold;
    for (const [label, value] of bank) if (value) sheet.addRow(["", label, String(value)]);
  }

  const posted = invoice.receipts.filter((receipt: { status: string }) => receipt.status === "POSTED");
  if (posted.length) {
    const sheet2 = book.addWorksheet("Payments");
    sheet2.columns = [{ header: "Receipt", width: 18 }, { header: "Date", width: 12 }, { header: "Method", width: 14 }, { header: "Reference", width: 22 }, { header: "Amount", width: 15 }];
    sheet2.getRow(1).font = bold;
    for (const receipt of posted) sheet2.addRow([receipt.receiptNumber, receipt.receiptDate, receipt.method, receipt.reference ?? "", Number(receipt.amount)]).getCell(5).numFmt = money;
  }

  const buffer = await book.xlsx.writeBuffer();
  return { buffer: Buffer.from(buffer), fileName: `${invoice.invoiceNumber.replace(/[^\w.-]+/g, "_")}.xlsx` };
}
