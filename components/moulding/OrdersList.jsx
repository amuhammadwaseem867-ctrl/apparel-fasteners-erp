"use client";

/* Injection moulding orders (D-079), INJ-YY-NNNN, kept apart from the zipper orders. */

import Link from "next/link";
import { useState } from "react";

import { MOULDING_ORDER_STATUS_LABELS, mouldingStageLabel } from "@/config/moulding";
import { formatAmount } from "@/lib/formatters/formatters";
import useApiData, { toQuery } from "@/lib/inventory/useApiData";
import useCurrentUser from "@/lib/auth/useCurrentUser";

import "@/components/inventory/InventoryWorkspace.css";

const BADGE = { DRAFT: "inv-badge--warning", CONFIRMED: "inv-badge--good", CANCELLED: "inv-badge--danger" };

export default function MouldingOrdersList() {
  const { can } = useCurrentUser();
  const [filters, setFilters] = useState({ search: "", status: "", page: 1 });
  const list = useApiData(`/api/moulding/orders${toQuery(filters)}`);
  const set = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value, page: 1 }));
  const orders = list.data?.orders ?? [];

  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow">Injection moulding</p>
          <h1>Moulding orders</h1>
          <p>Injection moulding orders, separate from zipper orders. Each prints as an order sheet (no rates) and as an invoice.</p>
        </div>
        <div className="inv-header__actions">
          {can("sales:create") && <Link className="inv-link-button inv-link-button--primary" href="/moulding/orders/new">New moulding order</Link>}
        </div>
      </header>
      <section className="inv-card">
        <div className="inv-dialog__grid" style={{ padding: 16 }}>
          <div className="inv-field"><label htmlFor="mol-search">Search</label><input id="mol-search" placeholder="Order no., customer or PO" value={filters.search} onChange={set("search")} /></div>
          <div className="inv-field"><label htmlFor="mol-status">Status</label>
            <select id="mol-status" value={filters.status} onChange={set("status")}><option value="">All</option>{Object.entries(MOULDING_ORDER_STATUS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          </div>
        </div>
        {list.error ? <p className="inv-state inv-state--error" role="alert">{list.error}</p>
          : !list.data ? <p className="inv-state" role="status">Loading…</p>
            : orders.length === 0 ? <p className="inv-state">No moulding orders yet.</p>
              : (
                <div className="inv-table-wrap">
                  <table className="inv-table">
                    <thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Delivery</th><th className="inv-num">Quantity</th><th className="inv-num">Total</th><th>Status</th><th>Stage</th></tr></thead>
                    <tbody>
                      {orders.map((row) => (
                        <tr key={row.id}>
                          <td data-label="Order"><Link href={`/moulding/orders/${row.id}`}><strong>{row.orderNumber}</strong></Link>{row.customerPo && <small> · PO {row.customerPo}</small>}</td>
                          <td data-label="Date">{row.orderDate}</td>
                          <td data-label="Customer">{row.customerName}</td>
                          <td data-label="Delivery">{row.deliveryDate || "—"}</td>
                          <td data-label="Quantity" className="inv-num">{Number(row.quantity).toLocaleString()}</td>
                          <td data-label="Total" className="inv-num">{Number(row.totalAmount) ? formatAmount(row.totalAmount) : "—"}</td>
                          <td data-label="Status"><span className={`inv-badge ${BADGE[row.status] ?? ""}`}>{MOULDING_ORDER_STATUS_LABELS[row.status] ?? row.status}</span></td>
                          <td data-label="Stage">{row.status === "CONFIRMED" && row.stage ? mouldingStageLabel(row.stage) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
        {(list.data?.hasMore || filters.page > 1) && (
          <div className="inv-pager" style={{ padding: 16 }}>
            <button type="button" className="inv-link-button" disabled={filters.page <= 1} onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}>Previous</button>
            <span>Page {filters.page}</span>
            <button type="button" className="inv-link-button" disabled={!list.data?.hasMore} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}>Next</button>
          </div>
        )}
      </section>
    </main>
  );
}
