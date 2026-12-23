/*
 * Khata sync (D-092): brings every customer's old khata in the ERP to the
 * owner's latest Customer_Ledger Excel, corrected against the archived
 * invoices (the invoice amount wins; order sheets without prices keep the
 * ledger's amount), and links each invoice line to its archived document.
 *
 * In ONE transaction, per customer in the file: find it by name (or add it
 * with the next CUS-NNN code), set its opening balance, replace its khata
 * lines, and replace its one "CustomerOpening" accounting entry (Dr
 * Accounts receivable / Cr Owner's equity, the reverse for an advance) so
 * the books agree with the khata. ERP invoices, receipts, credit notes,
 * orders and stock are never touched; customers not in the file are left
 * as they are. The archive's documents are linked to the customer whose
 * khata carries them, and corrected totals are written to them.
 *
 * dryRun does everything, reports it, then rolls the transaction back.
 */

import { z } from "zod";

import { recordAuditEvent } from "../auth/audit.service";
import { db } from "../core/database/client";
import { AppError } from "../core/errors/app-error";

type Runner = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function rows<T>(runner: Runner, plan: unknown) {
  return (await (runner as unknown as { query: (plan: never) => Promise<unknown> }).query(plan as never)) as unknown as T[];
}
const T = "pg/text@1" as const;
const cents = (value: number) => Math.round(value * 100);
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const khataSyncSchema = z.object({
  customers: z.array(z.object({
    sheet: z.string().trim().min(1).max(160),
    name: z.string().trim().min(1).max(160),
    opening: z.number().finite(),
    lines: z.array(z.object({
      lineNo: z.number().int().min(1),
      date: day,
      dateMissing: z.boolean().default(false),
      reference: z.string().trim().max(80).default(""),
      poNumber: z.string().trim().max(80).default(""),
      dcNumber: z.string().trim().max(80).default(""),
      description: z.string().trim().min(1).max(500),
      debit: z.number().finite().min(0),
      credit: z.number().finite().min(0),
      archive: z.string().trim().max(60).nullable().default(null),
    })).max(2000),
  })).min(1).max(500),
  // Corrected archive totals (D-090 reading fix) and currency.
  archiveTotals: z.array(z.object({
    number: z.string().trim().min(1).max(60),
    subtotal: z.number().finite().min(0), taxTotal: z.number().finite().min(0), totalAmount: z.number().finite().min(0),
    currency: z.enum(["PKR", "USD"]),
  })).max(500).default([]),
});

class DryRunRollback extends Error {
  report: unknown;
  constructor(report: unknown) { super("dry run"); this.report = report; }
}

export async function syncKhata(input: unknown, actorId: string, options: { dryRun?: boolean } = {}) {
  const data = khataSyncSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      const [accounts] = await rows<{ count: string; user: string }>(tx, db.raw.sql`
        select (select count(*) from erp_ledger_accounts where "systemKey" in ('AR', 'OWNER_EQUITY'))::text as count,
          coalesce((select id::text from erp_users order by "createdAt" limit 1), '') as "user"
      `.returnsRow({ count: T, user: T }).build());
      if (accounts.count !== "2") throw new AppError("The chart of accounts has no Accounts receivable or Owner's equity account.", { code: "ACCOUNTS_MISSING", status: 409 });
      const actor = actorId || accounts.user;
      const [{ max }] = await rows<{ max: string }>(tx, db.raw.sql`
        select coalesce(max(substring(code from '^CUS-(\\d+)$')::int), 0)::text as max from erp_customers
      `.returnsRow({ max: T }).build());
      let nextCode = Number(max) + 1;
      const report: Array<Record<string, unknown>> = [];
      const matched = new Set<string>();

      for (const customer of data.customers) {
        const found = await rows<{ id: string; before: string; erp: string }>(tx, db.raw.sql`
          select c.id::text as id,
            (c."openingBalance" + coalesce((select sum(debit - credit) from erp_customer_ledger_entries e where e."customerId" = c.id), 0))::text as before,
            coalesce((select string_agg(t.label, '; ' order by t.label) from (
              select 'Invoice ' || i."invoiceNumber" || ' ' || i."invoiceDate" || ' ' || i."totalAmount"::text as label
                from erp_invoices i where i."customerId" = c.id and i.status = 'ISSUED'
              union all
              select 'Receipt ' || r."receiptNumber" || ' ' || r."receiptDate" || ' ' || r.amount::text
                from erp_customer_receipts r where r."customerId" = c.id and r.status = 'POSTED'
              union all
              select 'Credit note ' || n."creditNumber" || ' ' || n."creditDate"
                from erp_credit_notes n where n."customerId" = c.id
            ) t), '') as erp
          from erp_customers c
          where lower(trim(c.name)) in (lower(trim(${customer.name})), lower(trim(${customer.sheet})))
          order by c."createdAt" limit 1
        `.returnsRow({ id: T, before: T, erp: T }).build());
        let id = found[0]?.id;
        const added = !id;
        if (!id) {
          const code = `CUS-${String(nextCode++).padStart(3, "0")}`;
          [{ id }] = await rows<{ id: string }>(tx, db.raw.sql`
            insert into erp_customers (id, code, name, status, "openingBalance", "createdAt", "updatedAt")
            values (gen_random_uuid(), ${code}, ${customer.name}, 'ACTIVE', 0, now(), now()) returning id::text as id
          `.returnsRow({ id: T }).build());
        }
        matched.add(id);
        const lines = customer.lines.map((line) => ({ ...line, debit: money(line.debit), credit: money(line.credit) }));
        const balance = cents(customer.opening) + lines.reduce((sum, line) => sum + cents(Number(line.debit)) - cents(Number(line.credit)), 0);
        const firstDate = lines.map((line) => line.date).sort()[0] ?? null;
        await rows(tx, db.raw.sql`
          update erp_customers set "openingBalance" = ${money(customer.opening)}::numeric,
            "openingBalanceDate" = case when ${money(customer.opening)}::numeric <> 0 then coalesce(${firstDate ?? ""}, to_char(now(), 'YYYY-MM-DD')) else null end,
            "updatedAt" = now()
          where id = ${id}::uuid returning id::text as id
        `.returnsRow({ id: T }).build());
        await rows(tx, db.raw.sql`delete from erp_customer_ledger_entries where "customerId" = ${id}::uuid returning id::text as id`.returnsRow({ id: T }).build());
        if (lines.length) {
          await rows(tx, db.raw.sql`
            insert into erp_customer_ledger_entries (id, "customerId", "lineNo", "entryDate", "dateMissing", reference, "poNumber", "dcNumber", description, debit, credit)
            select gen_random_uuid(), ${id}::uuid, l."lineNo", l.date, l."dateMissing", nullif(l.reference, ''), nullif(l."poNumber", ''), nullif(l."dcNumber", ''),
              l.description, l.debit::numeric, l.credit::numeric
            from json_to_recordset(${JSON.stringify(lines)}::json) as l("lineNo" int, date text, "dateMissing" boolean, reference text, "poNumber" text, "dcNumber" text, description text, debit text, credit text)
            returning id::text as id
          `.returnsRow({ id: T }).build());
        }
        // The customer's opening accounting entry follows the khata.
        await rows(tx, db.raw.sql`
          delete from erp_journal_lines where "entryId" in (select id from erp_journal_entries where "sourceType" = 'CustomerOpening' and "sourceId" = ${id}::uuid)
          returning id::text as id
        `.returnsRow({ id: T }).build());
        await rows(tx, db.raw.sql`
          delete from erp_journal_entries where "sourceType" = 'CustomerOpening' and "sourceId" = ${id}::uuid returning id::text as id
        `.returnsRow({ id: T }).build());
        if (balance !== 0) {
          const amount = money(Math.abs(balance) / 100);
          const lastDate = lines.map((line) => line.date).sort().at(-1) ?? firstDate ?? new Date().toISOString().slice(0, 10);
          const today = new Date().toISOString().slice(0, 10);
          const date = lastDate <= today ? lastDate : today;
          const [debitAccount, creditAccount] = balance > 0 ? ["AR", "OWNER_EQUITY"] : ["OWNER_EQUITY", "AR"];
          const year = today.slice(0, 4);
          await rows(tx, db.raw.sql`
            with seq as (
              insert into erp_document_sequences (key, "nextValue", "updatedAt") values (${`JE-${year}`}, 2, now())
              on conflict (key) do update set "nextValue" = erp_document_sequences."nextValue" + 1, "updatedAt" = now()
              returning "nextValue" - 1 as n
            ), entry as (
              insert into erp_journal_entries (id, "entryNumber", "entryDate", description, "sourceType", "sourceId", "sourceEvent", status, "totalAmount", "idempotencyKey", "createdBy")
              select gen_random_uuid(), ${`JE-${year}-`} || lpad(n::text, 6, '0'), ${date},
                ${`Customer previous ledger (updated ${today}): ${customer.name} ${balance > 0 ? "owes" : "paid in advance"} ${amount}`},
                'CustomerOpening', ${id}::uuid, 'IMPORT', 'POSTED', ${amount}::numeric, ${`je:CustomerOpening:${id}:IMPORT`}, ${actor}::uuid
              from seq returning id
            ), lines as (
              insert into erp_journal_lines (id, "entryId", "lineNo", "accountId", debit, credit, memo)
              select gen_random_uuid(), entry.id, 1, (select id from erp_ledger_accounts where "systemKey" = ${debitAccount}), ${amount}::numeric, 0, null from entry
              union all
              select gen_random_uuid(), entry.id, 2, (select id from erp_ledger_accounts where "systemKey" = ${creditAccount}), 0, ${amount}::numeric, null from entry
              returning id
            )
            select count(*)::text as n from lines
          `.returnsRow({ n: T }).build());
        }
        // Link the archived documents this khata carries to this customer.
        const numbers = [...new Set(lines.map((line) => line.archive).filter(Boolean))] as string[];
        if (numbers.length) {
          await rows(tx, db.raw.sql`
            update erp_invoice_archive set "customerId" = ${id}::uuid, "customerName" = coalesce("customerName", ${customer.name}), "updatedAt" = now()
            where number = any(string_to_array(${numbers.join("\u0001")}, ${"\u0001"})) returning id::text as id
          `.returnsRow({ id: T }).build());
        }
        report.push({
          customer: customer.name, added, before: found[0] ? Number(found[0].before) : 0, after: balance / 100, lines: lines.length,
          // ERP invoices, receipts and credit notes stay and add to this khata.
          erpTransactions: found[0]?.erp ? found[0].erp.split("; ") : [],
        });
      }

      for (const fix of data.archiveTotals) {
        await rows(tx, db.raw.sql`
          update erp_invoice_archive set subtotal = ${String(fix.subtotal)}::numeric, "taxTotal" = ${String(fix.taxTotal)}::numeric,
            "totalAmount" = ${String(fix.totalAmount)}::numeric, currency = ${fix.currency}, "updatedAt" = now()
          where number = ${fix.number} returning id::text as id
        `.returnsRow({ id: T }).build());
      }

      const others = await rows<{ name: string; balance: string }>(tx, db.raw.sql`
        select c.name, (c."openingBalance" + coalesce((select sum(debit - credit) from erp_customer_ledger_entries e where e."customerId" = c.id), 0))::text as balance
        from erp_customers c where not (c.id = any(string_to_array(${[...matched].join(",")}, ',')::uuid[])) order by c.name
      `.returnsRow({ name: T, balance: T }).build());
      const [archive] = await rows<{ linked: string; total: string }>(tx, db.raw.sql`
        select count(*) filter (where "customerId" is not null)::text as linked, count(*)::text as total from erp_invoice_archive
      `.returnsRow({ linked: T, total: T }).build());

      const summary = {
        customers: report.length,
        added: report.filter((row) => row.added).length,
        lines: report.reduce((sum, row) => sum + Number(row.lines), 0),
        before: Math.round(report.reduce((sum, row) => sum + Number(row.before), 0) * 100) / 100,
        after: Math.round(report.reduce((sum, row) => sum + Number(row.after), 0) * 100) / 100,
        changed: report.filter((row) => Math.abs(Number(row.before) - Number(row.after)) > 0.005),
        withErpTransactions: report.filter((row) => (row.erpTransactions as string[]).length > 0),
        customersNotInFile: others.map((row) => ({ name: row.name, khataBalance: Number(row.balance) })),
        archiveLinked: `${archive.linked} of ${archive.total}`,
      };
      if (options.dryRun) throw new DryRunRollback(summary);
      await recordAuditEvent({ actorId: actor, action: "KHATA_SYNCED", entityType: "Customer", entityId: null, metadata: { customers: summary.customers, added: summary.added, before: summary.before, after: summary.after } }, tx as never);
      return { dryRun: false, ...summary };
    });
  } catch (error) {
    if (error instanceof DryRunRollback) return { dryRun: true, ...(error.report as object) };
    throw error;
  }
}
