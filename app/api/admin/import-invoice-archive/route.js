/*
 * One-time: replaces archived AF-26-1165 (an order sheet) with its sales tax
 * invoice (D-103), through the archive import (D-090). Answers only to the one-off token in
 * INVENTORY_IMPORT_TOKEN (32+ characters); without it the route does not
 * exist. Remove once the import is done.
 */

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { db } from "@/server/core/database/client";
import { archiveImportSchema, importArchivedInvoices } from "@/server/finance/invoice-archive.service";

export const maxDuration = 60;

function authorized(request) {
  const expected = process.env.INVENTORY_IMPORT_TOKEN?.trim() ?? "";
  const given = request.headers.get("x-import-token")?.trim() ?? "";
  if (expected.length < 32 || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export async function POST(request) {
  if (!authorized(request)) return NextResponse.json({ success: false, error: { code: "NOT_FOUND", message: "Not found." } }, { status: 404 });
  try {
    const body = await request.json();
    const parsed = archiveImportSchema.parse(body.data);
    if (body.dryRun) {
      // Proves the tables exist (the migration ran) without writing anything.
      await db.runtime().query(db.raw.sql`select count(*)::text as count from erp_invoice_archive`.returnsRow({ count: "pg/text@1" }).build());
      return NextResponse.json({ success: true, data: { dryRun: true, invoices: parsed.invoices.length } });
    }
    const [admin] = await db.runtime().query(db.raw.sql`select id::text as id from erp_users order by "createdAt" limit 1`.returnsRow({ id: "pg/text@1" }).build());
    return NextResponse.json({ success: true, data: await importArchivedInvoices(parsed, admin.id) });
  } catch (error) {
    return NextResponse.json({ success: false, error: { code: "IMPORT_FAILED", message: `Nothing was changed: ${error.message}` } }, { status: 500 });
  }
}
