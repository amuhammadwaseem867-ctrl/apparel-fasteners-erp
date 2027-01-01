"use client";

/*
 * Sales tax summary (D-119): the month's sales tax invoices, as the owner's
 * monthly sheet: order no., company, date, description, NTN, quantity,
 * amount without GST, 18% GST and amount with GST, with the totals; and
 * the same as Excel.
 */

import Link from "next/link";
import { useState } from "react";

import { formatAmount } from "@/components/finance/financeUi";
import useApiData from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";

const lastMonth = () => {
  const today = new Date();
  const date = new Date(Date.UTC(today.getFullYear(), today.getMonth() - 1, 1));
  return date.toISOString().slice(0, 7);
};
const day = (value) => (value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");
const qty = (value) => Number(value).toLocaleString("en-US", { maximumFractionDigits: 3 });
const hrefFor = (row) => (row.source === "ERP" ? `/finance/invoices/${row.id}` : row.source === "MOULDING" ? `/moulding/orders/${row.id}` : `/print/invoice-archive/${row.id}`);

export default function SalesTaxSummaryPage() {
  const [month, setMonth] = useState(lastMonth);
  const summary = useApiData(month ? `/api/finance/sales-tax-summary?month=${month}` : null);
  const data = summary.data;

  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow"><Link href="/finance/invoices">1. Invoices</Link></p>
          <h1>Sales tax summary</h1>
          <p>Every sales tax invoice of the month: zipper and moulding, in the ERP and from before it, with 18% GST and the totals.</p>
        </div>
        <div className="inv-header__actions">
          {month && <a className="inv-link-button inv-link-button--primary" href={`/api/finance/sales-tax-summary/excel?month=${month}`} download>Download Excel</a>}
        </div>
      </header>

      <section className="inv-card">
        <div className="inv-toolbar">
          <div className="inv-field"><label htmlFor="st-month">Month</label><input id="st-month" type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></div>
        </div>
        {data && (
          <section className="inv-kpis" aria-label="Totals" style={{ padding: "0 16px 16px" }}>
            <div className="inv-kpi"><span>Invoices</span><strong>{data.invoices}</strong></div>
            <div className="inv-kpi"><span>Amount without GST</span><strong>{formatAmount(data.totals.amount)}</strong></div>
            <div className="inv-kpi"><span>18% GST</span><strong>{formatAmount(data.totals.tax)}</strong></div>
            <div className="inv-kpi"><span>Amount with GST</span><strong>{formatAmount(data.totals.total)}</strong></div>
          </section>
        )}
        {summary.error ? <p className="inv-state inv-state--error" role="alert">{summary.error}</p>
          : !data ? <p className="inv-state" role="status">Loading…</p>
            : data.rows.length === 0 ? <p className="inv-state">No sales tax invoices in this month.</p> : (
              <div className="inv-table-wrap">
                <table className="inv-table">
                  <thead><tr><th>Sr</th><th>Order no.</th><th>Company</th><th>Date</th><th>Description</th><th>NTN</th><th className="inv-num">Qty (pcs / m)</th><th className="inv-num">Without GST</th><th className="inv-num">18% GST</th><th className="inv-num">With GST</th></tr></thead>
                  <tbody>
                    {data.rows.map((row, index) => (
                      <tr key={`${row.source}-${row.id}`}>
                        <td data-label="Sr">{index + 1}</td>
                        <td data-label="Order no."><Link href={hrefFor(row)}><strong>{row.number}</strong></Link></td>
                        <td data-label="Company">{row.company || "—"}</td>
                        <td data-label="Date">{day(row.date)}</td>
                        <td data-label="Description">{row.description || "—"}</td>
                        <td data-label="NTN">{row.ntn || "—"}</td>
                        <td data-label="Qty" className="inv-num">{qty(row.quantity)}</td>
                        <td data-label="Without GST" className="inv-num">{formatAmount(row.amount)}</td>
                        <td data-label="18% GST" className="inv-num">{formatAmount(row.tax)}</td>
                        <td data-label="With GST" className="inv-num">{formatAmount(row.total)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td colSpan={7}><strong>Total</strong></td>
                      <td className="inv-num"><strong>{formatAmount(data.totals.amount)}</strong></td>
                      <td className="inv-num"><strong>{formatAmount(data.totals.tax)}</strong></td>
                      <td className="inv-num"><strong>{formatAmount(data.totals.total)}</strong></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
      </section>
    </main>
  );
}
