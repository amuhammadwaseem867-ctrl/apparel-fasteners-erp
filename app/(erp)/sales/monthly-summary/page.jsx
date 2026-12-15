"use client";

/*
 * Order history by month (D-064): one row per month of the chosen year,
 * with the year's totals, and a printable version.
 */

import Link from "next/link";
import { useState } from "react";

import useApiData from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";

const n = (value, digits = 0) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const monthName = (month) => new Date(`${month}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long" });
const margin = (row) => (Number(row.costedValue) > 0 ? `${n((Number(row.profit) / Number(row.costedValue)) * 100, 1)}%` : "—");

export default function MonthlySummaryPage() {
  const [year, setYear] = useState(new Date().getFullYear());
  const summary = useApiData(`/api/sales/monthly-summary?year=${year}`);
  const data = summary.data;

  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow"><Link href="/sales/orders">2. Orders</Link></p>
          <h1>Monthly summary</h1>
          <p>Order history month by month: orders, invoices, deliveries, payments and costing profit.</p>
        </div>
        <div className="inv-header__actions">
          <a className="inv-link-button" href={`/api/sales/monthly-summary/excel?year=${year}`} download>Download Excel</a>
          <Link className="inv-link-button inv-link-button--primary" href={`/print/sales/monthly-summary?year=${year}`} target="_blank">Print</Link>
        </div>
      </header>

      {data && (
        <section className="inv-kpis" aria-label="Year">
          <div className="inv-kpi"><span>Orders {year}</span><strong>{n(data.totals.orders)}</strong><small>{n(data.totals.pieces)} pieces</small></div>
          <div className="inv-kpi"><span>Order value</span><strong>{n(data.totals.value, 2)}</strong><small>before GST</small></div>
          <div className="inv-kpi"><span>Invoiced</span><strong>{n(data.totals.invoiced, 2)}</strong><small>{n(data.totals.invoices)} invoices</small></div>
          <div className="inv-kpi"><span>Received</span><strong>{n(data.totals.received, 2)}</strong><small>payments</small></div>
          <div className={`inv-kpi ${Number(data.totals.profit) < 0 ? "inv-kpi--warning" : ""}`}><span>Costing profit</span><strong>{n(data.totals.profit, 2)}</strong><small>{Number(data.totals.costedValue) > 0 ? `${n((Number(data.totals.profit) / Number(data.totals.costedValue)) * 100, 1)}% of sale value ${n(data.totals.costedValue)}` : "no costings"}</small></div>
        </section>
      )}

      <section className="inv-card">
        <div className="inv-dialog__grid" style={{ padding: 16, maxWidth: 240 }}>
          <div className="inv-field"><label htmlFor="ms-year">Year</label>
            <select id="ms-year" value={year} onChange={(event) => setYear(Number(event.target.value))}>
              {(data?.years ?? [year]).map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
        </div>
        {summary.error ? <p className="inv-state inv-state--error" role="alert">{summary.error}</p>
          : !data ? <p className="inv-state" role="status">Loading…</p>
            : (
              <div className="inv-table-wrap">
                <table className="inv-table">
                  <thead>
                    <tr>
                      <th>Month</th><th className="inv-num">Orders</th><th className="inv-num">Customers</th><th className="inv-num">Pieces</th>
                      <th className="inv-num">Order value</th><th className="inv-num">Invoiced</th><th className="inv-num">Delivered</th>
                      <th className="inv-num">Received</th><th className="inv-num">Sale value</th><th className="inv-num">Material cost</th>
                      <th className="inv-num">Profit</th><th className="inv-num">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.months.map((row) => (
                      <tr key={row.month}>
                        <td data-label="Month"><strong>{monthName(row.month)}</strong></td>
                        <td data-label="Orders" className="inv-num">{n(row.orders)}</td>
                        <td data-label="Customers" className="inv-num">{n(row.customers)}</td>
                        <td data-label="Pieces" className="inv-num">{n(row.pieces)}</td>
                        <td data-label="Order value" className="inv-num">{n(row.value, 2)}</td>
                        <td data-label="Invoiced" className="inv-num"><span style={{ whiteSpace: "nowrap" }}>{n(row.invoiced, 2)}</span>{row.invoices ? <small style={{ whiteSpace: "nowrap" }}> ({row.invoices})</small> : null}</td>
                        <td data-label="Delivered" className="inv-num">{n(row.deliveredPieces)}{row.deliveries ? <small style={{ whiteSpace: "nowrap" }}> ({row.deliveries})</small> : null}</td>
                        <td data-label="Received" className="inv-num">{n(row.received, 2)}</td>
                        <td data-label="Sale value" className="inv-num">{n(row.costedValue, 2)}{row.costings ? <small style={{ whiteSpace: "nowrap" }}> ({row.costings})</small> : null}</td>
                        <td data-label="Material cost" className="inv-num">{n(row.materialCost, 2)}</td>
                        <td data-label="Profit" className="inv-num" style={Number(row.profit) < 0 ? { color: "#b42318" } : undefined}>{n(row.profit, 2)}</td>
                        <td data-label="Margin" className="inv-num">{margin(row)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td><strong>Total {year}</strong></td>
                      <td className="inv-num"><strong>{n(data.totals.orders)}</strong></td>
                      <td />
                      <td className="inv-num"><strong>{n(data.totals.pieces)}</strong></td>
                      <td className="inv-num"><strong>{n(data.totals.value, 2)}</strong></td>
                      <td className="inv-num"><strong>{n(data.totals.invoiced, 2)}</strong></td>
                      <td className="inv-num"><strong>{n(data.totals.deliveredPieces)}</strong></td>
                      <td className="inv-num"><strong>{n(data.totals.received, 2)}</strong></td>
                      <td className="inv-num"><strong>{n(data.totals.costedValue, 2)}</strong></td>
                      <td className="inv-num"><strong>{n(data.totals.materialCost, 2)}</strong></td>
                      <td className="inv-num"><strong>{n(data.totals.profit, 2)}</strong></td>
                      <td className="inv-num"><strong>{margin(data.totals)}</strong></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
        <p className="inv-state">Order value is before GST; cancelled orders are left out. Invoiced counts approved invoices. Delivered is pieces delivered (deliveries). Sale value (before GST), material cost and profit come from the Costing history (invoices and saved quick costings).</p>
      </section>
    </main>
  );
}
