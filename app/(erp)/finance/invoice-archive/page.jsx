"use client";

/*
 * Invoice archive (D-090): invoices, proformas and order sheets from before
 * the ERP (Aug-Dec 2026), as written on the documents. A record only: they
 * are not ERP invoices and do not change any customer balance.
 */

import Link from "next/link";
import { useState } from "react";

import InvoiceTabs from "@/components/finance/InvoiceTabs";
import { apiRequest } from "@/lib/api/client";
import useCurrentUser from "@/lib/auth/useCurrentUser";
import useApiData, { toQuery } from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";

const KIND_LABELS = { SALES_TAX: "Sales tax invoice", NON_TAX: "Non sales tax", PROFORMA: "Proforma", ORDER_SHEET: "Order sheet" };
const n = (value) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (value) => (value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");

export default function InvoiceArchivePage() {
  const { can } = useCurrentUser();
  const [filters, setFilters] = useState({ search: "", kind: "", from: "", to: "", page: 1 });
  const [message, setMessage] = useState("");
  const list = useApiData(`/api/finance/invoice-archive${toQuery(filters)}`);
  const set = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value, page: 1 }));
  const data = list.data;

  async function editCustomer(row) {
    const name = window.prompt(`Customer for ${row.number}:`, row.customerName);
    if (name === null) return;
    try {
      await apiRequest(`/api/finance/invoice-archive/${row.id}`, { method: "PATCH", body: JSON.stringify({ customerName: name }) });
      setMessage(`${row.number}: customer set to ${name.trim() || "(none)"}.`);
      list.reload();
    } catch (cause) {
      setMessage(cause.message);
    }
  }

  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow"><Link href="/finance/invoices">1. Invoices</Link></p>
          <h1>Invoices before the ERP</h1>
          <p>Invoices, proformas and order sheets of Aug–Dec 2026, as written on the documents. Their amounts are in each customer&apos;s khata, whose invoice lines open these documents (D-092).</p>
        </div>
      </header>

      <InvoiceTabs active="before" />

      {data && (
        <section className="inv-kpis" aria-label="Totals">
          <div className="inv-kpi"><span>Documents</span><strong>{Number(data.totals.count).toLocaleString()}</strong><small>in this list</small></div>
          <div className="inv-kpi"><span>Amount before GST</span><strong>{n(data.totals.subtotal)}</strong><small>PKR</small></div>
          <div className="inv-kpi"><span>GST</span><strong>{n(data.totals.taxTotal)}</strong><small>PKR</small></div>
          <div className="inv-kpi"><span>Total with GST</span><strong>{n(data.totals.totalAmount)}</strong><small>{Number(data.totals.usd) ? `PKR; ${data.totals.usd} in USD not added` : "PKR"}</small></div>
        </section>
      )}
      {message && <p className="inv-dialog__success" role="status">{message}</p>}

      <section className="inv-card">
        <div className="inv-dialog__grid" style={{ padding: 16 }}>
          <div className="inv-field"><label htmlFor="ia-search">Search</label><input id="ia-search" placeholder="Number, customer or PO" value={filters.search} onChange={set("search")} /></div>
          <div className="inv-field"><label htmlFor="ia-kind">Type</label>
            <select id="ia-kind" value={filters.kind} onChange={set("kind")}><option value="">All</option>{Object.entries(KIND_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          </div>
          <div className="inv-field"><label htmlFor="ia-from">From</label><input id="ia-from" type="date" value={filters.from} onChange={set("from")} /></div>
          <div className="inv-field"><label htmlFor="ia-to">To</label><input id="ia-to" type="date" value={filters.to} onChange={set("to")} /></div>
        </div>
        {list.error ? <p className="inv-state inv-state--error" role="alert">{list.error}</p>
          : !data ? <p className="inv-state" role="status">Loading…</p>
            : data.invoices.length === 0 ? <p className="inv-state">No archived documents match.</p>
              : (
                <div className="inv-table-wrap">
                  <table className="inv-table">
                    <thead><tr><th>Number</th><th>Date</th><th>Type</th><th>Customer</th><th className="inv-num">Lines</th><th className="inv-num">Before GST</th><th className="inv-num">GST</th><th className="inv-num">Total</th><th /></tr></thead>
                    <tbody>
                      {data.invoices.map((row) => (
                        <tr key={row.id}>
                          <td data-label="Number"><Link href={`/print/invoice-archive/${row.id}`}><strong>{row.number}</strong></Link>{row.customerPo && <small> · PO {row.customerPo}</small>}</td>
                          <td data-label="Date">{day(row.documentDate)}</td>
                          <td data-label="Type">{KIND_LABELS[row.kind] ?? row.kind}</td>
                          <td data-label="Customer">
                            {row.customerId ? <Link href={`/sales/customers/${row.customerId}`}>{row.customerName}</Link> : (row.customerName || "—")}
                            {can("finance:create") && <> <button type="button" className="inv-link-button" onClick={() => editCustomer(row)}>{row.customerName ? "Edit" : "Add"}</button></>}
                          </td>
                          <td data-label="Lines" className="inv-num">{row.lines}</td>
                          <td data-label="Before GST" className="inv-num">{row.currency === "USD" ? `$ ${n(row.subtotal)}` : n(row.subtotal)}</td>
                          <td data-label="GST" className="inv-num">{Number(row.taxTotal) ? n(row.taxTotal) : "—"}</td>
                          <td data-label="Total" className="inv-num">{row.currency === "USD" ? `$ ${n(row.totalAmount)}` : n(row.totalAmount)}</td>
                          <td><Link className="inv-link-button" href={`/print/invoice-archive/${row.id}`}>Print</Link></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
        {(data?.hasMore || filters.page > 1) && (
          <div className="inv-pager" style={{ padding: 16 }}>
            <button type="button" className="inv-link-button" disabled={filters.page <= 1} onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}>Previous</button>
            <span>Page {filters.page}</span>
            <button type="button" className="inv-link-button" disabled={!data?.hasMore} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}>Next</button>
          </div>
        )}
      </section>
    </main>
  );
}
