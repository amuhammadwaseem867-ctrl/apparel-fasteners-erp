/*
 * D-092: the khata sync replaces each listed customer's old khata lines and
 * opening entry, adds a missing customer, links archived invoices, keeps
 * the books equal to the khata, and touches nothing else. A dry run
 * changes nothing.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { db } from "../../server/core/database/client.ts";
import { importArchivedInvoices } from "../../server/finance/invoice-archive.service.ts";
import { syncKhata } from "../../server/finance/khata-sync.ts";
import { createCustomer } from "../../server/sales/sales.service.ts";

const q = async (sql) => (await db.runtime().query(sql.build()));
const state = async (name) => {
  const [row] = await q(db.raw.sql`
    select coalesce((select c."openingBalance"::text from erp_customers c where c.name = ${name}), '') as opening,
      (select count(*) from erp_customer_ledger_entries e join erp_customers c on c.id = e."customerId" where c.name = ${name})::text as lines,
      coalesce((select sum(e.debit - e.credit)::text from erp_customer_ledger_entries e join erp_customers c on c.id = e."customerId" where c.name = ${name}), '0') as khata,
      coalesce((select string_agg(l."accountId"::text || ':' || l.debit::text || ':' || l.credit::text, ',' order by l."lineNo")
        from erp_journal_entries j join erp_journal_lines l on l."entryId" = j.id join erp_customers c on c.id = j."sourceId"
        where j."sourceType" = 'CustomerOpening' and c.name = ${name}), '') as journal
  `.returnsRow({ opening: "pg/text@1", lines: "pg/text@1", khata: "pg/text@1", journal: "pg/text@1" }));
  return row;
};

test("khata sync: dry run changes nothing; the run replaces, adds, links and keeps the books equal", async () => {
  const actor = (await q(db.raw.sql`select id::text as id from erp_users order by "createdAt" limit 1`.returnsRow({ id: "pg/text@1" })))[0]?.id ?? randomUUID();
  const run = Date.now().toString(36).toUpperCase();
  const old = `Khata Old ${run}`, fresh = `Khata New ${run}`, other = `Khata Other ${run}`;
  const customer = await createCustomer({ code: `KO-${run}`, name: old }, actor);
  await createCustomer({ code: `KX-${run}`, name: other }, actor);
  await q(db.raw.sql`
    insert into erp_customer_ledger_entries (id, "customerId", "lineNo", "entryDate", description, debit, credit)
    values (gen_random_uuid(), ${customer.id}::uuid, 1, '2026-08-01', 'Old line', 500, 0) returning id::text as id
  `.returnsRow({ id: "pg/text@1" }));
  await importArchivedInvoices({ invoices: [{ number: `AF-K-${run}`, kind: "SALES_TAX", date: "2026-09-01", customerName: "", subtotal: 1000, taxTotal: 180, totalAmount: 1000,
    lines: [{ description: "Zipper", unit: "Pcs", quantity: 10, rate: 100, amount: 1000 }] }] }, actor);
  const data = {
    customers: [
      { sheet: old, name: old, opening: 100, lines: [
        { lineNo: 1, date: "2026-09-01", reference: `AF-K-${run}`, description: "Zipper", debit: 1180, credit: 0, archive: `AF-K-${run}` },
        { lineNo: 2, date: "2026-09-10", dateMissing: true, description: "Amount received", debit: 0, credit: 280 },
      ] },
      { sheet: fresh, name: fresh, opening: 0, lines: [{ lineNo: 1, date: "2026-10-01", description: "Advance", debit: 0, credit: 50 }] },
    ],
    archiveTotals: [{ number: `AF-K-${run}`, subtotal: 1000, taxTotal: 180, totalAmount: 1180, currency: "PKR" }],
  };
  const before = { old: await state(old), other: await state(other) };
  const dry = await syncKhata(data, actor, { dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.customers, 2);
  assert.equal(dry.added, 1);
  assert.ok(dry.changed.some((row) => row.customer === old && row.before === 500 && row.after === 1000));
  assert.deepEqual(await state(old), before.old, "a dry run changes nothing");
  assert.equal((await state(fresh)).opening, "", "the new customer was not kept");

  const done = await syncKhata(data, actor);
  assert.equal(done.dryRun, false);
  const now = await state(old);
  assert.deepEqual([now.opening, now.lines, now.khata], ["100.00", "2", "900.00"]);
  const [ar] = await q(db.raw.sql`select id::text as id from erp_ledger_accounts where "systemKey" = 'AR'`.returnsRow({ id: "pg/text@1" }));
  assert.match(now.journal, new RegExp(`^${ar.id}:1000(\\.00)?:0(\\.00)?,`), "Dr receivable for what the customer owes (100 + 900)");
  const added = await state(fresh);
  assert.deepEqual([added.lines, added.khata], ["1", "-50.00"]);
  assert.match(added.journal, new RegExp(`:0(\\.00)?:50(\\.00)?$`), "an advance credits receivable");
  assert.deepEqual(await state(other), before.other, "a customer not in the file is untouched");
  const [archive] = await q(db.raw.sql`select coalesce("customerId"::text, '') as id, "totalAmount"::text as total from erp_invoice_archive where number = ${`AF-K-${run}`}`.returnsRow({ id: "pg/text@1", total: "pg/text@1" }));
  assert.deepEqual([archive.id, archive.total], [customer.id, "1180"]);
  const again = await syncKhata(data, actor);
  assert.equal(again.changed.length, 0, "running it again changes nothing more");
});
