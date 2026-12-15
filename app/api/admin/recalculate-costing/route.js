/*
 * One-time (D-065): recalculate saved invoice costings so aluminium chain
 * rolls use tape + teeth. Rates are not changed (new rates take their
 * defaults). Answers only to the one-off INVENTORY_IMPORT_TOKEN; remove once done.
 */

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { db } from "@/server/core/database/client";
import { recalculateInvoiceCostings } from "@/server/costing/costing.service";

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
    const step = await recalculateInvoiceCostings({ offset: body.offset, limit: body.limit ?? 15 }, admin.id);
    return NextResponse.json({ success: true, data: step });
  } catch (error) {
    return NextResponse.json({ success: false, error: { code: "RECALCULATE_FAILED", message: error.message } }, { status: 500 });
  }
}
