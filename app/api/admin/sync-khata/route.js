/*
 * One-time (D-106): the customer ledger exactly as the owner's updated
 * Customer_Ledger_Local-2026-AF-PAK.xlsx ("jesa ledger dia exact wohi ho"),
 * through syncKhata (D-092), and ERP invoices the file carries at 0 taken
 * out of the ledger (their posting reversed; Update customer ledger puts them
 * back, D-104). Answers only to the one-off token in INVENTORY_IMPORT_TOKEN
 * (32+ characters); without it the route does not exist. `dryRun: true`
 * changes nothing. Remove once done.
 */

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { db } from "@/server/core/database/client";
import { syncKhata } from "@/server/finance/khata-sync";
import { reverseEntryInTransaction } from "@/server/ledger/ledger.service";

export const maxDuration = 60;

function authorized(request) {
  const expected = process.env.INVENTORY_IMPORT_TOKEN?.trim() ?? "";
  const given = request.headers.get("x-import-token")?.trim() ?? "";
  if (expected.length < 32 || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

/* The invoice's postings the ledger still carries: entries not reversed and not reversals. */
async function activePostings(runner, number) {
  return runner.query(db.raw.sql`
    select je.id::text as id, je."entryDate" as date, je."totalAmount"::text as amount, coalesce(je."sourceEvent", '') as event, i.id::text as "invoiceId"
    from erp_invoices i join erp_journal_entries je on je."sourceType" = 'Invoice' and je."sourceId" = i.id
    where i."invoiceNumber" = ${number} and je."reversesEntryId" is null
      and not exists (select 1 from erp_journal_entries r where r."reversesEntryId" = je.id)
  `.returnsRow({ id: "pg/text@1", date: "pg/text@1", amount: "pg/text@1", event: "pg/text@1", invoiceId: "pg/text@1" }).build());
}

export async function POST(request) {
  if (!authorized(request)) return NextResponse.json({ success: false, error: { code: "NOT_FOUND", message: "Not found." } }, { status: 404 });
  try {
    const body = await request.json();
    const dryRun = body.dryRun === true;
    const [admin] = await db.runtime().query(db.raw.sql`select id::text as id from erp_users order by "createdAt" limit 1`.returnsRow({ id: "pg/text@1" }).build());
    const outOfLedger = [];
    for (const number of body.takeOutOfLedger ?? []) {
      const postings = await activePostings(db.runtime(), number);
      outOfLedger.push({ number, postings: postings.map((row) => ({ date: row.date, amount: row.amount, event: row.event })) });
    }
    const ledger = await syncKhata(body.data, admin.id, { dryRun });
    if (!dryRun) {
      await db.transaction(async (tx) => {
        for (const number of body.takeOutOfLedger ?? []) {
          for (const row of await activePostings(tx, number)) {
            await reverseEntryInTransaction(tx, row.id, row.date, `Invoice ${number} taken out of the customer ledger (the owner's ledger carries it at 0)`, admin.id,
              { type: "Invoice", id: row.invoiceId, event: `${row.event || "ISSUED"}-OUT-D106` });
          }
        }
      });
    }
    return NextResponse.json({ success: true, data: { ...ledger, outOfLedger } });
  } catch (error) {
    return NextResponse.json({ success: false, error: { code: "SYNC_FAILED", message: `Not done: ${error.message}` } }, { status: 500 });
  }
}
