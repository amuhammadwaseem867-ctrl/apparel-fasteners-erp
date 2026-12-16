"use client";

/*
 * Injection moulding items (D-079). mode="products": the product list with
 * rate and picture. mode="inventory": products and raw material with
 * stock, receive / issue / count, and each item's movement history.
 */

import { useState } from "react";

import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import { MOULDING_KINDS } from "@/config/moulding";
import { apiRequest } from "@/lib/api/client";
import useApiData, { toQuery } from "@/lib/inventory/useApiData";
import useCurrentUser from "@/lib/auth/useCurrentUser";

import ItemDialog from "./ItemDialog";
import StockDialog from "./StockDialog";

import "@/components/inventory/InventoryWorkspace.css";

const qty = (value) => Number(value ?? 0).toLocaleString("en-US", { maximumFractionDigits: 3 });
const rate = (value) => (Number(value) ? Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
const TYPE = { RECEIPT: "Received", ISSUE: "Issued", ADJUSTMENT: "Count" };

function History({ item, onClose }) {
  const detail = useApiData(`/api/moulding/items/${item.id}`);
  return (
    <Modal open onClose={onClose} title={`${item.code} · ${item.name}`} description={`Stock ${qty(item.onHand)} ${item.unit}`} size="large">
      {detail.error ? <p className="inv-state inv-state--error" role="alert">{detail.error}</p> : !detail.data ? <p className="inv-state" role="status">Loading…</p> : (
        detail.data.movements.length === 0 ? <p className="inv-state">No stock movements yet.</p> : (
          <div className="inv-table-wrap">
            <table className="inv-table">
              <thead><tr><th>Date</th><th>Type</th><th className="inv-num">Change</th><th className="inv-num">Balance</th><th>Reference</th><th>Note</th></tr></thead>
              <tbody>
                {detail.data.movements.map((row) => (
                  <tr key={row.id}>
                    <td>{new Date(row.createdAt).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                    <td>{TYPE[row.movementType] ?? row.movementType}</td>
                    <td className={`inv-num ${Number(row.quantity) < 0 ? "inv-neg" : "inv-pos"}`}>{Number(row.quantity) > 0 ? "+" : ""}{qty(row.quantity)}</td>
                    <td className="inv-num">{qty(row.balanceAfter)}</td>
                    <td>{row.reference || "—"}</td>
                    <td>{row.note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </Modal>
  );
}

export default function MouldingItemsPage({ mode }) {
  const inventory = mode === "inventory";
  const { can } = useCurrentUser();
  const [kind, setKind] = useState(inventory ? "" : "PRODUCT");
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [message, setMessage] = useState("");
  const list = useApiData(`/api/moulding/items${toQuery({ kind, search, includeInactive: showInactive ? "1" : "" })}`);
  const items = list.data?.items ?? [];

  async function edit(row) {
    try {
      setDialog({ type: "item", item: await apiRequest(`/api/moulding/items/${row.id}`) });
    } catch (cause) {
      setMessage(cause.message);
    }
  }
  const done = (text) => { setDialog(null); setMessage(text); list.reload(); };

  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow">Injection moulding</p>
          <h1>{inventory ? "Moulding inventory" : "Moulding products"}</h1>
          <p>{inventory
            ? "Stock of injection moulding products and raw material, kept apart from the zipper inventory. Receive, issue or count; every change is kept."
            : "Products made by injection moulding (tipping, wax tagstring …) with their rate and picture, used on the moulding order sheet and invoice."}</p>
        </div>
        <div className="inv-header__actions">
          {can("products:create") && <Button variant="primary" onClick={() => setDialog({ type: "item", kind: inventory && kind === "RAW_MATERIAL" ? "RAW_MATERIAL" : "PRODUCT" })}>{inventory && kind === "RAW_MATERIAL" ? "New raw material" : "New product"}</Button>}
          {inventory && can("products:create") && kind !== "RAW_MATERIAL" && <Button variant="secondary" onClick={() => setDialog({ type: "item", kind: "RAW_MATERIAL" })}>New raw material</Button>}
        </div>
      </header>

      {message && <p className="inv-dialog__success" role="status">{message}</p>}

      <section className="inv-card">
        <div className="inv-dialog__grid" style={{ padding: 16 }}>
          {inventory && (
            <div className="inv-field"><label htmlFor="mo-kind">Show</label>
              <select id="mo-kind" value={kind} onChange={(event) => setKind(event.target.value)}>
                <option value="">Products and raw material</option>
                {MOULDING_KINDS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
              </select>
            </div>
          )}
          <div className="inv-field"><label htmlFor="mo-search">Search</label><input id="mo-search" placeholder="Code, name, category, colour" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          <label className="inv-check" style={{ alignSelf: "end" }}><input type="checkbox" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} /> Show inactive</label>
        </div>
        {list.error ? <p className="inv-state inv-state--error" role="alert">{list.error}</p>
          : !list.data ? <p className="inv-state" role="status">Loading…</p>
            : items.length === 0 ? <p className="inv-state">Nothing here yet. Add the first {inventory && kind === "RAW_MATERIAL" ? "raw material" : "product"}.</p>
              : (
                <div className="inv-table-wrap">
                  <table className="inv-table">
                    <thead>
                      <tr>
                        <th>Code</th><th>Name</th>{inventory && <th>Type</th>}<th>Category</th><th>Color</th><th>Size</th><th>Unit</th>
                        {inventory ? <><th className="inv-num">In stock</th><th className="inv-num">Minimum</th></> : <th className="inv-num">Rate</th>}
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((row) => (
                        <tr key={row.id} style={row.status === "INACTIVE" ? { opacity: 0.55 } : undefined}>
                          <td data-label="Code"><strong>{row.code}</strong>{row.hasImage && <small> · picture</small>}</td>
                          <td data-label="Name">{row.name}{row.status === "INACTIVE" && <small> (inactive)</small>}</td>
                          {inventory && <td data-label="Type">{row.kind === "RAW_MATERIAL" ? "Raw material" : "Product"}</td>}
                          <td data-label="Category">{row.category}</td>
                          <td data-label="Color">{row.color || "—"}</td>
                          <td data-label="Size">{row.size || "—"}</td>
                          <td data-label="Unit">{row.unit}</td>
                          {inventory ? (
                            <>
                              <td data-label="In stock" className="inv-num">{qty(row.onHand)}{row.low && <span className="inv-badge inv-badge--warning" style={{ marginLeft: 6 }}>Low</span>}</td>
                              <td data-label="Minimum" className="inv-num">{Number(row.minimumStock) ? qty(row.minimumStock) : "—"}</td>
                            </>
                          ) : <td data-label="Rate" className="inv-num">{rate(row.unitPrice)}</td>}
                          <td style={{ whiteSpace: "nowrap" }}>
                            {inventory && can("inventory:create") && <>
                              <button type="button" className="inv-link-button" onClick={() => setDialog({ type: "stock", item: row, movementType: "RECEIPT" })}>Receive</button>{" "}
                              <button type="button" className="inv-link-button" onClick={() => setDialog({ type: "stock", item: row, movementType: "ISSUE" })}>Issue</button>{" "}
                            </>}
                            {inventory && can("inventory:adjust") && <><button type="button" className="inv-link-button" onClick={() => setDialog({ type: "stock", item: row, movementType: "ADJUSTMENT" })}>Count</button>{" "}</>}
                            {inventory && <><button type="button" className="inv-link-button" onClick={() => setDialog({ type: "history", item: row })}>History</button>{" "}</>}
                            {can("products:update") && <button type="button" className="inv-link-button" onClick={() => edit(row)}>Edit</button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
      </section>

      {dialog?.type === "item" && <ItemDialog item={dialog.item} kind={dialog.kind} onClose={() => setDialog(null)} onSaved={(saved) => done(`${saved.code} saved.`)} />}
      {dialog?.type === "stock" && <StockDialog item={dialog.item} movementType={dialog.movementType} onClose={() => setDialog(null)} onSaved={() => done(`${dialog.item.code}: stock updated.`)} />}
      {dialog?.type === "history" && <History item={dialog.item} onClose={() => setDialog(null)} />}
    </main>
  );
}
