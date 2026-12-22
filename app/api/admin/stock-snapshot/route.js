/*
 * One-time, read-only look at the live item list and stock before the
 * 30-11-2026 stock report is loaded (D-093). Answers only to the one-off
 * token in INVENTORY_IMPORT_TOKEN (32+ characters). Writes nothing.
 * Remove once the stock report is loaded.
 */

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";
import pg from "pg";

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
  const client = new pg.Client({ connectionString: getDatabaseUrl() });
  await client.connect();
  try {
    await client.query("begin read only");
    const products = (await client.query(`select p.sku, p.name, p.description, p.category, p."productType", p.variant, p.unit, p."unitPrice"::float8 as "unitPrice",
        p.size, p.material, p."itemType", p.finish, p.color, p."logoType", p."unitWeightGrams"::float8 as "unitWeightGrams", p.status,
        coalesce((select sum(b."onHand") from erp_stock_balances b where b."productId" = p.id), 0)::float8 as "onHand",
        (select count(*) from erp_stock_movements m where m."productId" = p.id)::int as movements,
        (select count(*) from erp_sales_order_lines l where l."productId" = p.id)::int as "orderLines",
        (select count(*) from erp_bom_lines l where l."componentId" = p.id)::int as "bomLines"
      from erp_products p order by p.category, p.sku`)).rows;
    const documents = (await client.query(`select d."documentType", d.status, d.reference, to_char(d."postedAt", 'YYYY-MM-DD') as day, count(*)::int as n,
        (select count(*) from erp_stock_movements m where m."documentId" = any(array_agg(d.id)))::int as lines
      from erp_stock_documents d group by 1, 2, 3, 4 order by 4`)).rows;
    const locations = (await client.query(`select code, name, status from erp_storage_locations order by code`)).rows;
    await client.query("rollback");
    return NextResponse.json({ success: true, data: { products, documents, locations } });
  } catch (error) {
    await client.query("rollback").catch(() => {});
    return NextResponse.json({ success: false, error: { code: "SNAPSHOT_FAILED", message: error.message } }, { status: 500 });
  } finally {
    await client.end();
  }
}
