/*
 * Order history by month (D-064): for each month of a year, the orders
 * taken (count, customers, pieces, value), invoices approved, deliveries,
 * payments received, and the costing history's value, material cost and
 * profit. Cancelled orders and draft or void invoices are left out.
 */

import { z } from "zod";

import { db } from "../core/database/client";

export const monthlySummaryQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).default(new Date().getFullYear()),
});

type Row = Record<string, string>;

const money = (value: string | null | undefined) => (Math.round(Number(value ?? 0) * 100) / 100).toFixed(2);

export async function getMonthlySummary(query: unknown) {
  const { year } = monthlySummaryQuerySchema.parse(query ?? {});
  const from = `${year}-01-01`;
  const to = `${year + 1}-01-01`;
  const rows = (await db.runtime().query(db.raw.sql`
    with months as (
      select to_char(d, 'YYYY-MM') as month from generate_series(${from}::date, (${to}::date - interval '1 day'), interval '1 month') d
    ),
    orders as (
      select left(o."orderDate", 7) as month, count(*) as orders, count(distinct o."customerId") as customers,
        sum(o.subtotal - o."discountTotal") as value, sum(o."totalAmount") as value_with_tax
      from erp_sales_orders o
      where o.status <> 'CANCELLED' and o."orderDate" >= ${from} and o."orderDate" < ${to}
      group by 1
    ),
    pieces as (
      select left(o."orderDate", 7) as month, sum(l.quantity) as pieces
      from erp_sales_orders o join erp_sales_order_lines l on l."salesOrderId" = o.id
      where o.status <> 'CANCELLED' and o."orderDate" >= ${from} and o."orderDate" < ${to}
      group by 1
    ),
    invoices as (
      select left(i."invoiceDate", 7) as month, count(*) as invoices, sum(i."totalAmount") as invoiced
      from erp_invoices i
      where i.status = 'ISSUED' and i."invoiceDate" >= ${from} and i."invoiceDate" < ${to}
      group by 1
    ),
    deliveries as (
      select to_char(s."deliveredAt" at time zone 'Asia/Karachi', 'YYYY-MM') as month, count(distinct s.id) as deliveries,
        coalesce(sum(sl.quantity), 0) as delivered_pieces
      from erp_shipments s left join erp_shipment_lines sl on sl."shipmentId" = s.id
      where s.status = 'DELIVERED' and s."deliveredAt" >= ${from}::timestamptz and s."deliveredAt" < ${to}::timestamptz
      group by 1
    ),
    receipts as (
      select left(r."receiptDate", 7) as month, sum(r.amount) as received
      from erp_customer_receipts r
      where r.status = 'POSTED' and r."receiptDate" >= ${from} and r."receiptDate" < ${to}
      group by 1
    ),
    costing as (
      select left(c."documentDate", 7) as month, count(*) as costings,
        sum(c.revenue) filter (where c.revenue > 0) as costed_value,
        sum(c."materialCost") filter (where c.revenue > 0) as material_cost,
        sum(c.profit) filter (where c.revenue > 0) as profit
      from erp_costing_records c
      where c."documentDate" >= ${from} and c."documentDate" < ${to}
      group by 1
    )
    select m.month,
      coalesce(o.orders, 0)::text as orders, coalesce(o.customers, 0)::text as customers, coalesce(p.pieces, 0)::text as pieces,
      coalesce(o.value, 0)::text as value, coalesce(o.value_with_tax, 0)::text as "valueWithTax",
      coalesce(i.invoices, 0)::text as invoices, coalesce(i.invoiced, 0)::text as invoiced,
      coalesce(d.deliveries, 0)::text as deliveries, coalesce(d.delivered_pieces, 0)::text as "deliveredPieces",
      coalesce(r.received, 0)::text as received,
      coalesce(c.costings, 0)::text as costings, coalesce(c.costed_value, 0)::text as "costedValue",
      coalesce(c.material_cost, 0)::text as "materialCost", coalesce(c.profit, 0)::text as profit
    from months m
    left join orders o on o.month = m.month left join pieces p on p.month = m.month
    left join invoices i on i.month = m.month left join deliveries d on d.month = m.month
    left join receipts r on r.month = m.month left join costing c on c.month = m.month
    order by m.month
  `.returnsRow({
    month: "pg/text@1", orders: "pg/text@1", customers: "pg/text@1", pieces: "pg/text@1", value: "pg/text@1", valueWithTax: "pg/text@1",
    invoices: "pg/text@1", invoiced: "pg/text@1", deliveries: "pg/text@1", deliveredPieces: "pg/text@1", received: "pg/text@1",
    costings: "pg/text@1", costedValue: "pg/text@1", materialCost: "pg/text@1", profit: "pg/text@1",
  }).build() as never)) as unknown as Row[];

  const [range] = (await db.runtime().query(db.raw.sql`
    select coalesce(min(y), ${year})::text as first, coalesce(max(y), ${year})::text as last from (
      select left("orderDate", 4)::int as y from erp_sales_orders
      union all select left("invoiceDate", 4)::int from erp_invoices
      union all select left("documentDate", 4)::int from erp_costing_records
    ) years
  `.returnsRow({ first: "pg/text@1", last: "pg/text@1" }).build() as never)) as unknown as Array<{ first: string; last: string }>;

  const months = rows.map((row) => ({
    month: row.month,
    orders: Number(row.orders), customers: Number(row.customers), pieces: Number(row.pieces),
    value: money(row.value), valueWithTax: money(row.valueWithTax),
    invoices: Number(row.invoices), invoiced: money(row.invoiced),
    deliveries: Number(row.deliveries), deliveredPieces: Number(row.deliveredPieces),
    received: money(row.received),
    costings: Number(row.costings), costedValue: money(row.costedValue), materialCost: money(row.materialCost), profit: money(row.profit),
  }));
  const sum = (key: keyof (typeof months)[number]) => months.reduce((total, month) => total + Number(month[key]), 0);
  const totals = {
    orders: sum("orders"), pieces: sum("pieces"), value: money(String(sum("value"))), valueWithTax: money(String(sum("valueWithTax"))),
    invoices: sum("invoices"), invoiced: money(String(sum("invoiced"))), deliveries: sum("deliveries"), deliveredPieces: sum("deliveredPieces"),
    received: money(String(sum("received"))), costings: sum("costings"), costedValue: money(String(sum("costedValue"))),
    materialCost: money(String(sum("materialCost"))), profit: money(String(sum("profit"))),
  };
  const first = Math.min(Number(range.first), year);
  const last = Math.max(Number(range.last), new Date().getFullYear(), year);
  return { year, months, totals, years: Array.from({ length: last - first + 1 }, (_, index) => last - index) };
}
