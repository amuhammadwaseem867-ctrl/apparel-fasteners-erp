/*
 * One-time (D-107): the owner's injection moulding invoices (INJ-25-035, INJ-26-036)
 * 2026 into the invoice archive (D-090) and, costed at the injection moulding
 * rates, into Costing history (D-060). A number already archived is replaced
 * (archive import); a costing already saved for a number is not saved again.
 * Answers only to the one-off token in INVENTORY_IMPORT_TOKEN (32+
 * characters); without it the route does not exist. `dryRun: true` writes
 * nothing. Remove once done.
 */

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { db } from "@/server/core/database/client";
import { importInvoiceCostings } from "@/server/costing/costing.service";
import { archiveImportSchema, importArchivedInvoices } from "@/server/finance/invoice-archive.service";

export const maxDuration = 60;

function authorized(request) {
  const expected = process.env.INVENTORY_IMPORT_TOKEN?.trim() ?? "";
  const given = request.headers.get("x-import-token")?.trim() ?? "";
  if (expected.length < 32 || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

const listOf = (numbers) => `{${numbers.map((number) => `"${number.replace(/["\\]/g, "")}"`).join(",")}}`;

export async function POST(request) {
  if (!authorized(request)) return NextResponse.json({ success: false, error: { code: "NOT_FOUND", message: "Not found." } }, { status: 404 });
  try {
    const body = await request.json();
    const archive = archiveImportSchema.parse(body.archive);
    const numbers = archive.invoices.map((invoice) => invoice.number);
    const archived = await db.runtime().query(db.raw.sql`
      select number from erp_invoice_archive where number = any(${listOf(numbers)}::text[])
    `.returnsRow({ number: "pg/text@1" }).build());
    const costed = await db.runtime().query(db.raw.sql`
      select reference from erp_costing_records where source = 'INVOICE' and reference = any(${listOf(numbers)}::text[])
    `.returnsRow({ reference: "pg/text@1" }).build());
    const erp = await db.runtime().query(db.raw.sql`
      select "invoiceNumber" as number from erp_invoices where "invoiceNumber" = any(${listOf(numbers)}::text[])
    `.returnsRow({ number: "pg/text@1" }).build());
    const already = new Set(costed.map((row) => row.reference));
    const toCost = (body.costings?.invoices ?? []).filter((invoice) => !already.has(invoice.number));
    const report = { archive: numbers.length, alreadyArchived: archived.map((row) => row.number), alreadyCosted: [...already], erpInvoicesWithTheseNumbers: erp.map((row) => row.number), costingsToSave: toCost.length };
    if (body.dryRun) return NextResponse.json({ success: true, data: { dryRun: true, ...report } });
    if (report.erpInvoicesWithTheseNumbers.length) throw new Error(`ERP invoices have these numbers: ${report.erpInvoicesWithTheseNumbers.join(", ")}`);
    const [admin] = await db.runtime().query(db.raw.sql`select id::text as id from erp_users order by "createdAt" limit 1`.returnsRow({ id: "pg/text@1" }).build());
    const saved = await importArchivedInvoices(archive, admin.id);
    const costings = toCost.length ? await importInvoiceCostings({ invoices: toCost }, admin.id) : { saved: [] };
    return NextResponse.json({ success: true, data: { dryRun: false, ...report, archived: saved, costings } });
  } catch (error) {
    return NextResponse.json({ success: false, error: { code: "IMPORT_FAILED", message: `Not done: ${error.message}` } }, { status: 500 });
  }
}
