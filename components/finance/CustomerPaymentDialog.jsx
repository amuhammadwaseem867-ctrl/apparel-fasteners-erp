"use client";

import { useState } from "react";

import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import { RECEIPT_METHOD_LABELS, formatAmount, newKey, today } from "@/components/finance/financeUi";
import { apiRequest } from "@/lib/api/client";

/*
 * A payment from a customer (D-052): on account (it settles the oldest dues
 * first), or against invoices (D-113): every open invoice is listed, the ERP's
 * and the previous ledger's (by number), oldest first, with what it owes; put an amount against any of them (Full, or
 * "Fill oldest first" from the amount received). Each invoice gets its own
 * receipt; what is left of the payment goes on account.
 */
const RADIO_LABEL = { display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 600, cursor: "pointer" };
const RADIO = { width: 16, height: 16, minHeight: 0, margin: 0, padding: 0, flex: "none" };
const cents = (value) => Math.round(Number(value || 0) * 100);
const fromCents = (value) => (value / 100).toFixed(2);
const day = (value) => (value ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export default function CustomerPaymentDialog({ customer, invoices, oldInvoices = [], balance, onClose, onDone }) {
  const open = [
    ...invoices
      .filter((invoice) => invoice.status === "ISSUED" && Number(invoice.outstanding) > 0)
      .map((invoice) => ({ ...invoice, id: invoice.id, old: false })),
    // The previous ledger's invoices (D-113): no invoice record, paid against by number.
    ...oldInvoices
      .filter((invoice) => Number(invoice.outstanding) > 0)
      .map((invoice) => ({ id: `old:${invoice.reference}`, invoiceNumber: invoice.reference, invoiceDate: invoice.date, dueDate: "", outstanding: invoice.outstanding, old: true, moulding: Boolean(invoice.moulding) })),
  ].sort((a, b) => String(a.invoiceDate).localeCompare(String(b.invoiceDate)) || String(a.invoiceNumber).localeCompare(String(b.invoiceNumber)));
  const [mode, setMode] = useState(open.length ? "invoices" : "account");
  const [values, setValues] = useState({ receiptDate: today(), method: "BANK_TRANSFER", reference: "", amount: "", notes: "" });
  const [allocations, setAllocations] = useState({});
  const [key] = useState(newKey);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (field) => (event) => setValues((current) => ({ ...current, [field]: event.target.value }));
  const setAllocation = (id, value) => setAllocations((current) => ({ ...current, [id]: value }));

  const allocated = open.reduce((sum, invoice) => sum + cents(allocations[invoice.id]), 0);
  const received = cents(values.amount);
  const left = received - allocated;
  const over = open.find((invoice) => cents(allocations[invoice.id]) > cents(invoice.outstanding));

  /* Puts the amount received against the oldest invoices first. */
  function fillOldestFirst() {
    let rest = received;
    const next = {};
    for (const invoice of open) {
      const take = Math.min(rest, cents(invoice.outstanding));
      next[invoice.id] = take > 0 ? fromCents(take) : "";
      rest -= Math.max(take, 0);
    }
    setAllocations(next);
  }

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      if (mode === "account") {
        await apiRequest("/api/finance/receipts", {
          method: "POST",
          body: JSON.stringify({ ...values, idempotencyKey: key, customerId: customer.id, amount: Number(values.amount) }),
        });
      } else {
        await apiRequest("/api/finance/receipts/batch", {
          method: "POST",
          body: JSON.stringify({
            ...values,
            idempotencyKey: key,
            customerId: customer.id,
            amount: Number(values.amount),
            allocations: open.filter((invoice) => cents(allocations[invoice.id]) > 0).map((invoice) => (invoice.old
              ? { ledgerReference: invoice.invoiceNumber, amount: Number(allocations[invoice.id]) }
              : { invoiceId: invoice.id, amount: Number(allocations[invoice.id]) })),
          }),
        });
      }
      onDone();
    } catch (cause) {
      setError(cause.message);
      setSaving(false);
    }
  }

  const invalid = !(received > 0) || (mode === "invoices" && (left < 0 || Boolean(over)));

  return (
    <Modal open onClose={saving ? undefined : onClose} title={`Receive payment from ${customer.name}`}
      description={`Balance due ${formatAmount(balance)}. Installments of any amount are fine.`} size="large">
      <form className="inv-dialog" onSubmit={submit}>
        <fieldset className="inv-field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend>Record the payment</legend>
          <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
            <label style={RADIO_LABEL}><input type="radio" style={RADIO} name="cp-mode" value="invoices" checked={mode === "invoices"} disabled={!open.length} onChange={() => setMode("invoices")} /> Against invoices{open.length ? ` (${open.length} open)` : " (none open)"}</label>
            <label style={RADIO_LABEL}><input type="radio" style={RADIO} name="cp-mode" value="account" checked={mode === "account"} onChange={() => setMode("account")} /> On account (settles the oldest dues first)</label>
          </div>
        </fieldset>

        <div className="inv-dialog__grid">
          <div className="inv-field"><label htmlFor="cp-amount">Amount received *</label><input id="cp-amount" type="number" step="0.01" min="0.01" required value={values.amount} onChange={set("amount")} /></div>
          <div className="inv-field"><label htmlFor="cp-date">Date *</label><input id="cp-date" type="date" required value={values.receiptDate} onChange={set("receiptDate")} /></div>
          <div className="inv-field">
            <label htmlFor="cp-method">Method *</label>
            <select id="cp-method" value={values.method} onChange={set("method")}>
              {Object.entries(RECEIPT_METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div className="inv-field"><label htmlFor="cp-ref">Reference</label><input id="cp-ref" maxLength={120} placeholder="Cheque / transaction no." value={values.reference} onChange={set("reference")} /></div>
        </div>

        {mode === "invoices" && (
          <div className="inv-field">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <span><strong>Open invoices</strong> (oldest first)</span>
              <button type="button" className="inv-link-button" disabled={!(received > 0)} onClick={fillOldestFirst}>Fill oldest first</button>
            </div>
            <div className="inv-table-wrap" style={{ maxHeight: 320, overflow: "auto" }}>
              <table className="inv-table">
                <thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th className="inv-num">Owes</th><th className="inv-num">Receive now</th><th /></tr></thead>
                <tbody>
                  {open.map((invoice) => {
                    const tooMuch = cents(allocations[invoice.id]) > cents(invoice.outstanding);
                    return (
                      <tr key={invoice.id}>
                        <td data-label="Invoice"><strong>{invoice.invoiceNumber}</strong>{invoice.old && <small> · {invoice.moulding ? "moulding" : "previous ledger"}</small>}</td>
                        <td data-label="Date">{day(invoice.invoiceDate)}</td>
                        <td data-label="Due">{day(invoice.dueDate)}</td>
                        <td data-label="Owes" className="inv-num">{formatAmount(invoice.outstanding)}</td>
                        <td data-label="Receive now" className="inv-num">
                          <input aria-label={`Receive against ${invoice.invoiceNumber}`} type="number" step="0.01" min="0" max={invoice.outstanding} style={{ width: 130 }}
                            value={allocations[invoice.id] ?? ""} onChange={(event) => setAllocation(invoice.id, event.target.value)} />
                          {tooMuch && <small className="inv-neg">More than it owes</small>}
                        </td>
                        <td><button type="button" className="inv-link-button" onClick={() => setAllocation(invoice.id, invoice.outstanding)}>Full</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className={left < 0 ? "inv-dialog__error" : "inv-field__hint"} role="status">
              Against invoices {formatAmount(fromCents(allocated))} of {formatAmount(fromCents(received))} received.{" "}
              {left > 0 ? `${formatAmount(fromCents(left))} goes on account (settles the oldest dues first).` : left < 0 ? `That is ${formatAmount(fromCents(-left))} more than received.` : ""}
            </p>
          </div>
        )}

        <div className="inv-field"><label htmlFor="cp-notes">Notes</label><textarea id="cp-notes" rows={2} maxLength={1000} value={values.notes} onChange={set("notes")} /></div>
        {error && <p className="inv-dialog__error" role="alert">{error}</p>}
        <div className="inv-dialog__actions">
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={invalid}>Save payment</Button>
        </div>
      </form>
    </Modal>
  );
}
