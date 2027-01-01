/*
 * Sales tax summary (D-119), the owner's monthly sheet (Sales_Tax_Summary_
 * Nov_26.xlsx): every sales tax invoice of a month, worked out from the
 * ERP's own records: confirmed ERP sales tax invoices, the sales tax
 * invoices from before the ERP (the archive, zipper and INJ-… moulding,
 * and the Trimco AF-5xxx invoices), and confirmed sales tax moulding
 * orders. Per invoice: order no., company, date, description, NTN,
 * quantity, amount without GST, GST and amount with GST; and the totals.
 */

import ExcelJS from "exceljs";

import { db } from "../core/database/client";
import { AppError } from "../core/errors/app-error";

const T = "pg/text@1" as const;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export type SalesTaxRow = {
  source: "ERP" | "ARCHIVE" | "MOULDING"; id: string; number: string; company: string; date: string; description: string; ntn: string;
  quantity: number; amount: number; tax: number; total: number;
};

const round = (value: number) => Math.round(value * 100) / 100;

export async function getSalesTaxSummary(month: string) {
  if (!MONTH.test(month ?? "")) throw new AppError("Use a month like 2026-11.", { code: "VALIDATION_FAILED", status: 400 });
  const from = `${month}-01`;
  const to = `${month}-31`;
  const rows = (await db.runtime().query(db.raw.sql`
    select 'ERP' as source, i.id::text as id, i."invoiceNumber" as number, c.name as company, i."invoiceDate" as date,
      coalesce((select string_agg(distinct l.description, ' + ') from erp_invoice_lines l where l."invoiceId" = i.id), '') as description,
      coalesce(c.ntn, '') as ntn,
      coalesce((select sum(l.quantity) from erp_invoice_lines l where l."invoiceId" = i.id), 0)::text as quantity,
      (i.subtotal - i."discountTotal")::text as amount, i."taxTotal"::text as tax, i."totalAmount"::text as total
    from erp_invoices i join erp_customers c on c.id = i."customerId"
    where i."invoiceType" = 'SALES_TAX' and i.status = 'ISSUED' and i."invoiceDate" >= ${from} and i."invoiceDate" <= ${to}
    union all
    select 'ARCHIVE', a.id::text, a.number, coalesce(c.name, a."customerName", ''), a."documentDate",
      coalesce((select string_agg(distinct l.description, ' + ') from erp_invoice_archive_lines l where l."archiveId" = a.id), ''),
      coalesce(nullif(a."customerNtn", ''), c.ntn, ''),
      coalesce((select sum(l.quantity) from erp_invoice_archive_lines l where l."archiveId" = a.id), 0)::text,
      a.subtotal::text, a."taxTotal"::text, a."totalAmount"::text
    from erp_invoice_archive a left join erp_customers c on c.id = a."customerId"
    where a.kind = 'SALES_TAX' and a."documentDate" >= ${from} and a."documentDate" <= ${to}
    union all
    select 'MOULDING', o.id::text, o."orderNumber", c.name, o."orderDate",
      coalesce((select string_agg(distinct l."productName", ' + ') from erp_moulding_order_lines l where l."orderId" = o.id), ''),
      coalesce(c.ntn, ''),
      coalesce((select sum(l.quantity) from erp_moulding_order_lines l where l."orderId" = o.id), 0)::text,
      o.subtotal::text, o."taxTotal"::text, o."totalAmount"::text
    from erp_moulding_orders o join erp_customers c on c.id = o."customerId"
    where o."invoiceType" = 'SALES_TAX' and o.status = 'CONFIRMED' and o."orderDate" >= ${from} and o."orderDate" <= ${to}
  `.returnsRow({ source: T, id: T, number: T, company: T, date: T, description: T, ntn: T, quantity: T, amount: T, tax: T, total: T }).build())) as unknown as Array<Record<string, string>>;
  const list: SalesTaxRow[] = rows
    .map((row) => ({
      source: row.source as SalesTaxRow["source"], id: row.id, number: row.number, company: row.company, date: String(row.date).slice(0, 10),
      description: row.description, ntn: row.ntn, quantity: Number(row.quantity), amount: round(Number(row.amount)), tax: round(Number(row.tax)), total: round(Number(row.total)),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number, "en", { numeric: true }));
  const totals = list.reduce((sum, row) => ({ amount: round(sum.amount + row.amount), tax: round(sum.tax + row.tax), total: round(sum.total + row.total) }), { amount: 0, tax: 0, total: 0 });
  return { month, rows: list, totals, invoices: list.length };
}

const monthTitle = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

/* The summary as the owner's sheet: one sheet named for the month, the same columns, a Total row. */
export async function salesTaxSummaryWorkbook(month: string) {
  const summary = await getSalesTaxSummary(month);
  const book = new ExcelJS.Workbook();
  book.created = new Date();
  const sheet = book.addWorksheet(monthTitle(month), { views: [{ state: "frozen", ySplit: 1 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  sheet.columns = [{ width: 7 }, { width: 14 }, { width: 34 }, { width: 12 }, { width: 40 }, { width: 14 }, { width: 14 }, { width: 18 }, { width: 15 }, { width: 18 }];
  const thin = { style: "thin" as const };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const head = sheet.addRow(["Sr No", "Order No", "Company Name", "Date", "Description", "NTN Number", "Order QTY In Pcs /Mtr", "Amount Without GST", "18% GST", "Amount With GST"]);
  head.eachCell((cell) => {
    cell.font = { bold: true };
    cell.border = border;
    cell.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE6EAF2" } };
  });
  head.height = 32;
  summary.rows.forEach((row, index) => {
    const added = sheet.addRow([index + 1, row.number, row.company, new Date(`${row.date}T00:00:00Z`), row.description, row.ntn, row.quantity, row.amount, row.tax, row.total]);
    added.eachCell({ includeEmpty: true }, (cell) => { cell.border = border; });
    added.getCell(4).numFmt = "dd-mm-yy";
    added.getCell(7).numFmt = "#,##0.###";
    for (const column of [8, 9, 10]) added.getCell(column).numFmt = "#,##0.00";
    added.getCell(5).alignment = { wrapText: true, vertical: "top" };
  });
  const last = sheet.rowCount;
  const total = sheet.addRow(["Total", "", "", "", "", "", "",
    { formula: `SUM(H2:H${last})`, result: summary.totals.amount },
    { formula: `SUM(I2:I${last})`, result: summary.totals.tax },
    { formula: `SUM(J2:J${last})`, result: summary.totals.total }]);
  sheet.mergeCells(total.number, 1, total.number, 6);
  total.eachCell({ includeEmpty: true }, (cell, column) => {
    cell.font = { bold: true };
    cell.border = border;
    if (column >= 8) cell.numFmt = "#,##0.00";
  });
  return { buffer: Buffer.from(await book.xlsx.writeBuffer()), fileName: `Sales_Tax_Summary_${monthTitle(month).replace(/\s+/g, "_")}.xlsx` };
}
