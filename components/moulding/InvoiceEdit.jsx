"use client";

/*
 * Edit a moulding invoice (D-117): an INJ-… invoice or proforma of the
 * Moulding invoices list. Type, date, customer and their details, PO,
 * notes and the lines; each amount is quantity x rate and a sales tax
 * invoice adds 18%. The number stays. Saving works its costing out again.
 */

import Link from "next/link";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";

import Button from "@/components/ui/Button";
import { apiRequest } from "@/lib/api/client";
import { formatAmount } from "@/lib/formatters/formatters";
import useApiData from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";

const KINDS = [["SALES_TAX", "Sales tax invoice (GST 18%)"], ["NON_TAX", "Non sales tax invoice"], ["PROFORMA", "Proforma invoice"]];
const cents = (value) => Math.round(Number(value || 0) * 100);
const blank = () => ({ description: "", tapeColor: "", finish: "", size: "", unit: "Pcs", quantity: "", rate: "" });

function Form({ doc }) {
  const [header, setHeader] = useState({
    kind: KINDS.some(([value]) => value === doc.kind) ? doc.kind : "PROFORMA",
    date: String(doc.documentDate ?? "").slice(0, 10), customerName: doc.customerName ?? "", customerPo: doc.customerPo ?? "",
    customerAddress: doc.customerAddress ?? "", customerPhone: doc.customerPhone ?? "", customerContact: doc.customerContact ?? "",
    customerNtn: doc.customerNtn ?? "", customerStrn: doc.customerStrn ?? "", notes: doc.notes ?? "",
  });
  const [lines, setLines] = useState(doc.lines.map((line) => ({
    description: line.description ?? "", tapeColor: line.tapeColor ?? "", finish: line.finish ?? "", size: line.size ?? "", unit: line.unit || "Pcs",
    quantity: line.quantity ?? "", rate: line.rate ?? "",
  })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (key) => (event) => setHeader((current) => ({ ...current, [key]: event.target.value }));
  const setLine = (index, key) => (event) => setLines((current) => current.map((line, at) => (at === index ? { ...line, [key]: event.target.value } : line)));

  const amounts = lines.map((line) => (line.rate === "" ? 0 : Math.round(Number(line.quantity || 0) * Number(line.rate) * 100)));
  const subtotal = amounts.reduce((sum, value) => sum + value, 0);
  const tax = header.kind === "SALES_TAX" ? Math.round(subtotal * 0.18) : 0;

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await apiRequest(`/api/finance/invoice-archive/${doc.id}`, {
        method: "PUT",
        body: JSON.stringify({
          ...header,
          lines: lines.map((line) => ({ ...line, quantity: Number(line.quantity), rate: line.rate === "" ? null : Number(line.rate) })),
        }),
      });
      // A full load, so the list shows the saved invoice rather than the copy kept in memory.
      window.location.assign(new URL("/moulding/invoices", window.location.origin).toString());
    } catch (cause) {
      setError(cause.message);
      setSaving(false);
    }
  }

  const field = (key, label, props = {}) => (
    <div className="inv-field"><label htmlFor={`mie-${key}`}>{label}</label><input id={`mie-${key}`} value={header[key]} onChange={set(key)} {...props} /></div>
  );

  return (
    <form onSubmit={save}>
      <section className="inv-card">
        <div className="inv-dialog__grid" style={{ padding: 16 }}>
          <div className="inv-field"><label htmlFor="mie-kind">Type *</label>
            <select id="mie-kind" value={header.kind} onChange={set("kind")}>{KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          </div>
          {field("date", "Date *", { type: "date", required: true })}
          {field("customerName", "Customer *", { required: true, maxLength: 160 })}
          {field("customerPo", "Customer PO #", { maxLength: 80 })}
          {field("customerAddress", "Address", { maxLength: 300 })}
          {field("customerContact", "Contact person", { maxLength: 120 })}
          {field("customerPhone", "Contact #", { maxLength: 80 })}
          {field("customerNtn", "Customer NTN #", { maxLength: 60 })}
          {field("customerStrn", "Customer STRN #", { maxLength: 60 })}
        </div>
      </section>

      <section className="inv-card">
        <div className="inv-card__header">
          <h2>Lines</h2>
          <button type="button" className="inv-link-button" onClick={() => setLines((current) => [...current, blank()])}><Plus size={14} /> Add line</button>
        </div>
        <div className="inv-table-wrap">
          <table className="inv-table">
            <thead><tr><th>#</th><th>Description *</th><th>Colour</th><th>Size</th><th>Unit</th><th className="inv-num">Quantity *</th><th className="inv-num">Rate</th><th className="inv-num">Amount</th><th /></tr></thead>
            <tbody>
              {lines.map((line, index) => (
                <tr key={index}>
                  <td data-label="#">{index + 1}</td>
                  <td data-label="Description"><input aria-label={`Description ${index + 1}`} required maxLength={300} style={{ minWidth: 220 }} value={line.description} onChange={setLine(index, "description")} /></td>
                  <td data-label="Colour"><input aria-label={`Colour ${index + 1}`} maxLength={120} style={{ width: 100 }} value={line.tapeColor} onChange={setLine(index, "tapeColor")} /></td>
                  <td data-label="Size"><input aria-label={`Size ${index + 1}`} maxLength={60} style={{ width: 90 }} value={line.size} onChange={setLine(index, "size")} /></td>
                  <td data-label="Unit"><input aria-label={`Unit ${index + 1}`} required maxLength={20} style={{ width: 70 }} value={line.unit} onChange={setLine(index, "unit")} /></td>
                  <td data-label="Quantity" className="inv-num"><input aria-label={`Quantity ${index + 1}`} type="number" step="any" min="0.001" required style={{ width: 110 }} value={line.quantity} onChange={setLine(index, "quantity")} /></td>
                  <td data-label="Rate" className="inv-num"><input aria-label={`Rate ${index + 1}`} type="number" step="any" min="0" style={{ width: 100 }} value={line.rate} onChange={setLine(index, "rate")} /></td>
                  <td data-label="Amount" className="inv-num">{line.rate === "" ? "—" : formatAmount(amounts[index] / 100)}</td>
                  <td>{lines.length > 1 && <button type="button" className="inv-link-button" aria-label={`Remove line ${index + 1}`} onClick={() => setLines((current) => current.filter((_, at) => at !== index))}><Trash2 size={14} /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <table className="af7-totals os-totals">
          <tbody>
            <tr><th>Amount</th><td>{formatAmount(subtotal / 100)}</td></tr>
            <tr><th>{header.kind === "SALES_TAX" ? "Sales tax 18%" : "Sales tax"}</th><td>{header.kind === "SALES_TAX" ? formatAmount(tax / 100) : "None"}</td></tr>
            <tr><th>Total</th><td>{formatAmount((subtotal + tax) / 100)}</td></tr>
          </tbody>
        </table>
        <div className="inv-field" style={{ padding: 16 }}><label htmlFor="mie-notes">Notes</label><textarea id="mie-notes" rows={2} maxLength={1000} value={header.notes} onChange={set("notes")} /></div>
      </section>

      {error && <p className="inv-dialog__error" role="alert">{error}</p>}
      <div className="inv-dialog__actions">
        <Link className="inv-link-button" href="/moulding/invoices">Cancel</Link>
        <Button type="submit" variant="primary" loading={saving}>Save invoice</Button>
      </div>
    </form>
  );
}

export default function MouldingInvoiceEdit({ id }) {
  const doc = useApiData(`/api/finance/invoice-archive/${encodeURIComponent(id)}`);
  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow"><Link href="/moulding/invoices">Injection moulding · Moulding invoices</Link></p>
          <h1>Edit {doc.data?.number ?? "invoice"}</h1>
          <p>Change the date, customer, PO or lines. The invoice number stays; its costing is worked out again when you save.</p>
        </div>
      </header>
      {doc.error ? <p className="inv-dialog__error" role="alert">{doc.error}</p>
        : !doc.data ? <p className="inv-state" role="status">Loading…</p>
          : <Form doc={doc.data} />}
    </main>
  );
}
