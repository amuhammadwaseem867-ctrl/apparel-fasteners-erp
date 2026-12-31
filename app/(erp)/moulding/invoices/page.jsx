"use client";

/*
 * Injection moulding invoices (D-107): the INJ-… invoices and proformas
 * (archive, D-090), here and not in the zipper invoices list. Each opens
 * as written; its costing is in Moulding costing.
 */

import Link from "next/link";
import { useState } from "react";

import InventoryPager from "@/components/inventory/InventoryPager";
import { INVOICE_TYPE_LABELS, formatAmount } from "@/components/finance/financeUi";
import useApiData, { toQuery } from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";

const TYPE_LABELS = { ...INVOICE_TYPE_LABELS, PROFORMA: "Proforma invoice", ORDER_SHEET: "Order sheet" };

export default function MouldingInvoicesPage() {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const invoices = useApiData(`/api/finance/invoices${toQuery({ search, page, pageSize: 25, includeArchive: "true", business: "MOULDING" })}`);
  const rows = invoices.data?.invoices ?? [];
  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow"><Link href="/moulding/orders">Injection moulding</Link></p>
          <h1>Moulding invoices</h1>
          <p>Injection moulding invoices and proformas (INJ-…), as written. Their cost and profit are in Moulding costing.</p>
        </div>
        <div className="inv-header__actions">
          <a className="inv-link-button" href={`/api/moulding/invoices/excel${search ? `?search=${encodeURIComponent(search)}` : ""}`} download title="Every moulding invoice in this list, a row per line, with totals">Download all (Excel)</a>
          <Link className="inv-link-button" href="/moulding/costing">Moulding costing</Link>
        </div>
      </header>
      <section className="inv-card">
        <div className="inv-dialog__grid" style={{ padding: 16 }}>
          <div className="inv-field"><label htmlFor="mi-search">Search</label><input id="mi-search" placeholder="Invoice no. or customer" maxLength={120} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} /></div>
        </div>
        {invoices.error ? <p className="inv-state inv-state--error" role="alert">{invoices.error}</p>
          : !invoices.data ? <p className="inv-state" role="status">Loading invoices…</p>
            : rows.length === 0 ? <p className="inv-state">No moulding invoices.</p> : (
              <div className="inv-table-wrap">
                <table className="inv-table">
                  <thead><tr><th>Invoice</th><th>Customer</th><th>PO</th><th className="inv-num">Total</th><th>Type</th><th /></tr></thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td data-label="Invoice"><Link href={`/print/invoice-archive/${row.id}`}><strong>{row.invoiceNumber}</strong></Link><small>{row.invoiceDate}</small></td>
                        <td data-label="Customer">{row.customerName || "—"}</td>
                        <td data-label="PO">{row.salesOrderNumber || "—"}</td>
                        <td data-label="Total" className="inv-num">{formatAmount(row.totalAmount)}</td>
                        <td data-label="Type"><span className="inv-badge">{TYPE_LABELS[row.invoiceType] ?? row.invoiceType}</span></td>
                        <td data-label="Download">
                          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                            <Link className="inv-link-button" href={`/print/invoice-archive/${row.id}`}>Print</Link>
                            <a className="inv-link-button" href={`/api/finance/invoice-archive/${row.id}/excel`} download title={`${row.invoiceNumber} as Excel`}>Excel</a>
                            <Link className="inv-link-button" href={`/moulding/invoices/${row.id}/edit`}>Edit</Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        <InventoryPager page={page} hasMore={invoices.data?.hasMore} onChange={setPage} disabled={invoices.loading} />
      </section>
    </main>
  );
}
