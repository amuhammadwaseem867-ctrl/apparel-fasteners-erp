/*
 * One-time: applies the pending migrations (injection moulding, invoice
 * archive) to the live database like go-live would (D-091), because the
 * owner cannot run go-live from a PC right now. POST { dryRun } with the
 * one-off INVENTORY_IMPORT_TOKEN; without it the route does not exist.
 * Remove once done.
 */

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";
import pg from "pg";

import { applyPendingMigrations } from "@/server/admin/apply-migrations";
import { getDatabaseUrl } from "@/server/core/database/database-url";

export const maxDuration = 60;

function authorized(request) {
  const expected = process.env.INVENTORY_IMPORT_TOKEN?.trim() ?? "";
  const given = request.headers.get("x-import-token")?.trim() ?? "";
  if (expected.length < 32 || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export async function POST(request) {
  if (!authorized(request)) return NextResponse.json({ success: false, error: { code: "NOT_FOUND", message: "Not found." } }, { status: 404 });
  // Schema changes go over Neon's direct connection, as the Prisma CLI does.
  const url = getDatabaseUrl({ ...process.env, neon_DATABASE_URL: process.env.neon_DATABASE_URL_UNPOOLED || process.env.neon_DATABASE_URL });
  const client = new pg.Client({ connectionString: url });
  try {
    const body = await request.json().catch(() => ({}));
    await client.connect();
    return NextResponse.json({ success: true, data: await applyPendingMigrations(client, { dryRun: Boolean(body.dryRun) }) });
  } catch (error) {
    return NextResponse.json({ success: false, error: { code: "MIGRATION_FAILED", message: `Nothing was changed: ${error.message}` } }, { status: 500 });
  } finally {
    await client.end().catch(() => {});
  }
}
