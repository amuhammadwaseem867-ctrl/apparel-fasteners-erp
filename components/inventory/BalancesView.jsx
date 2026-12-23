"use client";

import Link from "next/link";
import { useState } from "react";

import Button from "@/components/ui/Button";
import ListCount from "@/components/inventory/ListCount";
import StockDocumentDialog from "@/components/inventory/StockDocumentDialog";
import useAllRows from "@/lib/inventory/useAllRows";
import useApiData, { toQuery } from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";

/*
 * Stock positions per item and storage location from
 * GET /api/inventory/balances. Used by Stock, Finished Goods and WIP pages
 * (the latter two fix `warehouseType`). Transaction buttons open the
 * shared posting dialog; the table reloads after the server confirms.
 */

const ACTIONS = [
  { label: "Receive", types: ["GOODS_RECEIPT", "STOCK_IN", "FG_RECEIPT", "MATERIAL_RETURN"], primary: true },
  { label: "Issue / Out", types: ["MATERIAL_ISSUE", "FG_DISPATCH", "STOCK_OUT"] },
  { label: "Adjust / Count", types: ["ADJUSTMENT", "COUNT"] },
  { label: "Quality hold", types: ["QC_HOLD", "QC_RELEASE"] },
];

export default function BalancesView({
  eyebrow = "Inventory",
  title,
  description,
  warehouseType = "",
  actions = ACTIONS,
  emptyText = "No stock has been posted yet. Use Receive to record the first goods receipt.",
}) {
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState(null);

  const locations = useApiData("/api/inventory/locations?status=ACTIVE");
  // One scrolling list, every row loaded (D-101).
  const balances = useAllRows(`/api/inventory/balances${toQuery({ search, warehouseType })}`, "balances");

  const rows = balances.rows;
  // Reserved quantities are not part of the simple process; the column shows only when something is reserved.
  const showReserved = rows.some((row) => Number(row.reserved) !== 0);

  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          {description && <p>{description}</p>}
        </div>
        <div className="inv-header__actions">
          {actions.map((action) => (
            <Button
              key={action.label}
              variant={action.primary ? "primary" : "secondary"}
              onClick={() => setDialog(action)}
            >
              {action.label}
            </Button>
          ))}
        </div>
      </header>

      <section className="inv-card">
        <div className="inv-toolbar">
          <div className="inv-field">
            <label htmlFor="bal-search">Search item</label>
            <input
              id="bal-search"
              type="search"
              value={search}
              placeholder="SKU, item name or location"
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Button variant="secondary" onClick={balances.reload} disabled={balances.loading}>
            Refresh
          </Button>
        </div>

        {balances.error ? (
          <p className="inv-state inv-state--error" role="alert">{balances.error}</p>
        ) : balances.loading && rows.length === 0 ? (
          <p className="inv-state" role="status">Loading stock…</p>
        ) : rows.length === 0 ? (
          <p className="inv-state">{search ? "No stock matches this search." : emptyText}</p>
        ) : (
          <>
          <ListCount count={rows.length} loading={balances.loading} truncated={balances.truncated} />
          <div className="inv-table-wrap inv-table-wrap--scroll">
            <table className="inv-table" aria-busy={balances.loading}>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Location</th>
                  <th className="inv-num">On hand</th>
                  {showReserved && <th className="inv-num">Reserved</th>}
                  <th className="inv-num">QC hold</th>
                  <th className="inv-num">Available</th>
                  <th>Unit</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td data-label="Item">
                      <Link href={`/inventory/item-master/${encodeURIComponent(row.productId)}`}>{row.sku}</Link>
                      <small>{row.productName}</small>
                    </td>
                    <td data-label="Location">
                      {row.locationName ?? row.locationCode}
                    </td>
                    <td data-label="On hand" className="inv-num">{row.onHand}</td>
                    {showReserved && <td data-label="Reserved" className="inv-num">{row.reserved}</td>}
                    <td data-label="QC hold" className="inv-num">{row.qualityHold}</td>
                    <td data-label="Available" className="inv-num"><strong>{row.available}</strong></td>
                    <td data-label="Unit">{row.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      {dialog && (
        <StockDocumentDialog
          key={dialog.label}
          open
          allowedTypes={dialog.types}
          locations={locations.data ?? []}
          onClose={() => setDialog(null)}
          onPosted={() => balances.reload()}
        />
      )}
    </main>
  );
}
