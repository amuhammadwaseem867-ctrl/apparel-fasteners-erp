"use client";

/*
 * Injection moulding cost rates (D-107): tipping and tag string cost per
 * piece, used by Moulding costing. Kept apart from the zipper costing rates.
 */

import Link from "next/link";
import { useState } from "react";

import Button from "@/components/ui/Button";
import { apiRequest } from "@/lib/api/client";
import useCurrentUser from "@/lib/auth/useCurrentUser";
import useApiData from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";

function RatesForm({ initial, editable, onSaved }) {
  const [rows, setRows] = useState(initial.rates);
  const [notCosted, setNotCosted] = useState(initial.notCosted ?? "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const setRow = (index, key) => (event) => setRows((current) => current.map((row, at) => (at === index ? { ...row, [key]: event.target.value } : row)));

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    try {
      const body = { rates: rows.map((row) => ({ code: String(row.code ?? ""), name: String(row.name ?? ""), names: String(row.names ?? ""), costPerPc: Number(row.costPerPc) })), notCosted };
      await apiRequest("/api/moulding/cost-rates", { method: "PUT", body: JSON.stringify(body) });
      setMessage("Saved. New moulding costings use these rates; saved ones change when recalculated in Costing history.");
      onSaved();
    } catch (cause) {
      setMessage(cause.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save}>
      <section className="inv-card">
        <p className="inv-field__hint" style={{ padding: "12px 16px 0" }}>Cost per piece. A tipping or tag string line is costed at the rate one of whose names is in its item name; the longest name found wins (&quot;round tag string&quot; before &quot;tag string&quot;). Lines with a &quot;not costed&quot; name are left out.</p>
        <div className="inv-table-wrap">
          <table className="inv-table">
            <thead><tr><th>Item ID</th><th>Item</th><th>Names on invoices (comma separated)</th><th className="inv-num">Cost per pc (PKR)</th>{editable && <th />}</tr></thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  <td data-label="Item ID"><input aria-label="Item ID" style={{ width: 120 }} disabled={!editable} value={row.code} onChange={setRow(index, "code")} /></td>
                  <td data-label="Item"><input aria-label="Item" required disabled={!editable} value={row.name} onChange={setRow(index, "name")} /></td>
                  <td data-label="Names"><input aria-label={`Names for ${row.name}`} style={{ width: "100%", minWidth: 260 }} disabled={!editable} value={row.names} onChange={setRow(index, "names")} /></td>
                  <td data-label="Cost per pc" className="inv-num"><input aria-label={`Cost per pc ${row.name}`} type="number" step="any" min="0" required disabled={!editable} style={{ width: 100 }} value={row.costPerPc} onChange={setRow(index, "costPerPc")} /></td>
                  {editable && <td><button type="button" className="inv-link-button" onClick={() => setRows((current) => current.filter((_, at) => at !== index))}>Remove</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {editable && <div style={{ padding: "0 16px" }}><button type="button" className="inv-link-button" onClick={() => setRows((current) => [...current, { code: "", name: "", names: "", costPerPc: 0 }])}>Add rate</button></div>}
        <div className="inv-field" style={{ padding: 16 }}>
          <label htmlFor="mcr-not">Not costed (names, comma separated)</label>
          <input id="mcr-not" disabled={!editable} value={notCosted} onChange={(event) => setNotCosted(event.target.value)} />
        </div>
      </section>
      {message && <p className="inv-state inv-state--note" role="status">{message}</p>}
      {editable && <div className="inv-dialog__actions"><Button type="submit" variant="primary" loading={saving}>Save cost rates</Button></div>}
    </form>
  );
}

export default function MouldingCostRatesPage() {
  const { can } = useCurrentUser();
  const rates = useApiData("/api/moulding/cost-rates");
  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow"><Link href="/moulding/orders">Injection moulding</Link></p>
          <h1>Moulding cost rates</h1>
          <p>Tipping and tag string cost per piece{rates.data && !rates.data.configured ? " (from the owner's sheet; not saved yet)" : ""}.</p>
        </div>
        <div className="inv-header__actions"><Link className="inv-link-button" href="/moulding/costing">Moulding costing</Link></div>
      </header>
      {rates.error ? <p className="inv-state inv-state--error" role="alert">{rates.error}</p>
        : !rates.data ? <p className="inv-state" role="status">Loading…</p>
          : <RatesForm key={JSON.stringify(rates.data)} initial={rates.data} editable={can("sales:update")} onSaved={rates.reload} />}
    </main>
  );
}
