"use client";

/*
 * Invoices: every invoice in one sequence by date and number (D-100),
 * those made in the ERP and the Aug–Dec 2026 invoices kept from before it.
 * An older one opens as its printed document; its payments are in the
 * customer's khata, so it shows no balance here.
 */

import Link from "next/link";
import { useState } from "react";

import InventoryPager from "@/components/inventory/InventoryPager";
import { INVOICE_TYPE_LABELS, InvoiceStatusBadge, formatAmount } from "@/components/finance/financeUi";
import useApiData, { toQuery } from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";

/* The kinds of the invoices kept from before the ERP. */
const TYPE_LABELS = { ...INVOICE_TYPE_LABELS, PROFORMA: "Proforma invoice", ORDER_SHEET: "Order sheet" };

export default function InvoicesPage() {
  const [status, setStatus] = useState("");
  const [balance, setBalance] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const invoices = useApiData(`/api/finance/invoices${toQuery({ status, balance, search, page, pageSize: 25, includeArchive: "true" })}`);
  const rows = invoices.data?.invoices ?? [];

  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow">Finance</p>
          <h1>Invoices</h1>
          <p>Every invoice in order of date and number. Issued invoices are never edited or deleted; they are corrected with credit notes.</p>
        </div>
        <div className="inv-header__actions">
          <Link className="inv-link-button inv-link-button--primary" href="/finance/invoices/new">New invoice</Link>
        </div>
      </header>

      <section className="inv-card">
        <div className="inv-toolbar">
          <div className="inv-field">
            <label htmlFor="in-search">Search</label>
            <input id="in-search" type="search" placeholder="Invoice, customer, order or shipment" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
          </div>
          <div className="inv-field">
            <label htmlFor="in-status">Status</label>
            <select id="in-status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
              <option value="">All</option>
              <option value="DRAFT">Draft</option>
              <option value="ISSUED">Issued</option>
              <option value="CANCELLED">Cancelled</option>
              <option value="PROFORMA">Proforma</option>
              <option value="ORDER_SHEET">Order sheet</option>
            </select>
          </div>
          <div className="inv-field">
            <label htmlFor="in-balance">Balance</label>
            <select id="in-balance" value={balance} onChange={(event) => { setBalance(event.target.value); setPage(1); }}>
              <option value="">Any</option>
              <option value="open">Outstanding</option>
              <option value="overdue">Overdue</option>
              <option value="paid">Paid</option>
            </select>
          </div>
        </div>
        {invoices.error ? (
          <p className="inv-state inv-state--error" role="alert">{invoices.error}</p>
        ) : !invoices.data ? (
          <p className="inv-state" role="status">Loading invoices…</p>
        ) : rows.length === 0 ? (
          <p className="inv-state">{search || status || balance ? "No invoices match these filters." : "No invoices yet. Dispatch a shipment, then invoice it."}</p>
        ) : (
          <div className="inv-table-wrap">
            <table className="inv-table">
              <thead><tr><th>Invoice</th><th>Customer</th><th>Order / shipment</th><th>Due</th><th className="inv-num">Total</th><th className="inv-num">Outstanding</th><th>Status</th><th>Download</th></tr></thead>
              <tbody>
                {rows.map((row) => (row.source === "ARCHIVE" ? (
                  <tr key={row.id}>
                    <td data-label="Invoice"><Link href={`/print/invoice-archive/${row.id}`}><strong>{row.invoiceNumber}</strong></Link><small>{row.invoiceDate} · {TYPE_LABELS[row.invoiceType] ?? row.invoiceType}</small></td>
                    <td data-label="Customer">{row.customerName || "—"}</td>
                    <td data-label="Order / shipment">{row.salesOrderNumber ? <>PO {row.salesOrderNumber}</> : "—"}</td>
                    <td data-label="Due">—</td>
                    <td data-label="Total" className="inv-num">{formatAmount(row.totalAmount)}</td>
                    <td data-label="Outstanding" className="inv-num">—<small>{row.customerId ? <Link href={`/sales/customers/${row.customerId}`}>See customer ledger</Link> : "See customer ledger"}</small></td>
                    <td data-label="Status"><span className="inv-badge">{row.status === "ISSUED" ? "Issued" : TYPE_LABELS[row.invoiceType] ?? row.status}</span></td>
                    <td data-label="Download">
                      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                        <Link className="inv-link-button" href={`/print/invoice-archive/${row.id}`}>Print</Link>
                        <Link className="inv-link-button" href={`/print/invoice-archive/${row.id}/order-sheet`} title="Order sheet with the stock-out receipt">Order sheet</Link>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <tr key={row.id}>
                    <td data-label="Invoice"><Link href={`/finance/invoices/${row.id}`}><strong>{row.invoiceNumber}</strong></Link><small>{row.invoiceDate} · {INVOICE_TYPE_LABELS[row.invoiceType] ?? row.invoiceType}</small></td>
                    <td data-label="Customer">{row.customerName}</td>
                    <td data-label="Order / shipment">{row.salesOrderNumber}<small>{row.shipmentNumber}</small></td>
                    <td data-label="Due">{row.dueDate}{row.daysOverdue > 0 && <small className="inv-neg">{row.daysOverdue} days overdue</small>}</td>
                    <td data-label="Total" className="inv-num">{formatAmount(row.totalAmount)}</td>
                    <td data-label="Outstanding" className="inv-num">
                      {row.status === "ISSUED" && row.inLedger ? formatAmount(row.outstanding) : "—"}
                      {row.status === "ISSUED" && !row.inLedger && <small className="inv-neg">not in customer ledger</small>}
                      {row.status === "ISSUED" && row.inLedger && !row.ledgerUpToDate && <small className="inv-neg">ledger out of date</small>}
                    </td>
                    <td data-label="Status"><InvoiceStatusBadge status={row.status} paymentStatus={row.paymentStatus} /></td>
                    <td data-label="Download"><a className="inv-link-button" href={`/api/finance/invoices/${row.id}/excel`} download title={`Download ${row.invoiceNumber} as Excel`}>Excel</a></td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        )}
        <InventoryPager page={page} hasMore={invoices.data?.hasMore} onChange={setPage} disabled={invoices.loading} />
      </section>

    </main>
  );
}

