/*
 * One-time load of AF7's stock report as on 30-11-2026 (D-093). Answers
 * only to the one-off token in INVENTORY_IMPORT_TOKEN (32+ characters);
 * without it the route does not exist. `dryRun: true` does everything in
 * one transaction and rolls it back, returning the report. Remove once done.
 */

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { loadStockReport } from "@/server/inventory/stock-report.service";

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
    return NextResponse.json({ success: true, data: await loadStockReport(body.data, "", { dryRun: body.dryRun === true }) });
  } catch (error) {
    return NextResponse.json({ success: false, error: { code: "LOAD_FAILED", message: `Nothing was changed: ${error.message}` } }, { status: 500 });
  }
}
