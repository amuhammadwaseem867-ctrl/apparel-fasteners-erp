/*
 * Customer balances as Excel (D-109, D-111: "jis tarha days a rahy excel k
 * andar bhi same"): the Customer balances page's table, customer by
 * customer, with the same ageing columns (Invoices, Not yet due, 1–30,
 * 31–60, 61–90, Over 90 days, Total) and the same order (largest first),
 * the totals row, and the contact no.; headed as the owner's Customer
 * Summary (company, "Customer Outstanding Summary").
 */

import ExcelJS from "exceljs";

import { db } from "../core/database/client";
import { ACCOUNTING, COMPANY } from "./customer-ledger-excel";
import { getReceivables } from "./finance.service";

const LABELS: Record<string, string> = { current: "Not yet due", "1-30": "1–30 days", "31-60": "31–60 days", "61-90": "61–90 days", "90+": "Over 90 days" };
const thin = { style: "thin" as const };
const border = { top: thin, bottom: thin, left: thin, right: thin };
const BLUE = "FF00B0F0";

export async function receivablesWorkbook() {
  const report = await getReceivables();
  const phones = new Map((await db.runtime().query(db.raw.sql`
    select id::text as id, coalesce(phone, '') as phone from erp_customers
  `.returnsRow({ id: "pg/text@1", phone: "pg/text@1" }).build())).map((row) => [row.id, row.phone]));
  const buckets = report.buckets as readonly string[];
  const width = 3 + buckets.length + 2; // S.No, customer, invoices, buckets…, total, contact

  const book = new ExcelJS.Workbook();
  book.created = new Date();
  const sheet = book.addWorksheet("Customer Balances");
  sheet.columns = [{ width: 7 }, { width: 40 }, { width: 10 }, ...buckets.map(() => ({ width: 16 })), { width: 18 }, { width: 22 }];
  COMPANY.forEach((line, index) => {
    const cell = sheet.getCell(index + 1, 1);
    cell.value = line.trim();
    cell.font = { bold: true, size: 12 };
    cell.alignment = { horizontal: "center" };
    sheet.mergeCells(index + 1, 1, index + 1, width);
  });
  const title = sheet.getCell(5, 1);
  title.value = `Customer Outstanding Summary as of ${report.asOf}`;
  title.font = { bold: true, size: 12 };
  title.alignment = { horizontal: "center" };
  title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLUE } };
  sheet.mergeCells(5, 1, 5, width);

  const head = sheet.getRow(6);
  ["S.No", "Customer Name", "Invoices", ...buckets.map((bucket) => LABELS[bucket] ?? bucket), "Total", "Contact No"].forEach((label, index) => {
    const cell = head.getCell(index + 1);
    cell.value = label;
    cell.font = { bold: true, size: 12 };
    cell.border = border;
    cell.alignment = { wrapText: true, vertical: "middle", horizontal: index >= 2 ? "center" : "left" };
  });
  head.height = 32;
  sheet.views = [{ state: "frozen", ySplit: 6 }];

  const money = (cell: ExcelJS.Cell, value: number, overdue = false) => {
    cell.value = value;
    cell.numFmt = ACCOUNTING;
    if (overdue && value > 0) cell.font = { color: { argb: "FFC00000" } };
  };
  let at = 7;
  report.customers.forEach((customer, index) => {
    const row = sheet.getRow(at);
    row.getCell(1).value = index + 1;
    row.getCell(2).value = customer.customerName;
    row.getCell(3).value = customer.invoices;
    buckets.forEach((bucket, offset) => money(row.getCell(4 + offset), Number(customer.buckets[bucket as keyof typeof customer.buckets]), bucket !== "current"));
    money(row.getCell(4 + buckets.length), Number(customer.total));
    row.getCell(4 + buckets.length).font = { bold: true };
    row.getCell(5 + buckets.length).value = phones.get(customer.customerId) || null;
    for (let column = 1; column <= width; column += 1) row.getCell(column).border = border;
    at += 1;
  });
  const total = sheet.getRow(at);
  total.getCell(1).value = "Total Outstanding Amount";
  sheet.mergeCells(at, 1, at, 2);
  const letter = (column: number) => sheet.getColumn(column).letter;
  const sum = (column: number, result: number) => (at > 7 ? { formula: `SUM(${letter(column)}7:${letter(column)}${at - 1})`, result } : 0);
  total.getCell(3).value = sum(3, report.totals.invoices);
  buckets.forEach((bucket, offset) => {
    total.getCell(4 + offset).value = sum(4 + offset, Number(report.totals.buckets[bucket as keyof typeof report.totals.buckets]));
    total.getCell(4 + offset).numFmt = ACCOUNTING;
  });
  total.getCell(4 + buckets.length).value = sum(4 + buckets.length, Number(report.totals.total));
  total.getCell(4 + buckets.length).numFmt = ACCOUNTING;
  for (let column = 1; column <= width; column += 1) {
    const cell = total.getCell(column);
    cell.font = { bold: true, size: 12 };
    cell.border = border;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLUE } };
  }
  sheet.getCell(at + 2, 1).value = "Days are past each invoice's due date, as on the Customer balances page.";
  sheet.getCell(at + 2, 1).font = { italic: true, size: 9 };
  sheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };

  const buffer = await book.xlsx.writeBuffer();
  return { buffer: Buffer.from(buffer), customers: report.customers.length, fileName: `customer-balances-${report.asOf}.xlsx` };
}
