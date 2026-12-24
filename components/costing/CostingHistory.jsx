"use client";

/*
 * Costing history (D-060): every saved costing, quick or from an invoice,
 * with its value, material cost and profit, each printable again exactly
 * as it was calculated. No order or invoice is ever made from here.
 */

import Link from "next/link";
import { useEffect, useState } from "react";

import { apiRequest } from "@/lib/api/client";
import useCurrentUser from "@/lib/auth/useCurrentUser";
import useApiData from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";

const n = (value, digits = 2) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const day = (value) => (value ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");
const monthLabel = (month) => new Date(`${month}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
/* The first and last day of a month (YYYY-MM). */
const monthRange = (month) => {
  const [year, number] = month.split("-").map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
};
/* The month the From/To range covers exactly, if it is one whole month. */
const wholeMonth = ({ from, to }) => {
  if (!from || from.slice(8) !== "01") return "";
  const month = from.slice(0, 7);
  return monthRange(month).to === to ? month : "";
};
const margin = (row) => (Number(row.revenue) > 0 ? `${n((Number(row.profit) / Number(row.revenue)) * 100, 1)}%` : "—");

/* moulding (D-107): the injection moulding costings only, under Injection moulding. */
export default function CostingHistory({ moulding = false }) {
  const { can } = useCurrentUser();
  const [filters, setFilters] = useState({ search: "", source: "", business: moulding ? "MOULDING" : "", from: "", to: "", page: 1 });
  // The search is sent once typing pauses, not on every letter (D-080).
  const [searchText, setSearchText] = useState("");
  useEffect(() => {
    const value = searchText.trim().slice(0, 120);
    const timer = setTimeout(() => setFilters((current) => (current.search === value ? current : { ...current, search: value, page: 1 })), 400);
    return () => clearTimeout(timer);
  }, [searchText]);
  const [message, setMessage] = useState("");
  const [recalculating, setRecalculating] = useState(false);
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== "" && value !== null).map(([key, value]) => [key, String(value)]));
  const list = useApiData(`/api/costing/records?${query}`);
  const set = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value, page: 1 }));
  const month = wholeMonth(filters);
  const setMonth = (event) => {
    const value = event.target.value;
    setFilters((current) => ({ ...current, ...(value ? monthRange(value) : { from: "", to: "" }), page: 1 }));
  };

  async function remove(row) {
    if (!window.confirm(`Delete ${row.recordNumber}? Only this saved quick costing goes.`)) return;
    try {
      await apiRequest(`/api/costing/records/${row.id}`, { method: "DELETE" });
      setMessage(`${row.recordNumber} deleted.`);
      list.reload();
    } catch (cause) {
      setMessage(cause.message);
    }
  }

  /*
   * Re-costs the saved invoice costings in the From/To range (all of them when
   * no dates are set), each with the rates of its own month, a batch at a time.
   * A costing that cannot be read is listed and skipped; the rest carry on.
   */
  async function recalculate() {
    const { from, to } = filters;
    const scope = month ? `of ${monthLabel(month)}` : from || to ? `from ${from ? day(from) : "the start"} to ${to ? day(to) : "today"}` : "(all dates)";
    if (!window.confirm(`Recalculate the invoice costings ${scope}? Each uses its own month's Costing rates (or the general rates). Numbers, dates and customers stay; costs and profit are updated.`)) return;
    setRecalculating(true);
    setMessage("Recalculating… starting");
    const failed = [];
    let updated = 0;
    try {
      let offset = 0;
      for (;;) {
        // A batch that takes over 90 seconds is stopped and reported, never left hanging.
        const response = await apiRequest("/api/costing/records/recalculate", {
          method: "POST", body: JSON.stringify({ offset, limit: 10, from, to, business: filters.business }), signal: AbortSignal.timeout(90000),
        }).catch((cause) => {
          throw cause?.name === "TimeoutError" ? new Error(`no answer from the server after 90 seconds at ${offset}`) : cause;
        });
        const step = response.data ?? response;
        updated += step.recalculated ?? 0;
        failed.push(...(step.failed ?? []));
        offset = step.next;
        setMessage(`Recalculating… ${Math.min(offset, step.total)} of ${step.total}`);
        if (step.done) break;
      }
      setMessage(failed.length
        ? `${updated} invoice costings recalculated. ${failed.length} skipped (could not be read): ${failed.map((row) => `${row.recordNumber}${row.reference ? ` (${row.reference})` : ""}: ${row.reason}`).join("; ")}`
        : `${updated} invoice costings ${scope} recalculated.`);
      list.reload();
    } catch (cause) {
      setMessage(`Stopped: ${cause.message}. Press Recalculate again to finish; it is safe to repeat.`);
    } finally {
      setRecalculating(false);
    }
  }

  /* The date of a costing (D-083); an invoice costing moved into another month is costed with that month's rates. */
  const [editingDate, setEditingDate] = useState(null);
  async function saveDate(row, value) {
    if (!value || value === String(row.documentDate).slice(0, 10)) {
      setEditingDate(null);
      return;
    }
    try {
      await apiRequest(`/api/costing/records/${row.id}`, { method: "PATCH", body: JSON.stringify({ documentDate: value }) });
      const movedMonth = value.slice(0, 7) !== String(row.documentDate).slice(0, 7);
      setMessage(`${row.recordNumber}: date set to ${day(value)}.${movedMonth && row.source === "INVOICE" ? " Costed again with that month's rates." : ""}`);
      setEditingDate(null);
      list.reload();
    } catch (cause) {
      setMessage(cause.message);
    }
  }

  async function editCustomer(row) {
    const name = window.prompt(`Customer for ${row.recordNumber} (${row.reference || "no reference"}):`, row.customerName);
    if (name === null) return;
    try {
      await apiRequest(`/api/costing/records/${row.id}`, { method: "PATCH", body: JSON.stringify({ customerName: name }) });
      setMessage(`${row.recordNumber}: customer set to ${name.trim() || "(none)"}.`);
      list.reload();
    } catch (cause) {
      setMessage(cause.message);
    }
  }

  const data = list.data;
  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow">{moulding ? <Link href="/moulding/orders">Injection moulding</Link> : <Link href="/sales/orders">2. Orders</Link>}</p>
          <h1>{moulding ? "Moulding costing" : "Costing history"}</h1>
          <p>{moulding ? "Injection moulding invoices (INJ-…) costed at the tipping and tag string cost rates: value, cost and profit. Rates: Costing rates → Injection moulding." : "Every saved costing, from quick costing or an invoice. Print any of them again; no order or invoice is made."}</p>
        </div>
        <div className="inv-header__actions">
          {can("sales:update") && <button type="button" className="inv-link-button" disabled={recalculating} onClick={recalculate}>{recalculating ? "Recalculating…" : month ? `Recalculate ${monthLabel(month)}` : filters.from || filters.to ? "Recalculate these dates" : "Recalculate with current rates"}</button>}
          <a className="inv-link-button" href={`/api/costing/records/excel?${new URLSearchParams(Object.entries(filters).filter(([key, value]) => key !== "page" && value !== "").map(([key, value]) => [key, String(value)]))}`} download title="Every costing in this list (all pages), with its cost items">Download Excel</a>
          {moulding ? <Link className="inv-link-button" href="/moulding/cost-rates">Moulding cost rates</Link> : <Link className="inv-link-button" href="/sales/costing-rates">Costing rates</Link>}
          {!moulding && <Link className="inv-link-button inv-link-button--primary" href="/sales/quick-costing">New quick costing</Link>}
        </div>
      </header>

      {data && (
        <section className="inv-kpis" aria-label="Totals">
          <div className="inv-kpi"><span>Costings</span><strong>{n(data.totals.count, 0)}</strong><small>in this list</small></div>
          <div className="inv-kpi"><span>Value (before GST)</span><strong>{n(data.totals.revenue)}</strong><small>costed lines</small></div>
          <div className="inv-kpi"><span>Material cost</span><strong>{n(data.totals.materialCost)}</strong><small>{Number(data.totals.noValue) > 0 ? `of priced costings; ${data.totals.noValue} without prices left out` : "after scrap recovered"}</small></div>
          <div className={`inv-kpi ${Number(data.totals.profit) < 0 ? "inv-kpi--warning" : ""}`}><span>Profit</span><strong>{n(data.totals.profit)}</strong><small>{Number(data.totals.revenue) > 0 ? `${n((Number(data.totals.profit) / Number(data.totals.revenue)) * 100, 1)}% margin` : ""}</small></div>
        </section>
      )}

      <section className="inv-card">
        <div className="inv-dialog__grid" style={{ padding: 16 }}>
          <div className="inv-field"><label htmlFor="ch-search">Search</label><input id="ch-search" placeholder="Customer, invoice or costing no." maxLength={120} value={searchText} onChange={(event) => setSearchText(event.target.value)} /></div>
          <div className="inv-field"><label htmlFor="ch-source">Type</label>
            <select id="ch-source" value={filters.source} onChange={set("source")}><option value="">All</option><option value="INVOICE">From invoices</option><option value="QUICK">Quick costing</option></select>
          </div>
          <div className="inv-field"><label htmlFor="ch-month">Month</label><input id="ch-month" type="month" value={month} onChange={setMonth} /></div>
          <div className="inv-field"><label htmlFor="ch-from">From</label><input id="ch-from" type="date" value={filters.from} onChange={set("from")} /></div>
          <div className="inv-field"><label htmlFor="ch-to">To</label><input id="ch-to" type="date" value={filters.to} onChange={set("to")} /></div>
        </div>
        {message && <p className={`inv-state ${recalculating ? "" : "inv-state--note"}`} role="status">{message}</p>}
        {list.error ? <p className="inv-state inv-state--error" role="alert">{list.error}</p>
          : !data ? <p className="inv-state" role="status">Loading costings…</p>
            : data.records.length === 0 ? <p className="inv-state">No costings yet. Save one from Quick costing.</p>
              : (
                <div className="inv-table-wrap">
                  <table className="inv-table">
                    <thead><tr><th>Costing no.</th><th>Date</th><th>Type</th><th>Invoice / reference</th><th>Customer</th><th className="inv-num">Pieces</th><th className="inv-num">Value</th><th className="inv-num">Material cost</th><th className="inv-num">Profit</th><th className="inv-num">Margin</th><th /></tr></thead>
                    <tbody>
                      {data.records.map((row) => (
                        <tr key={row.id}>
                          <td data-label="Costing no."><Link href={`/print/costing/records/${row.id}`}>{row.recordNumber}</Link></td>
                          <td data-label="Date">
                            {editingDate?.id === row.id ? (
                              <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                                <input type="date" aria-label={`Date of ${row.recordNumber}`} value={editingDate.value} autoFocus
                                  onChange={(event) => setEditingDate({ id: row.id, value: event.target.value })}
                                  onKeyDown={(event) => { if (event.key === "Enter") saveDate(row, editingDate.value); if (event.key === "Escape") setEditingDate(null); }} />
                                <button type="button" className="inv-link-button" onClick={() => saveDate(row, editingDate.value)}>Save</button>
                                <button type="button" className="inv-link-button" onClick={() => setEditingDate(null)}>Cancel</button>
                              </span>
                            ) : (
                              <>{day(row.documentDate)}{can("sales:update") && <> <button type="button" className="inv-link-button" onClick={() => setEditingDate({ id: row.id, value: String(row.documentDate).slice(0, 10) })}>Edit</button></>}</>
                            )}
                          </td>
                          <td data-label="Type">{row.source === "INVOICE" ? "Invoice" : "Quick"}</td>
                          <td data-label="Reference">{row.reference || "—"}</td>
                          <td data-label="Customer">{row.customerName || <span title="No customer name on the invoice">—</span>}{can("sales:update") && <> <button type="button" className="inv-link-button" onClick={() => editCustomer(row)}>{row.customerName ? "Edit" : "Add"}</button></>}</td>
                          <td data-label="Pieces" className="inv-num">{n(row.pieces, 0)}</td>
                          <td data-label="Value" className="inv-num">{n(row.revenue)}{Number(row.notCostedRevenue) > 0 ? <small title="Lines not costed (tape, sliders…)"> +{n(row.notCostedRevenue)}</small> : null}</td>
                          <td data-label="Material cost" className="inv-num">{n(row.materialCost)}</td>
                          <td data-label="Profit" className="inv-num">{Number(row.revenue) > 0 ? <span style={Number(row.profit) < 0 ? { color: "#b42318" } : undefined}>{n(row.profit)}</span> : <small title="Order sheet or no prices on the invoice: no value">no prices</small>}</td>
                          <td data-label="Margin" className="inv-num">{margin(row)}</td>
                          <td>
                            <Link className="inv-link-button" href={`/print/costing/records/${row.id}`}>Print</Link>
                            <a className="inv-link-button" href={`/api/costing/records/${row.id}/excel`} download title={`Download ${row.recordNumber} as Excel`}>Excel</a>
                            {row.source === "QUICK" && can("sales:update") && <button type="button" className="inv-link-button" onClick={() => remove(row)}>Delete</button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
        {data && (data.page > 1 || data.hasMore) && (
          <div className="inv-dialog__actions" style={{ padding: 12 }}>
            {data.page > 1 && <button type="button" className="inv-link-button" onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}>Previous</button>}
            {data.hasMore && <button type="button" className="inv-link-button" onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}>Next</button>}
          </div>
        )}
      </section>
    </main>
  );
}
