/*
 * Injection moulding invoices as Excel (D-116): one invoice (an archived
 * INJ-… invoice or proforma, or a moulding order's invoice) with company,
 * customer, lines, totals and bank details, numbers as real numbers; and
 * the whole Moulding invoices list in one sheet, a row per line, with
 * totals. Archived documents are any archive number (the archive's print
 * page uses the same download).
 */

import ExcelJS from "exceljs";

import { invoiceBank } from "../../config/company.js";
import { db } from "../core/database/client";
import { getArchivedInvoice } from "../finance/invoice-archive.service";
import { getSetting } from "../settings/settings.service";
import { getMouldingOrder } from "./moulding.service";

type Company = Record<string, string | boolean | undefined>;
type Line = { description: string; color?: string; size?: string; unit: string; quantity: number; rate: number | null; amount: number | null };
type Doc = {
  number: string; title: string; date: string; status?: string; invoiceType: string;
  customer: [string, string | null | undefined][]; lines: Line[]; subtotal: number; tax: number; total: number; notes?: string;
};

const MONEY = "#,##0.00";
const QTY = "#,##0.###";
const NAVY = "FF1F2A44";
const border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } } as const;
const KIND_TITLE: Record<string, string> = { SALES_TAX: "SALES TAX INVOICE", NON_TAX: "NON SALES TAX INVOICE", PROFORMA: "PROFORMA INVOICE", ORDER_SHEET: "ORDER SHEET" };
const num = (value: unknown) => (value === null || value === undefined || value === "" ? null : Number(value));
const fileName = (number: string) => `${number.replace(/[^\w.-]+/g, "_")}.xlsx`;

function writeInvoice(book: ExcelJS.Workbook, company: Company, doc: Doc) {
  const sheet = book.addWorksheet(doc.number.slice(0, 31), { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  sheet.columns = [{ width: 6 }, { width: 42 }, { width: 14 }, { width: 14 }, { width: 8 }, { width: 13 }, { width: 12 }, { width: 15 }];
  sheet.addRow([String(company.legalName || company.name || "AF7")]).font = { bold: true, size: 14 };
  if (company.address) sheet.addRow([String(company.address)]);
  const contact = [company.phone && `Tel: ${company.phone}`, company.email, company.website].filter(Boolean).join("  ·  ");
  if (contact) sheet.addRow([contact]);
  sheet.addRow([]);
  sheet.addRow([doc.title]).font = { bold: true, size: 13 };
  sheet.addRow(["INJECTION MOULDING"]).font = { bold: true, color: { argb: NAVY } };
  if (doc.status === "DRAFT") sheet.addRow(["DRAFT: not confirmed."]).font = { bold: true, color: { argb: "FFB42318" } };
  if (doc.status === "CANCELLED") sheet.addRow(["CANCELLED: this invoice is void."]).font = { bold: true, color: { argb: "FFB42318" } };
  sheet.addRow([]);
  for (const [label, value] of [["Invoice no.", doc.number], ["Dated", doc.date], ["NTN #", company.taxRegistration ? String(company.taxRegistration) : ""], ...doc.customer] as [string, string][]) {
    if (!value) continue;
    sheet.addRow(["", label, value]).getCell(2).font = { bold: true };
  }
  sheet.addRow([]);

  const header = sheet.addRow(["#", "Description", "Colour", "Size", "Unit", "Quantity", "Rate", "Amount"]);
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    cell.border = border;
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  doc.lines.forEach((line, index) => {
    const row = sheet.addRow([index + 1, line.description, line.color ?? "", line.size ?? "", line.unit, line.quantity, line.rate, line.amount]);
    row.eachCell({ includeEmpty: true }, (cell) => { cell.border = border; });
    row.getCell(2).alignment = { wrapText: true, vertical: "top" };
    row.getCell(6).numFmt = QTY;
    row.getCell(7).numFmt = MONEY;
    row.getCell(8).numFmt = MONEY;
  });
  const quantity = doc.lines.reduce((sum, line) => sum + line.quantity, 0);
  const qty = sheet.addRow(["", "", "", "", "Total qty", quantity]);
  qty.getCell(5).font = { bold: true };
  qty.getCell(6).numFmt = QTY;
  const total = (label: string, value: number, strong = false) => {
    const row = sheet.addRow(["", "", "", "", "", "", label, value]);
    row.getCell(7).font = { bold: true };
    row.getCell(8).numFmt = MONEY;
    if (strong) row.getCell(8).font = { bold: true };
  };
  total("Amount", doc.subtotal);
  if (doc.invoiceType === "SALES_TAX" || doc.tax > 0) total("Sales tax 18%", doc.tax);
  total("Total", doc.total, true);
  if (doc.notes) {
    sheet.addRow([]);
    sheet.addRow(["", `Notes: ${doc.notes}`]);
  }
  const account = invoiceBank(company, doc.invoiceType === "SALES_TAX" ? "SALES_TAX" : "NON_TAX");
  const bank: [string, unknown][] = [["Bank name", account.bankName], ["Account title", account.accountName], ["Account no.", account.accountNumber], ["IBAN", account.iban], ["Bank code", account.bankCode], ["Branch code", account.branchCode], ["Branch / address", account.bankBranch]];
  if (bank.some(([, value]) => value)) {
    sheet.addRow([]);
    sheet.addRow(["", "Bank details"]).font = { bold: true };
    for (const [label, value] of bank) if (value) sheet.addRow(["", label, String(value)]);
  }
  sheet.addRow([]);
  sheet.addRow(["", "This is a system-generated document and does not require a signature."]).font = { italic: true, size: 9 };
}

async function archivedDoc(id: string): Promise<Doc> {
  const doc = (await getArchivedInvoice(id)) as unknown as Record<string, string> & { number: string; lines: Array<Record<string, string | number>> };
  return {
    number: doc.number, title: KIND_TITLE[doc.kind] ?? "INVOICE", date: doc.documentDate, invoiceType: doc.kind,
    customer: [["Customer", doc.customerName], ["Address", doc.customerAddress], ["Contact #", doc.customerPhone], ["Contact person", doc.customerContact],
      ["Customer NTN #", doc.customerNtn], ["Customer STRN #", doc.customerStrn], ["Customer PO #", doc.customerPo]],
    lines: doc.lines.map((line) => ({
      description: String(line.description), color: String(line.tapeColor ?? ""), size: String(line.size ?? ""), unit: String(line.unit),
      quantity: Number(line.quantity), rate: num(line.rate), amount: num(line.amount),
    })),
    subtotal: Number(doc.subtotal), tax: Number(doc.taxTotal), total: Number(doc.totalAmount), notes: doc.notes,
  };
}

/* An archived document (e.g. INJ-26-041) as Excel. */
export async function archivedInvoiceWorkbook(id: string) {
  const [doc, company] = await Promise.all([archivedDoc(id), getSetting("company.profile") as Promise<Company>]);
  const book = new ExcelJS.Workbook();
  book.created = new Date();
  writeInvoice(book, company, doc);
  return { buffer: Buffer.from(await book.xlsx.writeBuffer()), fileName: fileName(doc.number) };
}

/* A moulding order's invoice (D-079) as Excel. */
export async function mouldingOrderInvoiceWorkbook(id: string) {
  const [order, company] = await Promise.all([getMouldingOrder(id), getSetting("company.profile") as Promise<Company>]);
  const record = order as unknown as Record<string, string>;
  const doc: Doc = {
    number: order.orderNumber, title: order.invoiceType === "SALES_TAX" ? "SALES TAX INVOICE" : "NON SALES TAX INVOICE", date: record.orderDate,
    status: order.status, invoiceType: record.invoiceType,
    customer: [["Customer", record.customerName], ["Address", record.customerAddress], ["Contact #", record.customerPhone], ["Contact person", record.customerContactPerson],
      ["Customer NTN #", record.customerNtn], ["Customer STRN #", record.customerStrn], ["Customer PO #", record.customerPo], ["Delivery date", record.deliveryDate]],
    lines: order.lines.map((line) => ({
      description: String(line.productName ?? ""), color: String(line.color ?? ""), size: String(line.size ?? ""), unit: String(line.unit ?? ""),
      quantity: Number(line.quantity), rate: Number(line.unitPrice) || null, amount: Number(line.lineTotal) || null,
    })),
    subtotal: Number(record.subtotal), tax: Number(record.taxTotal), total: Number(record.totalAmount), notes: order.notes,
  };
  const book = new ExcelJS.Workbook();
  book.created = new Date();
  writeInvoice(book, company, doc);
  return { buffer: Buffer.from(await book.xlsx.writeBuffer()), fileName: fileName(order.orderNumber) };
}

/* Every moulding invoice (INJ-… in the archive) in one sheet, a row per line, with totals (D-116). */
export async function mouldingInvoicesWorkbook(search = "") {
  const like = `%${search.trim().toLowerCase()}%`;
  const T = "pg/text@1" as const;
  const rows = (await db.runtime().query(db.raw.sql`
    select a.number, a.kind, a."documentDate" as date, coalesce(c.name, a."customerName", '') as customer, coalesce(a."customerPo", '') as po,
      l."lineNo"::text as "lineNo", l.description, coalesce(l."tapeColor", '') as color, coalesce(l.size, '') as size, l.unit,
      l.quantity::text as quantity, coalesce(l.rate::text, '') as rate, coalesce(l.amount::text, '') as amount,
      a.subtotal::text as subtotal, a."taxTotal"::text as tax, a."totalAmount"::text as total
    from erp_invoice_archive a join erp_invoice_archive_lines l on l."archiveId" = a.id
    left join erp_customers c on c.id = a."customerId"
    where upper(a.number) like 'INJ-%'
      and (${search.trim()} = '' or lower(a.number || ' ' || coalesce(c.name, a."customerName", '')) like ${like})
    order by a."documentDate", a.number, l."lineNo"
  `.returnsRow({ number: T, kind: T, date: T, customer: T, po: T, lineNo: T, description: T, color: T, size: T, unit: T, quantity: T, rate: T, amount: T, subtotal: T, tax: T, total: T }).build())) as unknown as Array<Record<string, string>>;

  const book = new ExcelJS.Workbook();
  book.created = new Date();
  const sheet = book.addWorksheet("Moulding invoices", { views: [{ state: "frozen", ySplit: 3 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  sheet.columns = [{ width: 14 }, { width: 12 }, { width: 18 }, { width: 34 }, { width: 18 }, { width: 34 }, { width: 10 }, { width: 10 }, { width: 7 }, { width: 13 }, { width: 10 }, { width: 14 }, { width: 13 }, { width: 15 }];
  sheet.addRow(["Injection moulding invoices"]).font = { bold: true, size: 13 };
  sheet.addRow([`Downloaded ${new Date().toISOString().slice(0, 10)}${search.trim() ? ` · search "${search.trim()}"` : ""}`]);
  const header = sheet.addRow(["Invoice", "Date", "Type", "Customer", "PO #", "Description", "Colour", "Size", "Unit", "Quantity", "Rate", "Amount", "Sales tax", "Invoice total"]);
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    cell.border = border;
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  let amount = 0;
  let tax = 0;
  let total = 0;
  for (const row of rows) {
    // The invoice's tax and total on its first line only, so the columns add up.
    const first = row.lineNo === "1";
    const added = sheet.addRow([row.number, row.date, KIND_TITLE[row.kind] ?? row.kind, row.customer, row.po, row.description, row.color, row.size, row.unit,
      Number(row.quantity), num(row.rate), num(row.amount), first ? Number(row.tax) : null, first ? Number(row.total) : null]);
    added.eachCell({ includeEmpty: true }, (cell) => { cell.border = border; });
    added.getCell(10).numFmt = QTY;
    for (const column of [11, 12, 13, 14]) added.getCell(column).numFmt = MONEY;
    amount += Number(row.amount || 0);
    if (first) { tax += Number(row.tax); total += Number(row.total); }
  }
  const sum = sheet.addRow(["TOTAL", "", "", `${new Set(rows.map((row) => row.number)).size} invoices`, "", "", "", "", "", null, null, amount, tax, total]);
  sum.eachCell({ includeEmpty: true }, (cell, column) => {
    cell.font = { bold: true };
    cell.border = border;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE6EAF2" } };
    if (column >= 12) cell.numFmt = MONEY;
  });
  return { buffer: Buffer.from(await book.xlsx.writeBuffer()), fileName: "moulding-invoices.xlsx" };
}
