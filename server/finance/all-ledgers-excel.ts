/*
 * The whole customer ledger as one Excel (D-109), in the owner's layout
 * (Customer_Ledger_Local-2026-AF-PAK.xlsx): a "Customer Summary" sheet
 * (S.No, customer, outstanding in PKR linked to each sheet's closing
 * balance, contact no., total outstanding), then one sheet per customer
 * that has an entry, for the whole account or a period (from / to: the
 * balance brought forward is the opening balance). Name order.
 */

import ExcelJS from "exceljs";

import { db } from "../core/database/client";
import { ledgerItems } from "./customer-ledger";
import { runningLedger } from "./finance-rules";
import { ACCOUNTING, COMPANY, writeLedgerSheet } from "./customer-ledger-excel";
import type { LedgerQuery } from "./finance.validation";

const thin = { style: "thin" as const };
const border = { top: thin, bottom: thin, left: thin, right: thin };

/* An Excel sheet name: at most 31 characters, none of : \ / ? * [ ], and not used yet. */
function sheetName(name: string, used: Set<string>) {
  const base = name.replace(/[:\\/?*[\]']/g, " ").replace(/\s+/g, " ").trim().slice(0, 28) || "Customer";
  let candidate = base;
  for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${base.slice(0, 26)} ${n}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

/* balancesOnly (D-109): the Customer Summary alone, each customer's balance without their sheets. */
export async function allCustomerLedgersWorkbook(query: LedgerQuery, { balancesOnly = false } = {}) {
  const from = query.from || "";
  const to = query.to || "";
  const customers = await db.runtime().query(db.raw.sql`
    select id::text as id, coalesce(code, '') as code, name, coalesce(address, '') as address, coalesce(phone, '') as phone,
      coalesce("contactPerson", '') as "contactPerson", coalesce(ntn, '') as ntn
    from erp_customers order by lower(name), code
  `.returnsRow({ id: "pg/text@1", code: "pg/text@1", name: "pg/text@1", address: "pg/text@1", phone: "pg/text@1", contactPerson: "pg/text@1", ntn: "pg/text@1" }).build());
  const items = await ledgerItems(db.runtime(), customers.map((customer) => customer.id));

  const book = new ExcelJS.Workbook();
  book.created = new Date();
  // The owner's "Customer Summary" sheet (D-109): company, title, then one row per customer.
  const summary = book.addWorksheet("Customer Summary");
  summary.columns = [{ width: 9.1 }, { width: 39.7 }, { width: 15 }, { width: 26.7 }, { width: 17.3 }, { width: 38.4 }];
  const bold = { bold: true, size: 12 };
  COMPANY.forEach((line, index) => {
    summary.getCell(`A${index + 1}`).value = line.trim();
    summary.getCell(`A${index + 1}`).font = bold;
    summary.getCell(`A${index + 1}`).alignment = { horizontal: "center" };
    summary.mergeCells(`A${index + 1}:E${index + 1}`);
  });
  summary.getCell("A5").value = `Customer Outstanding Summary${from || to ? ` (${from || "start"} to ${to || "today"})` : ""}`;
  summary.getCell("A5").font = bold;
  summary.getCell("A5").alignment = { horizontal: "center" };
  summary.getCell("A5").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF00B0F0" } };
  summary.mergeCells("A5:E5");
  const head = summary.getRow(6);
  ["S.No", "Customer Name", "Credit Days", "Outstanding Amount in PKR", "Overdue Days", "Contact No"].forEach((label, index) => {
    const cell = head.getCell(index + 1);
    cell.value = label;
    cell.font = { bold: true, size: index === 5 ? 13 : 12 };
    cell.border = border;
    cell.alignment = { wrapText: true, vertical: "middle" };
  });
  summary.views = [{ state: "frozen", ySplit: 6 }];

  const used = new Set<string>(["customer summary"]);
  let at = 7;
  let count = 0;
  let outstanding = 0;
  for (const customer of customers) {
    const list = items.get(customer.id) ?? [];
    if (!list.length) continue;
    const ledger = runningLedger(list, from, to);
    if (!ledger.rows.length) continue;
    count += 1;
    // The 1900 stand-in date of an undated old balance is shown blank, as on the printed ledger.
    const rows = ledger.rows.map((row) => ({ ...row, date: row.date === "1900-01-01" ? "" : row.date }));
    outstanding += Number(ledger.balance);
    const row = summary.getRow(at);
    row.getCell(1).value = count;
    if (balancesOnly) {
      row.getCell(2).value = customer.name;
      row.getCell(4).value = Number(ledger.balance);
    } else {
      const name = sheetName(customer.name, used);
      const closing = writeLedgerSheet(book.addWorksheet(name), { customer, from, to, rows, balance: ledger.balance });
      row.getCell(2).value = { text: customer.name, hyperlink: `#'${name}'!A1` };
      row.getCell(4).value = { formula: `'${name}'!${closing}`, result: Number(ledger.balance) };
    }
    row.getCell(6).value = customer.phone || null;
    for (let index = 1; index <= 6; index += 1) {
      const cell = row.getCell(index);
      cell.font = { bold: index <= 5, size: 11, ...(index === 2 && !balancesOnly ? { color: { argb: "FF1F4E9A" }, underline: true } : {}) };
      cell.border = border;
      if (index === 4) cell.numFmt = ACCOUNTING;
    }
    at += 1;
  }
  const total = summary.getRow(at);
  total.getCell(1).value = "Total Outstanding Amount";
  total.getCell(4).value = at > 7 ? { formula: `SUM(D7:D${at - 1})`, result: outstanding } : 0;
  summary.mergeCells(`A${at}:C${at}`);
  for (let index = 1; index <= 5; index += 1) {
    const cell = total.getCell(index);
    cell.font = { bold: true, size: 12 };
    cell.border = border;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF00B0F0" } };
    if (index === 4) cell.numFmt = ACCOUNTING;
  }
  summary.getCell(`A${at + 2}`).value = `Outstanding: positive is due from the customer, negative is in the customer's favour.${balancesOnly ? "" : " Click a name for that customer's sheet."}`;
  summary.getCell(`A${at + 2}`).font = { italic: true, size: 9 };

  const buffer = await book.xlsx.writeBuffer();
  return { buffer: Buffer.from(buffer), customers: count, fileName: `${balancesOnly ? "customer-balances" : "customer-ledger-all"}${from || to ? `-${from || "start"}-to-${to || "today"}` : ""}.xlsx` };
}
