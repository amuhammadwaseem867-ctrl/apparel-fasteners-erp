/*
 * One-time sync of the customer ledger with the updated
 * Customer_Ledger_Local-2026-AF-PAK.xlsx (D-106, as D-092). Answers only to the one-off token in
 * INVENTORY_IMPORT_TOKEN (32+ characters); without it the route does not
 * exist. `dryRun: true` runs everything in one transaction and rolls it
 * back, returning the report. Remove once the sync is done.
 */

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { db } from "@/server/core/database/client";
import { syncKhata } from "@/server/finance/khata-sync";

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
    const [admin] = await db.runtime().query(db.raw.sql`select id::text as id from erp_users order by "createdAt" limit 1`.returnsRow({ id: "pg/text@1" }).build());
    return NextResponse.json({ success: true, data: await syncKhata(body.data, admin.id, { dryRun: body.dryRun === true }) });
  } catch (error) {
    return NextResponse.json({ success: false, error: { code: "SYNC_FAILED", message: `Nothing was changed: ${error.message}` } }, { status: 500 });
  }
}
