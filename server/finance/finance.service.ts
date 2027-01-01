/*
 * Invoicing and receivables (D-023).
 *
 * Invoice   DRAFT -> ISSUED, or DRAFT -> CANCELLED (compare-and-set). One
 *           active invoice per dispatched shipment (partial unique index).
 *           Prices, discounts and tax come from the sales order lines.
 * Credit    against an ISSUED invoice; per line, never more than was
 *           invoiced; never more than is still outstanding.
 * Receipt   against an ISSUED invoice; never more than is outstanding.
 *           Voided with a reason, never deleted.
 * Credits and receipts lock the invoice row, so concurrent postings cannot
 * together exceed the invoice.
 */

import { recordAuditEvent } from "../auth/audit.service";
import { db } from "../core/database/client";
import { AppError } from "../core/errors/app-error";
import { findSqlQueryError } from "../core/errors/database-errors";
import { normalizeDecimalString, subtractDecimalStrings, toPlainDecimalString } from "../core/utils/decimal";
import { allocateDocumentNumber, type Tx } from "../inventory/inventory.service";
import { postCreditNote, postCustomerReceipt, reverseCustomerReceipt, removeInvoiceLedger, syncInvoiceLedger } from "../ledger/postings";
import {
  AGING_BUCKETS,
  addDays,
  addMoney,
  agingBucket,
  compareMoney,
  creditLineAmounts,
  daysOverdue,
  lineAmounts,
  money,
  outstandingAmount,
  paymentStatus,
  settleOldestFirst,
  subtractMoney,
  sumAmounts,
  type LineAmounts,
} from "./finance-rules";
import { createOrderFromSheet, updateOrderFromSheet } from "../sales/order-sheet.service";
import { changeSalesOrderStatus, getSalesOrder } from "../sales/sales.service";
import { SALES_TAX_PERCENT } from "./finance.validation";
import type { CreditNoteInput, InvoiceInput, InvoiceQuery, ManualInvoiceInput, ReceiptBatchInput, ReceiptInput, ReceiptQuery } from "./finance.validation";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dec = (value: unknown) => normalizeDecimalString(String(value ?? "0"));
const cash = (value: unknown) => money(String(value ?? "0"));

type Runner = Tx | ReturnType<typeof db.runtime>;

async function rows<T>(runner: Runner, plan: unknown) {
  return (await runner.query(plan as never)) as unknown as T[];
}

function invoiceNotFound(): never {
  throw new AppError("Invoice not found.", { code: "INVOICE_NOT_FOUND", status: 404 });
}

function isUnique(error: unknown, fragment: string) {
  const sqlError = findSqlQueryError(error) as { sqlState?: string; constraint?: string } | null;
  return sqlError?.sqlState === "23505" && Boolean(sqlError.constraint?.includes(fragment));
}

/*
 * Credited and received totals for one invoice (posted receipts only), and
 * what the customer ledger carries for it (D-104): the receivable its
 * "Update customer ledger" postings left, and whether it was ever posted.
 */
async function balances(runner: Runner, invoiceId: string) {
  const [row] = await rows<{ credited: string; received: string; ledger: string; inLedger: string }>(runner, db.raw.sql`
    select
      (select coalesce(sum("totalAmount"), 0) from erp_credit_notes where "invoiceId" = ${invoiceId}::uuid)::text as credited,
      (select coalesce(sum(amount), 0) from erp_customer_receipts where "invoiceId" = ${invoiceId}::uuid and status = 'POSTED')::text as received,
      (select coalesce(sum(jl.debit - jl.credit), 0) from erp_journal_entries je join erp_journal_lines jl on jl."entryId" = je.id
        join erp_ledger_accounts la on la.id = jl."accountId"
        where je."sourceType" = 'Invoice' and je."sourceId" = ${invoiceId}::uuid and la."systemKey" = 'AR')::text as ledger,
      exists (select 1 from erp_journal_entries je where je."sourceType" = 'Invoice' and je."sourceId" = ${invoiceId}::uuid)::text as "inLedger"
  `.returnsRow({ credited: "pg/text@1", received: "pg/text@1", ledger: "pg/text@1", inLedger: "pg/text@1" }).build());
  // An invoice taken out of the customer ledger (its posting reversed, D-108) is not in it.
  return { credited: cash(row.credited), received: cash(row.received), ledgerAmount: cash(row.ledger), inLedger: row.inLedger === "true" && compareMoney(cash(row.ledger), "0") !== 0 };
}

async function lockInvoice(tx: Tx, invoiceId: string) {
  const [row] = await rows<{ status: string; total: string }>(tx, db.raw.sql`
    select status, "totalAmount"::text as total from erp_invoices where id = ${invoiceId}::uuid for update
  `.returnsRow({ status: "pg/text@1", total: "pg/text@1" }).build());
  if (!row) invoiceNotFound();
  if (row.status !== "ISSUED") {
    throw new AppError(`The invoice is ${row.status.toLowerCase()}; only issued invoices can be credited or paid.`, { code: "INVOICE_NOT_ISSUED", status: 409 });
  }
  const balance = await balances(tx, invoiceId);
  // D-104: money is received or credited against what the customer ledger carries for the invoice.
  if (!balance.inLedger) {
    throw new AppError("This invoice is not in the customer ledger yet: press Update customer ledger first.", { code: "INVOICE_NOT_IN_LEDGER", status: 409 });
  }
  return { total: balance.ledgerAmount, credited: balance.credited, received: balance.received };
}

/* Invoices                                                            */

export async function createInvoice(input: InvoiceInput, actorId: string) {
  const replay = await db.orm.public.Invoice.where({ idempotencyKey: input.idempotencyKey }).first();
  if (replay) return getInvoice(replay.id);

  const shipment = await db.orm.public.Shipment.where({ id: input.shipmentId }).first();
  if (!shipment) {
    throw new AppError("Shipment not found.", { code: "SHIPMENT_NOT_FOUND", status: 400 });
  }
  if (!["DISPATCHED", "DELIVERED"].includes(shipment.status)) {
    throw new AppError("Only dispatched or delivered shipments can be invoiced.", { code: "SHIPMENT_NOT_DISPATCHED", status: 409 });
  }

  const shipmentLines = await db.orm.public.ShipmentLine.where({ shipmentId: shipment.id }).orderBy((line) => line.lineNo.asc()).all();
  const orderLines = await db.orm.public.SalesOrderLine.where({ salesOrderId: shipment.salesOrderId }).all();

  const lines = shipmentLines.map((line, index) => {
    const candidates = line.salesOrderLineId
      ? orderLines.filter((orderLine) => orderLine.id === line.salesOrderLineId)
      : orderLines.filter((orderLine) => orderLine.productId === line.productId && !orderLine.isCustom);
    const terms = new Set(candidates.map((orderLine) => `${dec(orderLine.unitPrice)}|${orderLine.discountPercent}|${orderLine.taxPercent}`));
    if (!candidates.length || terms.size !== 1) {
      throw new AppError(
        candidates.length
          ? `Shipment line ${index + 1}: the sales order has this item at more than one price or tax rate, so the price to invoice is ambiguous.`
          : `Shipment line ${index + 1}: no matching sales order line.`,
        { code: "INVOICE_PRICE_UNRESOLVED", status: 409 },
      );
    }
    const orderLine = candidates[0];
    const quantity = dec(line.quantity);
    const unitPrice = dec(orderLine.unitPrice);
    // A non sales tax invoice bills no GST, whatever rate the order carried.
    const taxPercent = input.invoiceType === "NON_TAX" ? 0 : orderLine.taxPercent;
    return {
      lineNo: index + 1,
      productId: line.productId,
      salesOrderLineId: orderLine.id,
      description: orderLine.productName,
      unit: orderLine.unit,
      quantity,
      unitPrice,
      discountPercent: orderLine.discountPercent,
      taxPercent,
      ...lineAmounts(quantity, unitPrice, orderLine.discountPercent, taxPercent),
    };
  });
  const totals = sumAmounts(lines);

  try {
    const id = await db.transaction(async (tx) => {
      const invoiceNumber = await allocateDocumentNumber(tx, "INV");
      const invoice = await tx.orm.public.Invoice.create({
        invoiceNumber,
        customerId: shipment.customerId,
        salesOrderId: shipment.salesOrderId,
        shipmentId: shipment.id,
        invoiceDate: input.invoiceDate,
        invoiceType: input.invoiceType,
        dueDate: addDays(input.invoiceDate, input.paymentTermsDays),
        subtotal: totals.grossAmount,
        discountTotal: totals.discountAmount,
        taxTotal: totals.taxAmount,
        totalAmount: totals.lineTotal,
        notes: input.notes || null,
        idempotencyKey: input.idempotencyKey,
        createdBy: actorId,
      });
      for (const line of lines) {
        await tx.orm.public.InvoiceLine.create({ invoiceId: invoice.id, ...line });
      }
      await recordAuditEvent({
        actorId,
        action: "INVOICE_CREATED",
        entityType: "Invoice",
        entityId: invoice.id,
        metadata: { invoiceNumber, invoiceType: input.invoiceType, shipmentId: shipment.id, total: totals.lineTotal },
      }, tx);
      return invoice.id;
    });
    return getInvoice(id);
  } catch (error) {
    if (isUnique(error, "idempotencyKey")) {
      const original = await db.orm.public.Invoice.where({ idempotencyKey: input.idempotencyKey }).first();
      if (original) return getInvoice(original.id);
    }
    if (isUnique(error, "one_per_shipment")) {
      throw new AppError("This shipment already has an invoice. Cancel the draft first, or correct an issued invoice with a credit note.", {
        code: "INVOICE_EXISTS",
        status: 409,
      });
    }
    throw error;
  }
}

/*
 * The invoice made first, by hand (D-048). The order sheet becomes a draft
 * sales order with the next AF7-YY-NNNN number, and its draft invoice takes
 * the same number, with every line at the typed rate and 18% sales tax
 * (none for a non sales tax invoice). Approving the invoice confirms the
 * order (changeInvoice); cancelling the draft cancels the order.
 */
export async function createManualInvoice(input: ManualInvoiceInput, actorId: string) {
  const replay = await db.orm.public.Invoice.where({ idempotencyKey: input.idempotencyKey }).first();
  if (replay) return getInvoice(replay.id);

  const taxPercent = input.invoiceType === "NON_TAX" ? 0 : SALES_TAX_PERCENT;
  const order = await createOrderFromSheet({
    ...input.sheet,
    orderNumber: "",
    lines: input.sheet.lines.map((line) => ({ ...line, taxPercent })),
  }, actorId);

  const lines = invoiceLinesFor(order.lines, taxPercent);
  const totals = sumAmounts(lines);

  try {
    const id = await db.transaction(async (tx) => {
      const invoice = await tx.orm.public.Invoice.create({
        invoiceNumber: order.orderNumber,
        customerId: order.customerId,
        salesOrderId: order.id,
        shipmentId: null,
        invoiceDate: input.sheet.orderDate,
        invoiceType: input.invoiceType,
        dueDate: addDays(input.sheet.orderDate, input.paymentTermsDays),
        subtotal: totals.grossAmount,
        discountTotal: totals.discountAmount,
        taxTotal: totals.taxAmount,
        totalAmount: totals.lineTotal,
        notes: input.sheet.notes || null,
        idempotencyKey: input.idempotencyKey,
        createdBy: actorId,
      });
      for (const line of lines) {
        await tx.orm.public.InvoiceLine.create({ invoiceId: invoice.id, ...line });
      }
      await recordAuditEvent({
        actorId,
        action: "INVOICE_CREATED",
        entityType: "Invoice",
        entityId: invoice.id,
        metadata: { invoiceNumber: order.orderNumber, invoiceType: input.invoiceType, salesOrderId: order.id, total: totals.lineTotal, manual: true },
      }, tx);
      return invoice.id;
    });
    return getInvoice(id);
  } catch (error) {
    // The order was made for this invoice only: do not leave it behind.
    await changeSalesOrderStatus(order.id, "cancel", actorId).catch(() => undefined);
    if (isUnique(error, "idempotencyKey")) {
      const original = await db.orm.public.Invoice.where({ idempotencyKey: input.idempotencyKey }).first();
      if (original) return getInvoice(original.id);
    }
    throw error;
  }
}

type OrderLineForInvoice = { id: string; productId: string | null; productName: string; unit: string; quantity: unknown; unitPrice: unknown };

function invoiceLinesFor(orderLines: OrderLineForInvoice[], taxPercent: number) {
  return orderLines.map((line, index) => {
    const quantity = dec(line.quantity);
    const unitPrice = dec(line.unitPrice);
    return {
      lineNo: index + 1,
      productId: line.productId,
      salesOrderLineId: line.id,
      description: line.productName,
      unit: line.unit,
      quantity,
      unitPrice,
      discountPercent: 0,
      taxPercent,
      ...lineAmounts(quantity, unitPrice, 0, taxPercent),
    };
  });
}

/*
 * Edits an invoice made first: its order sheet and its lines change together.
 * A confirmed (issued) one can be edited too (D-104), also once its order is in
 * production, packing or dispatch (D-115), as long as the new total is not
 * below what was already credited and received; the customer ledger keeps
 * the amount it was given until "Update customer ledger" is pressed again.
 */
export async function updateManualInvoice(id: string, input: ManualInvoiceInput, actorId: string) {
  if (!UUID.test(id)) invoiceNotFound();
  const invoice = await db.orm.public.Invoice.where({ id }).first();
  if (!invoice) invoiceNotFound();
  if (invoice.shipmentId || (invoice.status !== "DRAFT" && invoice.status !== "ISSUED")) {
    throw new AppError(invoice.shipmentId ? "An invoice for a dispatched shipment cannot be edited; use a credit note." : "A cancelled invoice cannot be edited.", { code: "INVOICE_STATUS_CONFLICT", status: 409 });
  }
  // D-115: editable even when its order is in production, packing or dispatch; the order's
  // lines are changed in place, so what was made for them stays linked.
  const issued = invoice.status === "ISSUED";
  const taxPercent = input.invoiceType === "NON_TAX" ? 0 : SALES_TAX_PERCENT;
  const current = await getSalesOrder(invoice.salesOrderId);
  const order = await updateOrderFromSheet(invoice.salesOrderId, {
    ...input.sheet,
    orderNumber: current.orderNumber,
    lines: input.sheet.lines.map((line) => ({ ...line, taxPercent })),
  }, actorId, { allowApproved: issued });
  const lines = invoiceLinesFor(order.lines, taxPercent);
  const totals = sumAmounts(lines);

  await db.transaction(async (tx) => {
    const locked = await rows<{ status: string }>(tx, db.raw.sql`select status from erp_invoices where id = ${id}::uuid for update`.returnsRow({ status: "pg/text@1" }).build());
    if (locked[0]?.status !== invoice.status) throw new AppError("The invoice changed while it was being edited; open it again.", { code: "INVOICE_STATUS_CONFLICT", status: 409 });
    if (issued) {
      const paid = await balances(tx, id);
      const settled = addMoney(paid.credited, paid.received);
      if (compareMoney(totals.lineTotal, settled) < 0) {
        throw new AppError(`The new total, ${totals.lineTotal}, is less than what was already credited and received (${settled}).`, { code: "INVOICE_BELOW_SETTLED", status: 409 });
      }
    }
    await tx.orm.public.InvoiceLine.where({ invoiceId: id }).deleteAll();
    for (const line of lines) await tx.orm.public.InvoiceLine.create({ invoiceId: id, ...line });
    await tx.orm.public.Invoice.where({ id }).update({
      customerId: order.customerId,
      invoiceDate: input.sheet.orderDate,
      invoiceType: input.invoiceType,
      dueDate: addDays(input.sheet.orderDate, input.paymentTermsDays),
      subtotal: totals.grossAmount,
      discountTotal: totals.discountAmount,
      taxTotal: totals.taxAmount,
      totalAmount: totals.lineTotal,
      notes: input.sheet.notes || null,
    });
    await recordAuditEvent({ actorId, action: "INVOICE_UPDATED", entityType: "Invoice", entityId: id, metadata: { invoiceNumber: invoice.invoiceNumber, total: totals.lineTotal } }, tx);
  });
  return getInvoice(id);
}

/* An invoice made first carries its order: approving confirms it, cancelling the draft cancels it. */
async function followOrder(id: string, action: "issue" | "cancel", actorId: string) {
  const invoice = await db.orm.public.Invoice.where({ id }).first();
  if (!invoice || invoice.shipmentId) return;
  const order = await getSalesOrder(invoice.salesOrderId);
  if (order.status !== "DRAFT") return;
  await changeSalesOrderStatus(order.id, action === "issue" ? "approve" : "cancel", actorId);
}

/*
 * "Update customer ledger" (D-104): puts an issued invoice into the customer
 * ledger and the accounts at its current amounts, or brings them up to date
 * after the invoice was edited.
 */
export async function updateInvoiceLedger(id: string, actorId: string) {
  if (!UUID.test(id)) invoiceNotFound();
  await db.transaction(async (tx) => {
    const [row] = await rows<{ status: string; invoiceNumber: string }>(tx, db.raw.sql`
      select status, "invoiceNumber" from erp_invoices where id = ${id}::uuid for update
    `.returnsRow({ status: "pg/text@1", invoiceNumber: "pg/text@1" }).build());
    if (!row) invoiceNotFound();
    if (row.status !== "ISSUED") {
      throw new AppError("Confirm (issue) the invoice first; only a confirmed invoice goes into the customer ledger.", { code: "INVOICE_NOT_ISSUED", status: 409 });
    }
    const result = await syncInvoiceLedger(tx, id, actorId);
    if (result.changed) {
      await recordAuditEvent({ actorId, action: "INVOICE_LEDGER_UPDATED", entityType: "Invoice", entityId: id, metadata: { invoiceNumber: row.invoiceNumber, first: result.first } }, tx);
    }
  });
  return getInvoice(id);
}

/*
 * Takes a confirmed invoice out of the customer ledger (D-108): its posting
 * is reversed on its own date, so the ledger and the accounts no longer
 * carry it. The invoice itself stays; Update customer ledger puts it back.
 * Not when payments or credit notes are recorded against it.
 */
export async function removeInvoiceFromLedger(id: string, actorId: string) {
  if (!UUID.test(id)) invoiceNotFound();
  await db.transaction(async (tx) => {
    const [row] = await rows<{ status: string; invoiceNumber: string }>(tx, db.raw.sql`
      select status, "invoiceNumber" from erp_invoices where id = ${id}::uuid for update
    `.returnsRow({ status: "pg/text@1", invoiceNumber: "pg/text@1" }).build());
    if (!row) invoiceNotFound();
    const current = await balances(tx, id);
    if (!current.inLedger) throw new AppError("This invoice is not in the customer ledger.", { code: "INVOICE_NOT_IN_LEDGER", status: 409 });
    if (compareMoney(current.credited, "0") > 0 || compareMoney(current.received, "0") > 0) {
      throw new AppError("Payments or credit notes are recorded against this invoice: void them first, then take it out of the ledger.", { code: "INVOICE_HAS_PAYMENTS", status: 409 });
    }
    const removed = await removeInvoiceLedger(tx, id, actorId);
    await recordAuditEvent({ actorId, action: "INVOICE_LEDGER_REMOVED", entityType: "Invoice", entityId: id, metadata: { invoiceNumber: row.invoiceNumber, reversed: removed } }, tx);
  });
  return getInvoice(id);
}

export async function changeInvoice(id: string, action: "issue" | "cancel", reason: string, actorId: string) {
  if (!UUID.test(id)) invoiceNotFound();
  const status = action === "issue" ? "ISSUED" : "CANCELLED";

  await db.transaction(async (tx) => {
    const updated = await rows<{ invoiceNumber: string }>(tx, db.raw.sql`
      update erp_invoices set status = ${status},
        "issuedBy" = case when ${status} = 'ISSUED' then ${actorId}::uuid else "issuedBy" end,
        "issuedAt" = case when ${status} = 'ISSUED' then now() else "issuedAt" end,
        "cancelledBy" = case when ${status} = 'CANCELLED' then ${actorId}::uuid else "cancelledBy" end,
        "cancelledAt" = case when ${status} = 'CANCELLED' then now() else "cancelledAt" end,
        "cancelReason" = case when ${status} = 'CANCELLED' then ${reason} else "cancelReason" end
      where id = ${id}::uuid and status = 'DRAFT'
      returning "invoiceNumber"
    `.returnsRow({ invoiceNumber: "pg/text@1" }).build());

    if (!updated.length) {
      const existing = await tx.orm.public.Invoice.where({ id }).first();
      if (!existing) invoiceNotFound();
      throw new AppError(
        existing.status === "ISSUED" && action === "cancel"
          ? "Issued invoices cannot be cancelled; issue a credit note instead."
          : `This invoice is already ${existing.status.toLowerCase()}.`,
        { code: "INVOICE_STATUS_CONFLICT", status: 409 },
      );
    }

    // D-104: issuing confirms the invoice; it goes into the customer ledger with "Update customer ledger".
    await recordAuditEvent({
      actorId,
      action: action === "issue" ? "INVOICE_ISSUED" : "INVOICE_CANCELLED",
      entityType: "Invoice",
      entityId: id,
      metadata: { invoiceNumber: updated[0].invoiceNumber, reason: reason || null },
    }, tx);
  });

  await followOrder(id, action, actorId);
  return getInvoice(id);
}

/* Credit notes                                                        */

async function creditedByLine(runner: Runner, invoiceId: string) {
  const result = await rows<{ invoiceLineId: string; quantity: string; gross: string; discount: string; tax: string; total: string }>(runner, db.raw.sql`
    select l."invoiceLineId"::text as "invoiceLineId", sum(l.quantity)::text as quantity,
      sum(l."grossAmount")::text as gross, sum(l."discountAmount")::text as discount,
      sum(l."taxAmount")::text as tax, sum(l."lineTotal")::text as total
    from erp_credit_note_lines l join erp_credit_notes c on c.id = l."creditNoteId"
    where c."invoiceId" = ${invoiceId}::uuid
    group by l."invoiceLineId"
  `.returnsRow({ invoiceLineId: "pg/text@1", quantity: "pg/text@1", gross: "pg/text@1", discount: "pg/text@1", tax: "pg/text@1", total: "pg/text@1" }).build());
  return new Map(result.map((row) => [row.invoiceLineId, {
    quantity: dec(row.quantity),
    grossAmount: cash(row.gross),
    discountAmount: cash(row.discount),
    taxAmount: cash(row.tax),
    lineTotal: cash(row.total),
  }]));
}

const NOTHING_CREDITED = { quantity: "0", grossAmount: "0.00", discountAmount: "0.00", taxAmount: "0.00", lineTotal: "0.00" };

export async function createCreditNote(input: CreditNoteInput, actorId: string) {
  const replay = await db.orm.public.CreditNote.where({ idempotencyKey: input.idempotencyKey }).first();
  if (replay) return getCreditNote(replay.id);

  try {
    const id = await db.transaction(async (tx) => {
      const balance = await lockInvoice(tx, input.invoiceId);
      const invoice = (await tx.orm.public.Invoice.where({ id: input.invoiceId }).first())!;
      const invoiceLines = await tx.orm.public.InvoiceLine.where({ invoiceId: invoice.id }).all();
      const credited = await creditedByLine(tx, invoice.id);

      const lines: Array<{ invoiceLineId: string; quantity: string } & LineAmounts> = input.lines.map((requested) => {
        const line = invoiceLines.find((item) => item.id === requested.invoiceLineId);
        if (!line) {
          throw new AppError("A credited line does not belong to this invoice.", { code: "INVOICE_LINE_NOT_FOUND", status: 400 });
        }
        const quantity = toPlainDecimalString(requested.quantity);
        const amounts = creditLineAmounts({
          quantity: dec(line.quantity),
          unitPrice: dec(line.unitPrice),
          discountPercent: line.discountPercent,
          taxPercent: line.taxPercent,
          grossAmount: cash(line.grossAmount),
          discountAmount: cash(line.discountAmount),
          taxAmount: cash(line.taxAmount),
          lineTotal: cash(line.lineTotal),
        }, credited.get(line.id) ?? NOTHING_CREDITED, quantity);
        if (!amounts) {
          const left = subtractDecimalStrings(dec(line.quantity), (credited.get(line.id) ?? NOTHING_CREDITED).quantity);
          throw new AppError(`Line ${line.lineNo} (${line.description}): only ${left} ${line.unit} can still be credited.`, { code: "CREDIT_EXCEEDS_INVOICED", status: 409 });
        }
        return { invoiceLineId: line.id, quantity, ...amounts };
      });

      const totals = sumAmounts(lines);
      const outstanding = outstandingAmount(balance.total, balance.credited, balance.received);
      if (compareMoney(totals.lineTotal, "0") <= 0) {
        throw new AppError("The credit amounts to zero.", { code: "CREDIT_ZERO", status: 400 });
      }
      if (compareMoney(totals.lineTotal, outstanding) > 0) {
        throw new AppError(`This credit (${totals.lineTotal}) is more than the invoice's outstanding balance (${outstanding}). Void receipts first; refunds are not supported yet.`, {
          code: "CREDIT_EXCEEDS_OUTSTANDING",
          status: 409,
        });
      }

      const creditNumber = await allocateDocumentNumber(tx, "CRN");
      const note = await tx.orm.public.CreditNote.create({
        creditNumber,
        invoiceId: invoice.id,
        customerId: invoice.customerId,
        creditDate: input.creditDate,
        reason: input.reason,
        subtotal: totals.grossAmount,
        discountTotal: totals.discountAmount,
        taxTotal: totals.taxAmount,
        totalAmount: totals.lineTotal,
        idempotencyKey: input.idempotencyKey,
        createdBy: actorId,
      });
      for (const line of lines) {
        await tx.orm.public.CreditNoteLine.create({ creditNoteId: note.id, ...line });
      }
      await postCreditNote(tx, note.id, actorId);
      await recordAuditEvent({
        actorId,
        action: "CREDIT_NOTE_ISSUED",
        entityType: "CreditNote",
        entityId: note.id,
        metadata: { creditNumber, invoiceId: invoice.id, total: totals.lineTotal },
      }, tx);
      return note.id;
    });
    return getCreditNote(id);
  } catch (error) {
    if (isUnique(error, "idempotencyKey")) {
      const original = await db.orm.public.CreditNote.where({ idempotencyKey: input.idempotencyKey }).first();
      if (original) return getCreditNote(original.id);
    }
    throw error;
  }
}

export async function getCreditNote(id: string) {
  if (!UUID.test(id)) throw new AppError("Credit note not found.", { code: "CREDIT_NOTE_NOT_FOUND", status: 404 });
  const note = await db.orm.public.CreditNote.where({ id }).first();
  if (!note) throw new AppError("Credit note not found.", { code: "CREDIT_NOTE_NOT_FOUND", status: 404 });
  const lines = await db.orm.public.CreditNoteLine.where({ creditNoteId: id }).all();
  const invoiceLines = await db.orm.public.InvoiceLine.where({ invoiceId: note.invoiceId }).all();
  const invoice = await db.orm.public.Invoice.where({ id: note.invoiceId }).first();
  const customer = await db.orm.public.Customer.where({ id: note.customerId }).first();
  return {
    ...note,
    subtotal: cash(note.subtotal),
    discountTotal: cash(note.discountTotal),
    taxTotal: cash(note.taxTotal),
    totalAmount: cash(note.totalAmount),
    invoiceNumber: invoice?.invoiceNumber ?? null,
    customerName: customer?.name ?? null,
    lines: lines
      .map((line) => {
        const source = invoiceLines.find((item) => item.id === line.invoiceLineId);
        return {
          ...line,
          lineNo: source?.lineNo ?? 0,
          description: source?.description ?? null,
          unit: source?.unit ?? null,
          unitPrice: source ? dec(source.unitPrice) : null,
          taxPercent: source?.taxPercent ?? null,
          quantity: dec(line.quantity),
          grossAmount: cash(line.grossAmount),
          discountAmount: cash(line.discountAmount),
          taxAmount: cash(line.taxAmount),
          lineTotal: cash(line.lineTotal),
        };
      })
      .sort((a, b) => a.lineNo - b.lineNo),
  };
}

/* Receipts                                                            */

export async function recordReceipt(input: ReceiptInput, actorId: string) {
  const replay = await db.orm.public.CustomerReceipt.where({ idempotencyKey: input.idempotencyKey }).first();
  if (replay) return getReceipt(replay.id);
  const amount = money(toPlainDecimalString(input.amount));

  try {
    const id = await db.transaction((tx) => insertReceipt(tx, input, amount, input.idempotencyKey, actorId));
    return getReceipt(id);
  } catch (error) {
    if (isUnique(error, "idempotencyKey")) {
      const original = await db.orm.public.CustomerReceipt.where({ idempotencyKey: input.idempotencyKey }).first();
      if (original) return getReceipt(original.id);
    }
    throw error;
  }
}

/* One receipt in a transaction: against an invoice (not above what it owes) or on account. */
async function insertReceipt(tx: Tx, input: Omit<ReceiptInput, "amount" | "idempotencyKey">, amount: string, idempotencyKey: string, actorId: string) {
      let invoice: { id: string; customerId: string } | null = null;
      let customerId = input.customerId || "";
      if (input.invoiceId) {
        const balance = await lockInvoice(tx, input.invoiceId);
        const outstanding = outstandingAmount(balance.total, balance.credited, balance.received);
        if (compareMoney(amount, outstanding) > 0) {
          throw new AppError(`Only ${outstanding} is outstanding on this invoice.`, { code: "RECEIPT_EXCEEDS_OUTSTANDING", status: 409, details: { outstanding } });
        }
        invoice = (await tx.orm.public.Invoice.where({ id: input.invoiceId }).first())!;
        if (customerId && customerId !== invoice.customerId) {
          throw new AppError("This invoice belongs to another customer.", { code: "RECEIPT_CUSTOMER_MISMATCH", status: 400 });
        }
        customerId = invoice.customerId;
      } else if (!(await tx.orm.public.Customer.where({ id: customerId }).first())) {
        throw new AppError("Customer not found.", { code: "CUSTOMER_NOT_FOUND", status: 400 });
      }
      const ledgerReference = !invoice && input.ledgerReference ? input.ledgerReference.trim() : "";
      if (ledgerReference) {
        // D-113: against an invoice of the previous customer ledger: not above what it still owes.
        await rows(tx, db.raw.sql`select id::text as id from erp_customers where id = ${customerId}::uuid for update`.returnsRow({ id: "pg/text@1" }).build());
        const owed = (await openDues(customerId)).filter((due) => (due.kind === "OLD" || due.kind === "MOULDING") && due.reference === ledgerReference)
          .reduce((sum, due) => addMoney(sum, cash(due.outstanding)), "0.00");
        if (compareMoney(owed, "0") <= 0) throw new AppError(`Nothing is outstanding on ${ledgerReference} in the customer ledger.`, { code: "RECEIPT_NOTHING_OUTSTANDING", status: 409 });
        if (compareMoney(amount, owed) > 0) {
          throw new AppError(`Only ${owed} is outstanding on ${ledgerReference}.`, { code: "RECEIPT_EXCEEDS_OUTSTANDING", status: 409, details: { outstanding: owed } });
        }
      }
      const receiptNumber = await allocateDocumentNumber(tx, "RCT");
      const receipt = await tx.orm.public.CustomerReceipt.create({
        receiptNumber,
        invoiceId: invoice?.id ?? null,
        ledgerReference: ledgerReference || null,
        customerId,
        receiptDate: input.receiptDate,
        method: input.method,
        reference: input.reference || null,
        amount,
        notes: input.notes || null,
        idempotencyKey,
        createdBy: actorId,
      });
      await postCustomerReceipt(tx, receipt.id, actorId);
      await recordAuditEvent({
        actorId,
        action: "RECEIPT_POSTED",
        entityType: "CustomerReceipt",
        entityId: receipt.id,
        metadata: { receiptNumber, invoiceId: invoice?.id ?? null, customerId, amount },
      }, tx);
      return receipt.id;
}

/*
 * One payment spread over the customer's invoices (D-113): each invoice
 * gets its own receipt for the amount put against it (not above what it
 * owes), and what is left of the payment goes on account (settling the
 * oldest dues first). All in one transaction, the same date, method and
 * reference on each; a repeat of the same request changes nothing.
 */
export async function recordReceiptBatch(input: ReceiptBatchInput, actorId: string) {
  const replay = await db.orm.public.CustomerReceipt.where({ idempotencyKey: `${input.idempotencyKey}:0` }).first();
  if (replay) return { receipts: await batchReceipts(input.idempotencyKey) };
  const total = money(toPlainDecimalString(input.amount));
  const lines = input.allocations.filter((line) => line.amount > 0);
  const ids = new Set(lines.map((line) => line.invoiceId || `old:${line.ledgerReference}`));
  if (ids.size !== lines.length) throw new AppError("Each invoice only once.", { code: "VALIDATION_FAILED", status: 400 });
  let allocated = "0.00";
  for (const line of lines) allocated = addMoney(allocated, money(toPlainDecimalString(line.amount)));
  if (compareMoney(allocated, total) > 0) {
    throw new AppError(`The invoices take ${allocated}, more than the ${total} received.`, { code: "RECEIPT_ALLOCATION_EXCEEDS", status: 400 });
  }
  const left = subtractMoney(total, allocated);
  const common = { customerId: input.customerId, receiptDate: input.receiptDate, method: input.method, reference: input.reference, notes: input.notes };
  try {
    await db.transaction(async (tx) => {
      let index = 0;
      for (const line of lines) {
        await insertReceipt(tx, { ...common, invoiceId: line.invoiceId || "", ledgerReference: line.invoiceId ? "" : line.ledgerReference }, money(toPlainDecimalString(line.amount)), `${input.idempotencyKey}:${index}`, actorId);
        index += 1;
      }
      if (compareMoney(left, "0") > 0) await insertReceipt(tx, { ...common, invoiceId: "" }, left, `${input.idempotencyKey}:${index}`, actorId);
    });
  } catch (error) {
    if (!isUnique(error, "idempotencyKey")) throw error;
  }
  return { receipts: await batchReceipts(input.idempotencyKey) };
}

async function batchReceipts(key: string) {
  const list = await rows<{ id: string }>(db.runtime(), db.raw.sql`
    select id::text as id from erp_customer_receipts where "idempotencyKey" like ${`${key}:%`} order by "createdAt", "receiptNumber"
  `.returnsRow({ id: "pg/text@1" }).build());
  return Promise.all(list.map((row) => getReceipt(row.id)));
}

export async function voidReceipt(id: string, reason: string, actorId: string) {
  if (!UUID.test(id)) throw new AppError("Receipt not found.", { code: "RECEIPT_NOT_FOUND", status: 404 });
  await db.transaction(async (tx) => {
    const updated = await rows<{ receiptNumber: string }>(tx, db.raw.sql`
      update erp_customer_receipts set status = 'VOIDED', "voidedBy" = ${actorId}::uuid, "voidedAt" = now(), "voidReason" = ${reason}
      where id = ${id}::uuid and status = 'POSTED'
      returning "receiptNumber"
    `.returnsRow({ receiptNumber: "pg/text@1" }).build());
    if (!updated.length) {
      const existing = await tx.orm.public.CustomerReceipt.where({ id }).first();
      if (!existing) throw new AppError("Receipt not found.", { code: "RECEIPT_NOT_FOUND", status: 404 });
      throw new AppError("This receipt is already voided.", { code: "RECEIPT_STATUS_CONFLICT", status: 409 });
    }
    await reverseCustomerReceipt(tx, id, reason, actorId);
    await recordAuditEvent({
      actorId,
      action: "RECEIPT_VOIDED",
      entityType: "CustomerReceipt",
      entityId: id,
      metadata: { receiptNumber: updated[0].receiptNumber, reason },
    }, tx);
  });
  return getReceipt(id);
}

export async function getReceipt(id: string) {
  if (!UUID.test(id)) throw new AppError("Receipt not found.", { code: "RECEIPT_NOT_FOUND", status: 404 });
  const receipt = await db.orm.public.CustomerReceipt.where({ id }).first();
  if (!receipt) throw new AppError("Receipt not found.", { code: "RECEIPT_NOT_FOUND", status: 404 });
  const invoice = receipt.invoiceId ? await db.orm.public.Invoice.where({ id: receipt.invoiceId }).first() : null;
  const customer = await db.orm.public.Customer.where({ id: receipt.customerId }).first();
  const users = await db.orm.public.User.where((user) => user.id.in([receipt.createdBy, receipt.voidedBy].filter(Boolean) as string[])).select("id", "name").all();
  return {
    ...receipt,
    amount: cash(receipt.amount),
    // D-113: a payment against an old ledger invoice shows that invoice's number.
    invoiceNumber: invoice?.invoiceNumber ?? receipt.ledgerReference ?? null,
    customerName: customer?.name ?? null,
    createdByName: users.find((user) => user.id === receipt.createdBy)?.name ?? null,
    voidedByName: users.find((user) => user.id === receipt.voidedBy)?.name ?? null,
  };
}

export async function listReceipts(filters: ReceiptQuery) {
  const pattern = `%${filters.search}%`;
  const result = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select r.id::text as id, r."receiptNumber", r."receiptDate", r.method, coalesce(r.reference, '') as reference,
      r.amount::text as amount, r.status, coalesce(i.id::text, '') as "invoiceId", coalesce(i."invoiceNumber", r."ledgerReference", 'On account') as "invoiceNumber", c.name as "customerName"
    from erp_customer_receipts r
    left join erp_invoices i on i.id = r."invoiceId"
    join erp_customers c on c.id = r."customerId"
    where (${filters.status} = '' or r.status = ${filters.status})
      and (${filters.customerId ?? ""} = '' or r."customerId"::text = ${filters.customerId ?? ""})
      and (${filters.search} = '' or r."receiptNumber" ilike ${pattern} or coalesce(i."invoiceNumber", '') ilike ${pattern}
        or c.name ilike ${pattern} or coalesce(r.reference, '') ilike ${pattern})
    order by r."createdAt" desc, r.id
    limit ${filters.pageSize + 1} offset ${(filters.page - 1) * filters.pageSize}
  `.returnsRow({
    id: "pg/text@1", receiptNumber: "pg/text@1", receiptDate: "pg/text@1", method: "pg/text@1", reference: "pg/text@1",
    amount: "pg/text@1", status: "pg/text@1", invoiceId: "pg/text@1", invoiceNumber: "pg/text@1", customerName: "pg/text@1",
  }).build());
  return {
    receipts: result.slice(0, filters.pageSize).map((row) => ({ ...row, amount: cash(row.amount) })),
    page: filters.page,
    pageSize: filters.pageSize,
    hasMore: result.length > filters.pageSize,
  };
}

/* Reading invoices                                                    */

export async function getInvoice(id: string, today = new Date().toISOString().slice(0, 10)) {
  if (!UUID.test(id)) invoiceNotFound();
  const invoice = await db.orm.public.Invoice.where({ id }).first();
  if (!invoice) invoiceNotFound();

  const [lines, notes, receipts, customer, order, shipment, balance, credited] = await Promise.all([
    db.orm.public.InvoiceLine.where({ invoiceId: id }).orderBy((line) => line.lineNo.asc()).all(),
    db.orm.public.CreditNote.where({ invoiceId: id }).orderBy((note) => note.createdAt.asc()).all(),
    db.orm.public.CustomerReceipt.where({ invoiceId: id }).orderBy((receipt) => receipt.createdAt.asc()).all(),
    db.orm.public.Customer.where({ id: invoice.customerId }).first(),
    db.orm.public.SalesOrder.where({ id: invoice.salesOrderId }).first(),
    invoice.shipmentId ? db.orm.public.Shipment.where({ id: invoice.shipmentId }).first() : null,
    balances(db.runtime(), id),
    creditedByLine(db.runtime(), id),
  ]);
  const products = lines.length
    ? await db.orm.public.Product.where((product) => product.id.in(lines.map((line) => line.productId).filter(Boolean) as string[])).all()
    : [];
  // Order-sheet details (finish, tape colour, size) printed on the AF7 sales tax invoice.
  const orderLineIds = lines.map((line) => line.salesOrderLineId).filter(Boolean) as string[];
  const orderLines = orderLineIds.length
    ? await db.orm.public.SalesOrderLine.where((line) => line.id.in(orderLineIds)).all()
    : [];
  const total = cash(invoice.totalAmount);
  // D-104: what is owed is what the customer ledger carries, less credits and payments.
  const outstanding = balance.inLedger ? outstandingAmount(balance.ledgerAmount, balance.credited, balance.received) : "0.00";

  return {
    ...invoice,
    subtotal: cash(invoice.subtotal),
    discountTotal: cash(invoice.discountTotal),
    taxTotal: cash(invoice.taxTotal),
    totalAmount: total,
    customerName: customer?.name ?? null,
    customerEmail: customer?.email ?? null,
    customerPhone: customer?.phone ?? null,
    customerAddress: customer?.address ?? null,
    customerContactPerson: customer?.contactPerson ?? null,
    customerNtn: customer?.ntn ?? null,
    customerStrn: customer?.strn ?? null,
    customerPo: order?.customerPo ?? null,
    salesOrderNumber: order?.orderNumber ?? null,
    shipmentNumber: shipment?.shipmentNumber ?? null,
    credited: balance.credited,
    received: balance.received,
    outstanding,
    // D-104: in the customer ledger, at what amount; out of date when the invoice was edited after.
    inLedger: balance.inLedger,
    ledgerAmount: balance.ledgerAmount,
    ledgerUpToDate: balance.inLedger && compareMoney(balance.ledgerAmount, total) === 0,
    paymentStatus: invoice.status === "ISSUED" && balance.inLedger ? paymentStatus(balance.ledgerAmount, balance.credited, balance.received) : null,
    daysOverdue: invoice.status === "ISSUED" && compareMoney(outstanding, "0") > 0 ? daysOverdue(invoice.dueDate, today) : 0,
    lines: lines.map((line) => ({
      ...line,
      sku: products.find((product) => product.id === line.productId)?.sku ?? null,
      finish: orderLines.find((item) => item.id === line.salesOrderLineId)?.finish ?? null,
      color: orderLines.find((item) => item.id === line.salesOrderLineId)?.tapeColor ?? null,
      size: orderLines.find((item) => item.id === line.salesOrderLineId)?.size ?? null,
      quantity: dec(line.quantity),
      unitPrice: dec(line.unitPrice),
      grossAmount: cash(line.grossAmount),
      discountAmount: cash(line.discountAmount),
      taxAmount: cash(line.taxAmount),
      lineTotal: cash(line.lineTotal),
      creditedQuantity: credited.get(line.id)?.quantity ?? "0",
    })),
    creditNotes: notes.map((note) => ({ id: note.id, creditNumber: note.creditNumber, creditDate: note.creditDate, reason: note.reason, totalAmount: cash(note.totalAmount) })),
    receipts: receipts.map((receipt) => ({
      id: receipt.id,
      receiptNumber: receipt.receiptNumber,
      receiptDate: receipt.receiptDate,
      method: receipt.method,
      reference: receipt.reference,
      amount: cash(receipt.amount),
      status: receipt.status,
      voidReason: receipt.voidReason,
    })),
  };
}

const INVOICE_COLUMNS = {
  id: "pg/text@1", invoiceNumber: "pg/text@1", invoiceType: "pg/text@1", invoiceDate: "pg/text@1", dueDate: "pg/text@1", status: "pg/text@1",
  totalAmount: "pg/text@1", credited: "pg/text@1", received: "pg/text@1", customerId: "pg/text@1", customerName: "pg/text@1",
  salesOrderNumber: "pg/text@1", shipmentNumber: "pg/text@1", source: "pg/text@1", inLedger: "pg/text@1", ledgerAmount: "pg/text@1",
} as const;

export async function listInvoices(filters: InvoiceQuery, today = new Date().toISOString().slice(0, 10)) {
  const pattern = `%${filters.search}%`;
  const result = await rows<Record<keyof typeof INVOICE_COLUMNS, string>>(db.runtime(), db.raw.sql`
    select * from (
      select i.id::text as id, i."invoiceNumber", i."invoiceType", i."invoiceDate", i."dueDate", i.status, i."totalAmount"::text as "totalAmount",
        coalesce(cn.total, 0)::text as credited, coalesce(r.total, 0)::text as received,
        i."customerId"::text as "customerId", c.name as "customerName", so."orderNumber" as "salesOrderNumber",
        s."shipmentNumber", i."createdAt",
        -- D-104: owed is what the customer ledger carries for the invoice, less credits and payments.
        coalesce(p.amount, 0) - coalesce(cn.total, 0) - coalesce(r.total, 0) as outstanding, 'ERP' as source,
        (coalesce(p.amount, 0) <> 0)::text as "inLedger", coalesce(p.amount, 0)::text as "ledgerAmount"
      from erp_invoices i
      left join (select je."sourceId" as id, sum(jl.debit - jl.credit) as amount from erp_journal_entries je join erp_journal_lines jl on jl."entryId" = je.id join erp_ledger_accounts la on la.id = jl."accountId" where je."sourceType" = 'Invoice' and la."systemKey" = 'AR' group by je."sourceId") p on p.id = i.id
      join erp_customers c on c.id = i."customerId"
      join erp_sales_orders so on so.id = i."salesOrderId"
      left join erp_shipments s on s.id = i."shipmentId"
      left join (select "invoiceId", sum("totalAmount") as total from erp_credit_notes group by "invoiceId") cn on cn."invoiceId" = i.id
      left join (select "invoiceId", sum(amount) as total from erp_customer_receipts where status = 'POSTED' group by "invoiceId") r on r."invoiceId" = i.id
      union all
      -- D-100: invoices made before the ERP (the archive), in the same sequence. Their payments are in the
      -- customer's khata, so they carry no balance here.
      select a.id::text, a.number, a.kind, a."documentDate", '', case when a.kind in ('SALES_TAX', 'NON_TAX') then 'ISSUED' else a.kind end,
        a."totalAmount"::text, '0', '0', coalesce(a."customerId"::text, ''), coalesce(c.name, a."customerName", ''), coalesce(a."customerPo", ''),
        '', a."createdAt", 0, 'ARCHIVE', 'false', '0'
      from erp_invoice_archive a left join erp_customers c on c.id = a."customerId"
      where ${filters.includeArchive} = 'true'
    ) x
    where (${filters.status} = '' or x.status = ${filters.status})
      -- D-107: injection moulding invoices (INJ-… archived) only under Injection moulding, and only they there.
      and ((x.source = 'ARCHIVE' and upper(x."invoiceNumber") like 'INJ-%') = (${filters.business} = 'MOULDING'))
      and (${filters.customerId ?? ""} = '' or x."customerId" = ${filters.customerId ?? ""})
      and (${filters.balance} = '' or (x.source = 'ERP' and x."inLedger" = 'true'))
      and (${filters.balance} <> 'open' or (x.status = 'ISSUED' and x.outstanding > 0))
      and (${filters.balance} <> 'overdue' or (x.status = 'ISSUED' and x.outstanding > 0 and x."dueDate" < ${today}))
      and (${filters.balance} <> 'paid' or (x.status = 'ISSUED' and x.outstanding <= 0))
      and (${filters.search} = '' or x."invoiceNumber" ilike ${pattern} or x."customerName" ilike ${pattern}
        or x."salesOrderNumber" ilike ${pattern} or x."shipmentNumber" ilike ${pattern})
    -- One sequence by date and number, before and after the ERP alike (D-100).
    order by x."invoiceDate" desc, x."invoiceNumber" desc, x.id
    limit ${filters.pageSize + 1} offset ${(filters.page - 1) * filters.pageSize}
  `.returnsRow(INVOICE_COLUMNS).build());

  return {
    invoices: result.slice(0, filters.pageSize).map((row) => {
      const total = cash(row.totalAmount);
      const credited = cash(row.credited);
      const received = cash(row.received);
      const inLedger = row.inLedger === "true";
      const outstanding = inLedger ? outstandingAmount(cash(row.ledgerAmount), credited, received) : "0.00";
      return {
        ...row,
        totalAmount: total,
        credited,
        received,
        outstanding,
        inLedger,
        ledgerUpToDate: inLedger && compareMoney(cash(row.ledgerAmount), total) === 0,
        paymentStatus: row.status === "ISSUED" && row.source === "ERP" && inLedger ? paymentStatus(cash(row.ledgerAmount), credited, received) : null,
        daysOverdue: row.status === "ISSUED" && row.source === "ERP" && compareMoney(outstanding, "0") > 0 ? daysOverdue(row.dueDate, today) : 0,
      };
    }),
    page: filters.page,
    pageSize: filters.pageSize,
    hasMore: result.length > filters.pageSize,
  };
}

/* Receivables                                                         */

/*
 * What each customer still owes, due by due (D-052, D-113): confirmed
 * invoices in the customer ledger (less their credit notes and payments),
 * the old balance and the previous ledger's invoice lines. A payment made
 * against an old ledger invoice (its number) settles that invoice first;
 * payments on account, the previous ledger's own credits and anything a
 * payment against an old invoice has over settle the oldest dues first.
 * customerId limits it to one customer.
 */
export type OpenDue = { customerId: string; customerName: string; kind: "INVOICE" | "OPENING" | "OLD" | "MOULDING"; invoiceId: string; reference: string; date: string; dueDate: string; outstanding: string };

export async function openDues(customerId = ""): Promise<OpenDue[]> {
  const dues = await rows<OpenDue>(db.runtime(), db.raw.sql`
    select i."customerId"::text as "customerId", c.name as "customerName", 'INVOICE' as kind, i.id::text as "invoiceId", i."invoiceNumber" as reference,
      i."invoiceDate" as date, i."dueDate",
      (p.amount - coalesce(cn.total, 0) - coalesce(r.total, 0))::text as outstanding
    from erp_invoices i
    join erp_customers c on c.id = i."customerId"
    -- D-104: only what the customer ledger carries.
    join (select je."sourceId" as id, sum(jl.debit - jl.credit) as amount from erp_journal_entries je join erp_journal_lines jl on jl."entryId" = je.id join erp_ledger_accounts la on la.id = jl."accountId" where je."sourceType" = 'Invoice' and la."systemKey" = 'AR' group by je."sourceId") p on p.id = i.id
    left join (select "invoiceId", sum("totalAmount") as total from erp_credit_notes group by "invoiceId") cn on cn."invoiceId" = i.id
    left join (select "invoiceId", sum(amount) as total from erp_customer_receipts where status = 'POSTED' group by "invoiceId") r on r."invoiceId" = i.id
    where i.status = 'ISSUED' and p.amount - coalesce(cn.total, 0) - coalesce(r.total, 0) > 0
      and (${customerId} = '' or i."customerId"::text = ${customerId})
    union all
    -- D-120: moulding invoices in the customer ledger, due after their payment terms.
    select o."customerId"::text, c.name, 'MOULDING', o.id::text, o."orderNumber", o."orderDate",
      to_char(o."orderDate"::date + o."paymentTermsDays", 'YYYY-MM-DD'), p.amount::text
    from erp_moulding_orders o join erp_customers c on c.id = o."customerId"
    join (select je."sourceId" as id, sum(jl.debit - jl.credit) as amount from erp_journal_entries je join erp_journal_lines jl on jl."entryId" = je.id join erp_ledger_accounts la on la.id = jl."accountId" where je."sourceType" = 'MouldingOrder' and la."systemKey" = 'AR' group by je."sourceId") p on p.id = o.id
    where p.amount > 0 and (${customerId} = '' or o."customerId"::text = ${customerId})
    union all
    select c.id::text, c.name, 'OPENING', '', '', coalesce(c."openingBalanceDate", '1900-01-01'), coalesce(c."openingBalanceDate", '1900-01-01'), c."openingBalance"::text
    from erp_customers c where c."openingBalance" > 0 and (${customerId} = '' or c.id::text = ${customerId})
    union all
    select c.id::text, c.name, 'OLD', '', coalesce(e.reference, ''), e."entryDate", e."entryDate", e.debit::text
    from erp_customer_ledger_entries e join erp_customers c on c.id = e."customerId"
    where e.debit > 0 and (${customerId} = '' or e."customerId"::text = ${customerId})
  `.returnsRow({ customerId: "pg/text@1", customerName: "pg/text@1", kind: "pg/text@1", invoiceId: "pg/text@1", reference: "pg/text@1", date: "pg/text@1", dueDate: "pg/text@1", outstanding: "pg/text@1" }).build());
  // Payments on account, the old ledger's credits (D-057), and payments against an old ledger invoice (D-113).
  const paid = await rows<{ customerId: string; reference: string; amount: string }>(db.runtime(), db.raw.sql`
    select "customerId", reference, sum(amount)::text as amount from (
      select "customerId"::text as "customerId", coalesce("ledgerReference", '') as reference, amount from erp_customer_receipts
      where status = 'POSTED' and "invoiceId" is null and (${customerId} = '' or "customerId"::text = ${customerId})
      union all
      select "customerId"::text, '', credit from erp_customer_ledger_entries where credit > 0 and (${customerId} = '' or "customerId"::text = ${customerId})
    ) paid group by "customerId", reference
  `.returnsRow({ customerId: "pg/text@1", reference: "pg/text@1", amount: "pg/text@1" }).build());
  const result: OpenDue[] = [];
  for (const id of new Set(dues.map((row) => row.customerId))) {
    const mine = dues.filter((row) => row.customerId === id).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    let pool = "0.00";
    for (const payment of paid.filter((row) => row.customerId === id)) {
      let left = cash(payment.amount);
      if (payment.reference) {
        // Against an old ledger invoice or a moulding invoice (D-120), by its number: that invoice first, oldest first.
        for (const due of mine.filter((row) => (row.kind === "OLD" || row.kind === "MOULDING") && row.reference === payment.reference)) {
          const take = compareMoney(left, due.outstanding) < 0 ? left : cash(due.outstanding);
          due.outstanding = subtractMoney(cash(due.outstanding), take);
          left = subtractMoney(left, take);
          if (compareMoney(left, "0") <= 0) break;
        }
      }
      pool = addMoney(pool, left);
    }
    result.push(...settleOldestFirst(mine.filter((row) => compareMoney(cash(row.outstanding), "0") > 0), pool));
  }
  return result;
}

export async function getReceivables(today = new Date().toISOString().slice(0, 10)) {
  const open = await openDues();

  const empty = () => Object.fromEntries(AGING_BUCKETS.map((bucket) => [bucket, "0.00"])) as Record<(typeof AGING_BUCKETS)[number], string>;
  const add = addMoney;
  const customers = new Map<string, { customerId: string; customerName: string; invoices: number; total: string; buckets: ReturnType<typeof empty> }>();
  const totals = { invoices: 0, total: "0.00", buckets: empty() };

  for (const row of open) {
    const bucket = agingBucket(row.dueDate, today);
    const amount = cash(row.outstanding);
    const entry = customers.get(row.customerId) ?? { customerId: row.customerId, customerName: row.customerName, invoices: 0, total: "0.00", buckets: empty() };
    entry.invoices += 1;
    entry.total = add(entry.total, amount);
    entry.buckets[bucket] = add(entry.buckets[bucket], amount);
    customers.set(row.customerId, entry);
    totals.invoices += 1;
    totals.total = add(totals.total, amount);
    totals.buckets[bucket] = add(totals.buckets[bucket], amount);
  }

  return {
    asOf: today,
    buckets: AGING_BUCKETS,
    totals,
    customers: [...customers.values()].sort((a, b) => compareMoney(b.total, a.total) || a.customerName.localeCompare(b.customerName)),
  };
}

/* Counts and amounts for the finance overview. */
export async function getFinanceSummary(today = new Date().toISOString().slice(0, 10)) {
  const receivables = await getReceivables(today);
  const [counts] = await rows<{ drafts: string; received30: string; issued30: string }>(db.runtime(), db.raw.sql`
    select
      (select count(*) from erp_invoices where status = 'DRAFT')::text as drafts,
      (select coalesce(sum(amount), 0) from erp_customer_receipts where status = 'POSTED' and "receiptDate" > ${addDays(today, -30)} and "receiptDate" <= ${today})::text as received30,
      (select coalesce(sum("totalAmount"), 0) from erp_invoices where status = 'ISSUED' and "invoiceDate" > ${addDays(today, -30)} and "invoiceDate" <= ${today})::text as issued30
  `.returnsRow({ drafts: "pg/text@1", received30: "pg/text@1", issued30: "pg/text@1" }).build());
  const overdue = AGING_BUCKETS.filter((bucket) => bucket !== "current")
    .reduce((sum, bucket) => addMoney(sum, receivables.totals.buckets[bucket]), "0.00");

  return {
    asOf: today,
    receivable: receivables.totals.total,
    overdue,
    openInvoices: receivables.totals.invoices,
    draftInvoices: Number(counts.drafts),
    receivedLast30Days: cash(counts.received30),
    invoicedLast30Days: cash(counts.issued30),
  };
}
