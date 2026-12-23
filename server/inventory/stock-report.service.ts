/*
 * AF7's stock report (D-093): the workbook "Stock Report as on <date>"
 * (sliders, stops, bottoms, pin boxes, chain rolls and the two tape
 * libraries) as the ERP's stock, in the workbook's own pattern.
 *
 * loadStockReport, in ONE transaction: every report row becomes an item
 * with the report's SKU code, section, logo, colour, material, pieces per
 * kg (as the piece weight), roll length, book page and shade, and rate;
 * the stock of every item in the categories the report covers is set to
 * the report's closing balance at its placement (General when blank):
 * increases are one Stock In document, decreases one Stock Adjustment, so
 * the movement history explains every balance. Items of those categories
 * that are not in the report are left with no stock and archived. Teeth,
 * thread, tag string, tipping, injection material and finished goods are
 * not touched. dryRun reports and rolls back. Running it again with the
 * same file changes nothing.
 *
 * getStockReport is the report as the ERP has it now: section by section,
 * the report's columns from the live stock.
 */

import { z } from "zod";

import { compareStockReportSku, STOCK_REPORT_CATEGORIES, STOCK_REPORT_SECTIONS } from "../../config/stock-report.js";
import { recordAuditEvent } from "../auth/audit.service";
import { db } from "../core/database/client";
import { AppError } from "../core/errors/app-error";
import { fifoByProduct } from "./fifo";
import { allocateDocumentNumber } from "./inventory.service";
import { locationCodeFor } from "./stock-rules";

type Runner = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function rows<R>(runner: Runner | ReturnType<typeof db.runtime>, plan: unknown) {
  return (await (runner as unknown as { query: (plan: never) => Promise<unknown> }).query(plan as never)) as unknown as R[];
}
const T = "pg/text@1" as const;
const text = z.string().trim().max(200).default("");
const SECTION_TITLES = STOCK_REPORT_SECTIONS.map((section) => section.title);

export const stockReportSchema = z.object({
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.array(z.object({
    sku: z.string().trim().min(1).max(40),
    section: z.string().refine((value) => SECTION_TITLES.includes(value), "is not a stock report section"),
    kind: z.enum(["pieces", "chain", "tape"]),
    name: z.string().trim().min(1).max(160),
    logo: text, colour: text, material: text, placement: text, page: text, shade: text,
    size: z.string().trim().max(10).nullable().default(null),
    piecesPerKg: z.number().positive().nullable().default(null),
    rollMeters: z.number().positive().nullable().default(null),
    unitPrice: z.number().positive().nullable().default(null),
    quantity: z.number().finite().min(0),
  })).min(1).max(3000),
}).superRefine((data, context) => {
  const seen = new Set<string>();
  data.items.forEach((item, index) => {
    if (seen.has(item.sku.toLowerCase())) context.addIssue({ code: "custom", path: ["items", index, "sku"], message: `SKU ${item.sku} is in the report twice` });
    seen.add(item.sku.toLowerCase());
    if (item.kind === "pieces" && !Number.isInteger(item.quantity)) context.addIssue({ code: "custom", path: ["items", index, "quantity"], message: `${item.sku}: pieces must be whole` });
  });
});

type ReportItem = z.infer<typeof stockReportSchema>["items"][number];

/* The report row as an item master record. */
export function itemFromReport(item: ReportItem) {
  const category = item.kind === "tape" ? "Tape" : item.kind === "chain" ? "Chain Roll"
    : /top\s*stop/i.test(item.name) ? "Top Stops" : /bottom/i.test(item.name) ? "Bottom"
      : /\b(box|pin)\b/i.test(item.name) ? "Pin Box" : "Sliders";
  return {
    sku: item.sku,
    name: item.name,
    description: item.section,
    category,
    unit: item.kind === "tape" ? "Kgs" : item.kind === "chain" ? "Mtr" : "Pcs",
    unitPrice: item.unitPrice ?? 0,
    size: item.size || null,
    material: item.material || null,
    // Chain rolls: the report's Roll / CM column (Long Chain, 13 CM); tapes: the book page.
    itemType: item.kind === "chain" ? (item.logo.replace(/^Long Cain$/i, "Long Chain") || null) : item.kind === "tape" ? (item.page || null) : null,
    logoType: item.kind === "chain" ? null : item.logo || null,
    finish: item.kind === "tape" ? null : item.colour || null,
    color: item.kind === "tape" ? item.colour || null : null,
    variant: item.kind === "tape" ? item.shade || null : item.kind === "chain" && item.rollMeters ? `${item.rollMeters} m roll` : null,
    unitWeightGrams: item.piecesPerKg ? Number((1000 / item.piecesPerKg).toFixed(6)) : null,
    location: item.placement || "General",
    quantity: item.kind === "pieces" ? Math.round(item.quantity) : Number(item.quantity.toFixed(3)),
  };
}

class DryRunRollback extends Error {
  report: unknown;
  constructor(report: unknown) { super("dry run"); this.report = report; }
}

export async function loadStockReport(input: unknown, actorId: string, options: { dryRun?: boolean } = {}) {
  const data = stockReportSchema.parse(input);
  const items = data.items.map(itemFromReport);
  try {
    return await db.transaction(async (tx) => {
      const [setup] = await rows<{ user: string; warehouse: string }>(tx, db.raw.sql`
        select coalesce((select id::text from erp_users order by "createdAt" limit 1), '') as "user",
          coalesce((select id::text from erp_warehouses where status = 'ACTIVE' order by (code = 'MAIN') desc, "createdAt" limit 1), '') as warehouse
      `.returnsRow({ user: T, warehouse: T }).build());
      if (!setup.warehouse) throw new AppError("There is no active warehouse to hold the stock.", { code: "WAREHOUSE_MISSING", status: 409 });
      const actor = actorId || setup.user;

      // The items the report replaces must have nothing reserved or on hold.
      const blocked = await rows<{ sku: string }>(tx, db.raw.sql`
        select p.sku from erp_products p join erp_stock_balances b on b."productId" = p.id
        where (p.category = any(string_to_array(${STOCK_REPORT_CATEGORIES.join("|")}, '|')) or p.sku = any(string_to_array(${items.map((item) => item.sku).join("|")}, '|')))
          and (b.reserved <> 0 or b."qualityHold" <> 0)
      `.returnsRow({ sku: T }).build());
      if (blocked.length) throw new AppError(`Stock is reserved or on quality hold for ${blocked.map((row) => row.sku).join(", ")}; release it first.`, { code: "STOCK_RESERVED", status: 409 });

      const [before] = await rows<{ items: string; stocked: string }>(tx, db.raw.sql`
        select count(*)::text as items, count(*) filter (where exists (select 1 from erp_stock_balances b where b."productId" = p.id and b."onHand" <> 0))::text as stocked
        from erp_products p where p.status <> 'ARCHIVED' and p.category = any(string_to_array(${STOCK_REPORT_CATEGORIES.join("|")}, '|'))
      `.returnsRow({ items: T, stocked: T }).build());

      // Locations for the report's placements.
      for (const name of [...new Set(items.map((item) => item.location))]) {
        const code = locationCodeFor(name);
        await rows(tx, db.raw.sql`
          insert into erp_storage_locations (id, "warehouseId", code, name, status, "createdAt", "updatedAt")
          select gen_random_uuid(), ${setup.warehouse}::uuid, ${code}, ${name}, 'ACTIVE', now(), now()
          where not exists (select 1 from erp_storage_locations l where l."warehouseId" = ${setup.warehouse}::uuid and (l.code = ${code} or lower(trim(l.name)) = lower(${name})))
          returning id::text as id
        `.returnsRow({ id: T }).build());
        await rows(tx, db.raw.sql`
          update erp_storage_locations set status = 'ACTIVE', "updatedAt" = now()
          where "warehouseId" = ${setup.warehouse}::uuid and (code = ${code} or lower(trim(name)) = lower(${name})) and status <> 'ACTIVE'
          returning id::text as id
        `.returnsRow({ id: T }).build());
      }

      // Items: added, or brought to the report's record.
      const payload = JSON.stringify(items.map(({ quantity: _q, location: _l, ...item }) => item));
      const upserted = await rows<{ sku: string; added: string }>(tx, db.raw.sql`
        insert into erp_products (id, sku, name, description, category, "productType", variant, unit, "unitPrice", size, material, "itemType", finish, color, "logoType", "unitWeightGrams", status, "minimumStock", "createdAt", "updatedAt")
        select gen_random_uuid(), r.sku, r.name, r.description, r.category, 'Raw Material', r.variant, r.unit, r."unitPrice", r.size, r.material, r."itemType", r.finish, r.color, r."logoType", r."unitWeightGrams", 'ACTIVE', 0, now(), now()
        from json_to_recordset(${payload}::json) as r(sku text, name text, description text, category text, variant text, unit text, "unitPrice" numeric, size text, material text, "itemType" text, finish text, color text, "logoType" text, "unitWeightGrams" numeric)
        on conflict (sku) do update set name = excluded.name, description = excluded.description, category = excluded.category, variant = excluded.variant,
          unit = excluded.unit, "unitPrice" = excluded."unitPrice", size = excluded.size, material = excluded.material, "itemType" = excluded."itemType",
          finish = excluded.finish, color = excluded.color, "logoType" = excluded."logoType", "unitWeightGrams" = excluded."unitWeightGrams", status = 'ACTIVE', "updatedAt" = now()
        returning sku, (xmax = 0)::text as added
      `.returnsRow({ sku: T, added: T }).build());

      // Target stock per item and location; every other balance of these items goes to zero.
      const targets = JSON.stringify(items.filter((item) => item.quantity > 0).map((item) => ({ sku: item.sku, code: locationCodeFor(item.location), name: item.location, quantity: item.quantity })));
      const changes = await rows<{ product: string; location: string; current: string; target: string; sku: string }>(tx, db.raw.sql`
        with target as (
          select p.id as product, l.id as location, t.quantity
          from json_to_recordset(${targets}::json) as t(sku text, code text, name text, quantity numeric)
          join erp_products p on p.sku = t.sku
          join lateral (select id from erp_storage_locations l where l."warehouseId" = ${setup.warehouse}::uuid and (l.code = t.code or lower(trim(l.name)) = lower(t.name)) order by (l.code = t.code) desc limit 1) l on true
        ),
        scope as (
          select p.id from erp_products p
          where p.sku = any(string_to_array(${items.map((item) => item.sku).join("|")}, '|'))
             or (p.category = any(string_to_array(${STOCK_REPORT_CATEGORIES.join("|")}, '|')) and p.status <> 'ARCHIVED')
        ),
        current as (
          select b."productId" as product, b."locationId" as location, b."onHand" as quantity
          from erp_stock_balances b join scope s on s.id = b."productId"
        )
        select coalesce(t.product, c.product)::text as product, coalesce(t.location, c.location)::text as location,
          coalesce(c.quantity, 0)::text as current, coalesce(t.quantity, 0)::text as target,
          (select sku from erp_products where id = coalesce(t.product, c.product)) as sku
        from target t full join current c on c.product = t.product and c.location = t.location
        where coalesce(t.quantity, 0) <> coalesce(c.quantity, 0)
        order by 5, 2
      `.returnsRow({ product: T, location: T, current: T, target: T, sku: T }).build());

      const increases = changes.filter((row) => Number(row.target) > Number(row.current));
      const decreases = changes.filter((row) => Number(row.target) < Number(row.current));
      const documents: string[] = [];
      for (const [list, type, prefix, reason] of [
        [increases, "STOCK_IN", "SIN", `Stock report as on ${data.asOf}`],
        [decreases, "ADJUSTMENT", "ADJ", `Stock report as on ${data.asOf}: stock not in the report, or less in it`],
      ] as const) {
        if (!list.length) continue;
        const number = await allocateDocumentNumber(tx as never, prefix);
        documents.push(number);
        const lines = JSON.stringify(list.map((row, index) => ({ lineNo: index + 1, product: row.product, location: row.location, delta: (Number(row.target) - Number(row.current)).toFixed(3), target: row.target })));
        await rows(tx, db.raw.sql`
          with doc as (
            insert into erp_stock_documents (id, "documentNumber", "documentType", status, reference, reason, notes, "idempotencyKey", "createdBy", "postedAt")
            values (gen_random_uuid(), ${number}, ${type}, 'POSTED', 'Stock report', ${reason}, ${`${list.length} lines, loaded ${new Date().toISOString().slice(0, 10)}`}, ${`stock-report:${data.asOf}:${number}`}, ${actor}::uuid, now())
            returning id
          ),
          lines as (select * from json_to_recordset(${lines}::json) as r("lineNo" int, product uuid, location uuid, delta numeric, target numeric)),
          moved as (
            insert into erp_stock_movements (id, "documentId", "lineNo", "movementType", "productId", "locationId", bucket, "quantityDelta", "balanceAfter", "unitCost", "createdBy", "createdAt")
            select gen_random_uuid(), doc.id, l."lineNo", ${type}, l.product, l.location, 'ON_HAND', l.delta, l.target,
              -- FIFO (D-098): stock coming in costs the report's rate.
              case when l.delta > 0 then (select nullif("unitPrice", 0) from erp_products where id = l.product) end,
              ${actor}::uuid, now() from doc, lines l
            returning "productId"
          ),
          balanced as (
            insert into erp_stock_balances (id, "productId", "locationId", "onHand", reserved, "qualityHold", "updatedAt")
            select gen_random_uuid(), l.product, l.location, l.target, 0, 0, now() from lines l
            on conflict ("productId", "locationId") do update set "onHand" = excluded."onHand", "updatedAt" = now()
            returning id
          )
          select (select count(*) from moved)::text as moved, (select count(*) from balanced)::text as balanced
        `.returnsRow({ moved: T, balanced: T }).build());
      }

      // Items of the covered categories that the report does not have: archived, with no stock.
      const archived = await rows<{ sku: string; name: string }>(tx, db.raw.sql`
        update erp_products set status = 'ARCHIVED', "updatedAt" = now()
        where status <> 'ARCHIVED' and category = any(string_to_array(${STOCK_REPORT_CATEGORIES.join("|")}, '|'))
          and not (sku = any(string_to_array(${items.map((item) => item.sku).join("|")}, '|')))
        returning sku, name
      `.returnsRow({ sku: T, name: T }).build());

      // Check: every report item holds exactly its closing balance.
      const live = await rows<{ sku: string; stock: string }>(tx, db.raw.sql`
        select p.sku, coalesce(sum(b."onHand"), 0)::text as stock from erp_products p left join erp_stock_balances b on b."productId" = p.id
        where p.sku = any(string_to_array(${items.map((item) => item.sku).join("|")}, '|')) group by p.sku
      `.returnsRow({ sku: T, stock: T }).build());
      const stock = new Map(live.map((row) => [row.sku, Number(row.stock)]));
      const wrong = items.filter((item) => Math.abs((stock.get(item.sku) ?? -1) - item.quantity) > 0.0005).map((item) => item.sku);
      if (wrong.length) throw new AppError(`Stock does not match the report for ${wrong.join(", ")}.`, { code: "STOCK_MISMATCH", status: 500 });
      const leftover = await rows<{ n: string }>(tx, db.raw.sql`
        select count(*)::text as n from erp_stock_balances b join erp_products p on p.id = b."productId"
        where p.status = 'ARCHIVED' and p.category = any(string_to_array(${STOCK_REPORT_CATEGORIES.join("|")}, '|')) and b."onHand" <> 0
      `.returnsRow({ n: T }).build());
      if (leftover[0].n !== "0") throw new AppError("Archived items still hold stock.", { code: "STOCK_MISMATCH", status: 500 });

      const total = (unit: string) => Number(items.filter((item) => item.unit === unit).reduce((sum, item) => sum + item.quantity, 0).toFixed(3));
      const summary = {
        asOf: data.asOf,
        items: items.length,
        withStock: items.filter((item) => item.quantity > 0).length,
        added: upserted.filter((row) => row.added === "true").length,
        updated: upserted.filter((row) => row.added !== "true").length,
        stock: { pieces: total("Pcs"), metres: total("Mtr"), kg: total("Kgs") },
        before: { items: Number(before.items), withStock: Number(before.stocked) },
        increases: increases.length,
        decreases: decreases.length,
        documents,
        archived: archived.map((row) => `${row.sku} ${row.name}`),
      };
      if (options.dryRun) throw new DryRunRollback(summary);
      await recordAuditEvent({ actorId: actor, action: "STOCK_REPORT_LOADED", entityType: "StockDocument", entityId: null, metadata: { asOf: data.asOf, items: summary.items, documents, archived: archived.length } }, tx as never);
      return { dryRun: false, ...summary };
    });
  } catch (error) {
    if (error instanceof DryRunRollback) return { dryRun: true, ...(error.report as object) };
    throw error;
  }
}

export interface StockReportRow {
  sku: string; name: string; logo: string | null; colour: string | null; material: string | null; shade: string | null;
  page: string | null; rollType: string | null; rollMeters: number | null; piecesPerKg: number | null; unit: string;
  quantity: number; kg: number | null; rolls: number | null; unitPrice: number; amount: number; placement: string;
}

const pageNumber = (page: string | null) => Number(/(\d+)/.exec(page ?? "")?.[1] ?? 9999);

/* The stock report as the ERP holds it now, section by section. */
export async function getStockReport() {
  const found = await rows<Record<string, string | null>>(db.runtime(), db.raw.sql`
    select p.id::text as id, p.sku, p.name, p.description as section, p.unit, p."unitPrice"::text as price, p.material, p."logoType" as logo, p.finish, p.color,
      p.variant, p."itemType" as "itemType", p."unitWeightGrams"::text as grams,
      coalesce(sum(b."onHand"), 0)::text as quantity,
      coalesce(string_agg(distinct l.name, ', ') filter (where b."onHand" <> 0), '') as placement
    from erp_products p
    left join erp_stock_balances b on b."productId" = p.id
    left join erp_storage_locations l on l.id = b."locationId"
    where p.status <> 'ARCHIVED' and p.description = any(string_to_array(${SECTION_TITLES.join("|")}, '|'))
    group by p.id
  `.returnsRow({
    id: T, sku: T, name: T, section: T, unit: T, price: T, material: T, logo: T, finish: T, color: T, variant: T, itemType: T, grams: T, quantity: T, placement: T,
  }).build());

  // Unit price and amount are first in, first out (D-098): the oldest stock's cost and the value of what is left.
  const fifo = await fifoByProduct(found.map((row) => row.id ?? ""));
  const sections = STOCK_REPORT_SECTIONS.map((section) => {
    const list = found.filter((row) => row.section === section.title)
      // Tapes in book page order, as the library is kept; everything else by SKU code.
      .sort((a, b) => (section.kind === "tape" ? pageNumber(a.itemType) - pageNumber(b.itemType) : 0) || compareStockReportSku(a.sku ?? "", b.sku ?? ""))
      .map((row): StockReportRow => {
        const quantity = Number(row.quantity);
        const grams = row.grams ? Number(row.grams) : null;
        const rollMeters = section.kind === "chain" ? Number(/^([\d.]+)/.exec(row.variant ?? "")?.[1] ?? 0) || null : null;
        const stock = fifo.get(row.id ?? "");
        const unitPrice = stock && stock.onHand > 0 ? stock.fifoRate : Number(row.price ?? 0);
        const kg = section.kind === "pieces" ? (grams ? Number((quantity * grams / 1000).toFixed(3)) : null) : section.kind === "tape" ? quantity : null;
        return {
          sku: row.sku ?? "", name: row.name ?? "", logo: row.logo, material: row.material, unit: row.unit ?? "",
          colour: section.kind === "tape" ? row.color : row.finish, shade: section.kind === "tape" ? row.variant : null,
          page: section.kind === "tape" ? row.itemType : null, rollType: section.kind === "chain" ? row.itemType : null, rollMeters,
          piecesPerKg: grams ? Number((1000 / grams).toFixed(2)) : null,
          quantity, kg, rolls: rollMeters ? Number((quantity / rollMeters).toFixed(3)) : null,
          unitPrice, amount: stock && stock.onHand > 0 ? stock.value : Number((quantity * unitPrice).toFixed(2)), placement: row.placement || "",
        };
      });
    const sum = (key: "quantity" | "kg" | "amount" | "rolls") => Number(list.reduce((total, row) => total + (row[key] ?? 0), 0).toFixed(3));
    return { ...section, rows: list, totals: { quantity: sum("quantity"), kg: sum("kg"), rolls: sum("rolls"), amount: sum("amount") } };
  });
  return { sections, items: found.length, amount: Number(sections.reduce((sum, section) => sum + section.totals.amount, 0).toFixed(2)) };
}
