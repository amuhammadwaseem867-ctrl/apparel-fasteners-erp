/*
 * A customer's ledger as Excel (D-105): the same rows as the printed
 * ledger (date, reference, particulars, debit, credit, running balance),
 * for the whole account or a period, with the customer's details on top
 * and a total row. Balances are as the ledger shows them: positive is due
 * from the customer, negative in the customer's favour.
 */

import ExcelJS from "exceljs";

import { getCustomerLedger } from "./customer-account.service";
import type { LedgerQuery } from "./finance.validation";

const NAVY = "FF1F2A44";
const MONEY = "#,##0.00;[Red]-#,##0.00";
const thin = { style: "thin" as const, color: { argb: "FFB8C1D1" } };
const border = { top: thin, bottom: thin, left: thin, right: thin };

export async function customerLedgerWorkbook(customerId: string, query: LedgerQuery) {
  const ledger = await getCustomerLedger(customerId, query);
  const book = new ExcelJS.Workbook();
  book.created = new Date();
  const sheet = book.addWorksheet("Customer ledger");
  sheet.columns = [{ width: 12 }, { width: 16 }, { width: 48 }, { width: 15 }, { width: 15 }, { width: 16 }];

  const title = sheet.addRow(["APPAREL FASTENER (PVT) LTD: Customer ledger"]);
  title.font = { bold: true, size: 13, color: { argb: NAVY } };
  const period = ledger.from || ledger.to ? `${ledger.from || "start"} to ${ledger.to || "today"}` : "Whole account";
  for (const [label, value] of [
    ["Customer", `${ledger.customer.name}${ledger.customer.code ? ` (${ledger.customer.code})` : ""}`],
    ["Address", ledger.customer.address ?? ""],
    ["Contact", [ledger.customer.contactPerson, ledger.customer.phone].filter(Boolean).join(" · ")],
    ["Period", period],
    ["Downloaded", new Date().toISOString().slice(0, 10)],
  ] as const) {
    const row = sheet.addRow([label, value]);
    row.getCell(1).font = { bold: true };
    sheet.mergeCells(row.number, 2, row.number, 6);
  }
  sheet.addRow([]);

  const head = sheet.addRow(["Date", "Ref. no.", "Particulars", "Debit", "Credit", "Balance"]);
  head.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = border;
  });
  const first = sheet.rowCount + 1;
  for (const row of ledger.rows) {
    const added = sheet.addRow([row.date || "", row.reference || "", row.particulars || "", Number(row.debit) || null, Number(row.credit) || null, Number(row.balance)]);
    added.eachCell({ includeEmpty: true }, (cell, index) => {
      cell.border = border;
      if (index >= 4) cell.numFmt = MONEY;
    });
  }
  const last = sheet.rowCount;
  const total = sheet.addRow(["TOTAL", "", "",
    last >= first ? { formula: `SUM(D${first}:D${last})` } : 0,
    last >= first ? { formula: `SUM(E${first}:E${last})` } : 0,
    Number(ledger.balance)]);
  total.eachCell({ includeEmpty: true }, (cell, index) => {
    cell.font = { bold: true };
    cell.border = border;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE6EAF2" } };
    if (index >= 4) cell.numFmt = MONEY;
  });
  sheet.addRow([]);
  const due = Number(ledger.balance);
  sheet.addRow([`Balance ${due < 0 ? "in the customer's favour" : "due from the customer"}: ${Math.abs(due).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`]).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: head.number }];

  const buffer = await book.xlsx.writeBuffer();
  const safe = ledger.customer.name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "customer";
  return { buffer: Buffer.from(buffer), fileName: `ledger-${safe}${ledger.from || ledger.to ? `-${ledger.from || "start"}-to-${ledger.to || "today"}` : ""}.xlsx` };
}
