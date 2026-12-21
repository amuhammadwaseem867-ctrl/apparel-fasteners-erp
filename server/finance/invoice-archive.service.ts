/*
 * Invoice archive (D-090): the company's invoices, proformas and order
 * sheets from before the ERP, recorded as written so they can be found and
 * printed. A record only: never an ERP invoice, never in customer balances,
 * the khata or the ledger. A customer is linked when the name matches one.
 */

import { z } from "zod";

import { recordAuditEvent } from "../auth/audit.service";
import { db } from "../core/database/client";
import { AppError } from "../core/errors/app-error";

type Runner = Parameters<Parameters<typeof db.transaction>[0]>[0] | ReturnType<typeof db.runtime>;
async function rows<T>(runner: Runner, plan: unknown) {
  return (await (runner as unknown as { query: (plan: never) => Promise<unknown> }).query(plan as never)) as unknown as T[];
}
const T = "pg/text@1" as const;
const uuid = z.string().uuid();
const str = (max: number) => z.string().trim().max(max).default("");
const amount = z.number().finite().nullable().default(null);

export const ARCHIVE_KINDS = ["SALES_TAX", "NON_TAX", "PROFORMA", "ORDER_SHEET"] as const;

export const archiveImportSchema = z.object({
  invoices: z.array(z.object({
    number: z.string().trim().min(1).max(60),
    kind: z.enum(ARCHIVE_KINDS),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    currency: z.enum(["PKR", "USD"]).default("PKR"),
    customerName: str(160), customerAddress: str(300), customerPhone: str(80), customerContact: str(120),
    customerNtn: str(60), customerStrn: str(60), customerPo: str(80),
    subtotal: z.number().finite().min(0), taxTotal: z.number().finite().min(0), totalAmount: z.number().finite().min(0),
    notes: z.array(z.string().max(400)).max(20).default([]),
    file: str(200),
    lines: z.array(z.object({
      description: z.string().trim().min(1).max(300),
      tapeColor: str(120), finish: str(120), size: str(60), unit: z.string().trim().min(1).max(20),
      quantity: z.number().finite().gt(0), rate: amount, amount, po: str(80),
    })).min(1).max(300),
  })).min(1).max(200),
});

export const archiveQuerySchema = z.object({
  search: z.string().trim().max(120).default(""),
  kind: z.enum(["", ...ARCHIVE_KINDS]).default(""),
  from: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default(""),
  to: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default(""),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

const nz = (value: string | null | undefined) => value ?? "";
const dec = (value: number | null) => (value === null ? "" : String(value));

/* Adds the documents, or replaces one already archived under the same number (lines and all). */
export async function importArchivedInvoices(input: unknown, actorId: string) {
  const data = archiveImportSchema.parse(input);
  const saved: { number: string; id: string; customerLinked: boolean }[] = [];
  await db.transaction(async (tx) => {
    for (const invoice of data.invoices) {
      const [row] = await rows<{ id: string; linked: string }>(tx, db.raw.sql`
        insert into erp_invoice_archive (id, number, kind, "documentDate", currency, "customerId", "customerName", "customerAddress", "customerPhone",
          "customerContact", "customerNtn", "customerStrn", "customerPo", subtotal, "taxTotal", "totalAmount", notes, "sourceFile", "createdBy")
        values (gen_random_uuid(), ${invoice.number}, ${invoice.kind}, ${invoice.date}, ${invoice.currency},
          (select id from erp_customers where lower(trim(name)) = lower(trim(${invoice.customerName})) and ${invoice.customerName} <> '' order by "createdAt" limit 1),
          nullif(${invoice.customerName}, ''), nullif(${invoice.customerAddress}, ''), nullif(${invoice.customerPhone}, ''), nullif(${invoice.customerContact}, ''),
          nullif(${invoice.customerNtn}, ''), nullif(${invoice.customerStrn}, ''), nullif(${invoice.customerPo}, ''),
          ${String(invoice.subtotal)}::numeric, ${String(invoice.taxTotal)}::numeric, ${String(invoice.totalAmount)}::numeric,
          nullif(${invoice.notes.join("\n")}, ''), nullif(${invoice.file}, ''), ${actorId}::uuid)
        on conflict (number) do update set kind = excluded.kind, "documentDate" = excluded."documentDate", currency = excluded.currency,
          "customerId" = coalesce(excluded."customerId", erp_invoice_archive."customerId"),
          "customerName" = coalesce(excluded."customerName", erp_invoice_archive."customerName"),
          "customerAddress" = excluded."customerAddress", "customerPhone" = excluded."customerPhone", "customerContact" = excluded."customerContact",
          "customerNtn" = excluded."customerNtn", "customerStrn" = excluded."customerStrn", "customerPo" = excluded."customerPo",
          subtotal = excluded.subtotal, "taxTotal" = excluded."taxTotal", "totalAmount" = excluded."totalAmount", notes = excluded.notes,
          "sourceFile" = excluded."sourceFile", "updatedAt" = now()
        returning id::text as id, ("customerId" is not null)::text as linked
      `.returnsRow({ id: T, linked: T }).build());
      await rows(tx, db.raw.sql`delete from erp_invoice_archive_lines where "archiveId" = ${row.id}::uuid returning id::text as id`.returnsRow({ id: T }).build());
      const payload = JSON.stringify(invoice.lines.map((line, index) => ({
        lineNo: index + 1, description: line.description, tapeColor: line.tapeColor, finish: line.finish, size: line.size, unit: line.unit,
        quantity: String(line.quantity), rate: dec(line.rate), amount: dec(line.amount), po: line.po,
      })));
      await rows(tx, db.raw.sql`
        insert into erp_invoice_archive_lines (id, "archiveId", "lineNo", description, "tapeColor", finish, size, unit, quantity, rate, amount, po)
        select gen_random_uuid(), ${row.id}::uuid, l."lineNo", l.description, nullif(l."tapeColor", ''), nullif(l.finish, ''), nullif(l.size, ''), l.unit,
          l.quantity::numeric, nullif(l.rate, '')::numeric, nullif(l.amount, '')::numeric, nullif(l.po, '')
        from json_to_recordset(${payload}::json) as l("lineNo" int, description text, "tapeColor" text, finish text, size text, unit text, quantity text, rate text, amount text, po text)
        returning id::text as id
      `.returnsRow({ id: T }).build());
      saved.push({ number: invoice.number, id: row.id, customerLinked: row.linked === "true" });
    }
    await recordAuditEvent({ actorId, action: "INVOICE_ARCHIVE_IMPORTED", entityType: "ArchivedInvoice", entityId: null, metadata: { count: data.invoices.length } }, tx as never);
  });
  return { saved: saved.length, linked: saved.filter((row) => row.customerLinked).length, numbers: saved.map((row) => row.number) };
}

const LIST_COLUMNS = {
  id: T, number: T, kind: T, documentDate: T, currency: T, customerId: T, customerName: T, customerPo: T, subtotal: T, taxTotal: T, totalAmount: T, lines: T,
};

export async function listArchivedInvoices(query: unknown) {
  const filters = archiveQuerySchema.parse(query ?? {});
  const like = `%${filters.search.toLowerCase()}%`;
  const pageSize = 50;
  const list = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select a.id::text as id, a.number, a.kind, a."documentDate", a.currency, coalesce(a."customerId"::text, '') as "customerId",
      coalesce(a."customerName", '') as "customerName", coalesce(a."customerPo", '') as "customerPo",
      a.subtotal::text as subtotal, a."taxTotal"::text as "taxTotal", a."totalAmount"::text as "totalAmount",
      (select count(*) from erp_invoice_archive_lines l where l."archiveId" = a.id)::text as lines
    from erp_invoice_archive a
    where (${filters.kind} = '' or a.kind = ${filters.kind})
      and (${filters.from} = '' or a."documentDate" >= ${filters.from})
      and (${filters.to} = '' or a."documentDate" <= ${filters.to})
      and (${filters.search} = '' or lower(a.number || ' ' || coalesce(a."customerName", '') || ' ' || coalesce(a."customerPo", '')) like ${like})
    order by a."documentDate" desc, a.number desc
    limit ${pageSize + 1} offset ${(filters.page - 1) * pageSize}
  `.returnsRow(LIST_COLUMNS).build());
  const [totals] = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select count(*)::text as count,
      coalesce(sum(subtotal) filter (where currency = 'PKR'), 0)::text as subtotal,
      coalesce(sum("taxTotal") filter (where currency = 'PKR'), 0)::text as "taxTotal",
      coalesce(sum("totalAmount") filter (where currency = 'PKR'), 0)::text as "totalAmount",
      count(*) filter (where currency = 'USD')::text as usd
    from erp_invoice_archive a
    where (${filters.kind} = '' or a.kind = ${filters.kind})
      and (${filters.from} = '' or a."documentDate" >= ${filters.from})
      and (${filters.to} = '' or a."documentDate" <= ${filters.to})
      and (${filters.search} = '' or lower(a.number || ' ' || coalesce(a."customerName", '') || ' ' || coalesce(a."customerPo", '')) like ${like})
  `.returnsRow({ count: T, subtotal: T, taxTotal: T, totalAmount: T, usd: T }).build());
  return { invoices: list.slice(0, pageSize), hasMore: list.length > pageSize, page: filters.page, totals };
}

export async function getArchivedInvoice(id: string) {
  if (!uuid.safeParse(id).success) throw new AppError("Archived invoice not found.", { code: "ARCHIVED_INVOICE_NOT_FOUND", status: 404 });
  const [invoice] = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select a.id::text as id, a.number, a.kind, a."documentDate", a.currency, coalesce(a."customerId"::text, '') as "customerId",
      coalesce(a."customerName", '') as "customerName", coalesce(a."customerAddress", c.address, '') as "customerAddress",
      coalesce(a."customerPhone", c.phone, '') as "customerPhone", coalesce(a."customerContact", c."contactPerson", '') as "customerContact",
      coalesce(a."customerNtn", c.ntn, '') as "customerNtn", coalesce(a."customerStrn", c.strn, '') as "customerStrn", coalesce(a."customerPo", '') as "customerPo",
      a.subtotal::text as subtotal, a."taxTotal"::text as "taxTotal", a."totalAmount"::text as "totalAmount", coalesce(a.notes, '') as notes,
      coalesce(a."sourceFile", '') as "sourceFile"
    from erp_invoice_archive a left join erp_customers c on c.id = a."customerId" where a.id = ${id}::uuid
  `.returnsRow({
    id: T, number: T, kind: T, documentDate: T, currency: T, customerId: T, customerName: T, customerAddress: T, customerPhone: T, customerContact: T,
    customerNtn: T, customerStrn: T, customerPo: T, subtotal: T, taxTotal: T, totalAmount: T, notes: T, sourceFile: T,
  }).build());
  if (!invoice) throw new AppError("Archived invoice not found.", { code: "ARCHIVED_INVOICE_NOT_FOUND", status: 404 });
  const lines = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select id::text as id, "lineNo"::text as "lineNo", description, coalesce("tapeColor", '') as "tapeColor", coalesce(finish, '') as finish,
      coalesce(size, '') as size, unit, quantity::text as quantity, coalesce(rate::text, '') as rate, coalesce(amount::text, '') as amount, coalesce(po, '') as po
    from erp_invoice_archive_lines where "archiveId" = ${id}::uuid order by "lineNo"
  `.returnsRow({ id: T, lineNo: T, description: T, tapeColor: T, finish: T, size: T, unit: T, quantity: T, rate: T, amount: T, po: T }).build());
  return { ...(invoice as Record<string, string>), number: invoice.number, customerName: invoice.customerName, lines: lines.map((line) => ({ ...line, lineNo: Number(line.lineNo) })) };
}

export const archiveCustomerSchema = z.object({ customerName: z.string().trim().max(160) });

/* Sets the customer name (e.g. on an order sheet that had none); links the customer when the name matches. */
export async function setArchivedInvoiceCustomer(id: string, input: unknown, actorId: string) {
  const current = await getArchivedInvoice(id);
  const { customerName } = archiveCustomerSchema.parse(input);
  await rows(db.runtime(), db.raw.sql`
    update erp_invoice_archive set "customerName" = nullif(${customerName}, ''),
      "customerId" = (select id from erp_customers where lower(trim(name)) = lower(trim(${customerName})) and ${customerName} <> '' order by "createdAt" limit 1),
      "updatedAt" = now()
    where id = ${id}::uuid returning id::text as id
  `.returnsRow({ id: T }).build());
  await recordAuditEvent({ actorId, action: "INVOICE_ARCHIVE_CUSTOMER_SET", entityType: "ArchivedInvoice", entityId: id, metadata: { number: current.number, from: current.customerName, to: customerName } });
  return getArchivedInvoice(id);
}
