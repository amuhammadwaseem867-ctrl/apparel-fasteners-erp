"use client";

/*
 * Injection moulding order sheet (D-079): Sr#, Product, Image, Color, Size,
 * Unit, Quantity, then Rate and Amount for the invoice. Choosing a product
 * fills its picture, colour, size, unit and rate; any of them can be changed.
 * The same sheet prints as the order sheet (no rates) and as the invoice.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";

import Button from "@/components/ui/Button";
import { MOULDING_UNITS } from "@/config/moulding";
import { apiRequest } from "@/lib/api/client";
import { formatAmount } from "@/lib/formatters/formatters";
import useApiData, { toQuery } from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";
import "@/components/orders/OrderSheetForm.css";

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const blankLine = () => ({ key: crypto.randomUUID(), itemId: "", productName: "", color: "", size: "", unit: "Pcs", quantity: "", unitPrice: "" });
const SALES_TAX = 18;

function Editor({ order }) {
  const router = useRouter();
  const editing = Boolean(order);
  const [header, setHeader] = useState(() => ({
    customerId: order?.customerId ?? "", customerPo: order?.customerPo ?? "", orderDate: order?.orderDate ?? today(), deliveryDate: order?.deliveryDate ?? "",
    invoiceType: order?.invoiceType ?? "SALES_TAX", paymentTermsDays: String(order?.paymentTermsDays ?? 30), notes: order?.notes ?? "",
  }));
  const [lines, setLines] = useState(() => order?.lines?.map((line) => ({
    key: line.id, itemId: line.itemId ?? "", productName: line.productName, color: line.color, size: line.size, unit: line.unit,
    quantity: String(Number(line.quantity)), unitPrice: Number(line.unitPrice) ? String(Number(line.unitPrice)) : "",
  })) ?? [blankLine()]);
  const [customerSearch, setCustomerSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const customers = useApiData(`/api/customers${toQuery({ search: customerSearch, pageSize: 100 })}`);
  const products = useApiData("/api/moulding/items?kind=PRODUCT");
  const productList = useMemo(() => products.data?.items ?? [], [products.data]);
  const images = useMemo(() => Object.fromEntries((order?.lines ?? []).filter((line) => line.itemId).map((line) => [line.itemId, line.image])), [order]);
  const [pictures, setPictures] = useState(images);

  const customerOptions = useMemo(() => {
    const listed = customers.data?.customers ?? [];
    return order && !listed.some((customer) => customer.id === order.customerId) ? [{ id: order.customerId, name: order.customerName }, ...listed] : listed;
  }, [customers.data, order]);
  const subtotal = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0), 0);
  const tax = header.invoiceType === "SALES_TAX" ? Math.round(subtotal * SALES_TAX) / 100 : 0;
  const totalQuantity = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0);
  const setField = (field) => (event) => setHeader((current) => ({ ...current, [field]: event.target.value }));
  const setLine = (key, patch) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  async function choose(line, itemId) {
    const item = productList.find((row) => row.id === itemId);
    if (!item) { setLine(line.key, { itemId: "" }); return; }
    setLine(line.key, {
      itemId, productName: item.name, color: item.color || line.color, size: item.size || line.size, unit: item.unit,
      unitPrice: Number(item.unitPrice) ? String(Number(item.unitPrice)) : line.unitPrice,
    });
    if (item.hasImage && !pictures[itemId]) {
      try {
        const detail = await apiRequest(`/api/moulding/items/${itemId}`);
        setPictures((current) => ({ ...current, [itemId]: detail.image }));
      } catch { /* the picture is optional */ }
    }
  }

  async function save(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    const body = {
      ...header, paymentTermsDays: Number(header.paymentTermsDays || 0),
      lines: lines.map(({ key, quantity, unitPrice, ...line }) => ({ ...line, quantity: Number(quantity), unitPrice: unitPrice === "" ? 0 : Number(unitPrice) })),
    };
    try {
      const saved = await apiRequest(editing ? `/api/moulding/orders/${order.id}` : "/api/moulding/orders", { method: editing ? "PUT" : "POST", body: JSON.stringify(body) });
      router.push(`/moulding/orders/${saved.id}`);
    } catch (cause) {
      setError(cause.message);
      setSaving(false);
    }
  }

  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow"><Link href="/moulding/orders">Injection moulding</Link></p>
          <h1>{editing ? `Edit ${order.orderNumber}` : "New moulding order"}</h1>
          <p>Order sheet: Sr#, product, image, color, size, unit, quantity. The rate is for the invoice and never prints on the order sheet. Number INJ-YY-0001 is given on saving.</p>
        </div>
        <div className="inv-header__actions">
          <Link className="inv-link-button" href={editing ? `/moulding/orders/${order.id}` : "/moulding/orders"}>Cancel</Link>
        </div>
      </header>

      <form onSubmit={save}>
        <section className="inv-card os-head">
          <div className="inv-field os-customer">
            <label htmlFor="mo-customer">Customer *</label>
            <input type="search" placeholder="Search customer…" value={customerSearch} onChange={(event) => setCustomerSearch(event.target.value)} aria-label="Search customer" />
            <select id="mo-customer" required value={header.customerId} onChange={setField("customerId")}>
              <option value="">Choose the customer</option>
              {customerOptions.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
            </select>
            <small><Link href="/sales/customers">Add a new customer</Link></small>
          </div>
          <div className="inv-field"><label htmlFor="mo-po">Customer PO number</label><input id="mo-po" maxLength={80} value={header.customerPo} onChange={setField("customerPo")} /></div>
          <div className="inv-field"><label htmlFor="mo-date">Order date *</label><input id="mo-date" type="date" required value={header.orderDate} onChange={setField("orderDate")} /></div>
          <div className="inv-field"><label htmlFor="mo-delivery">Delivery date</label><input id="mo-delivery" type="date" min={header.orderDate} value={header.deliveryDate} onChange={setField("deliveryDate")} /></div>
          <div className="inv-field"><label htmlFor="mo-type">Invoice type</label>
            <select id="mo-type" value={header.invoiceType} onChange={setField("invoiceType")}><option value="SALES_TAX">Sales tax invoice (GST 18%)</option><option value="NON_TAX">Non sales tax invoice</option></select>
          </div>
          <div className="inv-field"><label htmlFor="mo-terms">Payment terms (days)</label><input id="mo-terms" type="number" min="0" max="365" step="1" value={header.paymentTermsDays} onChange={setField("paymentTermsDays")} /></div>
        </section>

        <section className="inv-card">
          <div className="os-lines-head">
            <h2>Order sheet</h2>
            <span>{lines.length} line{lines.length === 1 ? "" : "s"} · {totalQuantity.toLocaleString()} total{products.data && productList.length === 0 ? " · no moulding products yet: add them under Moulding products, or type the name" : ""}</span>
          </div>
          <div className="inv-table-wrap">
            <table className="inv-table os-lines">
              <thead>
                <tr><th>Sr#</th><th>Product *</th><th>Image</th><th>Color</th><th>Size</th><th>Unit</th><th className="inv-num">Quantity *</th><th className="inv-num">Rate</th><th className="inv-num">Amount</th><th /></tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr key={line.key}>
                    <td data-label="Sr#">{index + 1}</td>
                    <td data-label="Product">
                      <select aria-label="Choose a moulding product" value={line.itemId} onChange={(event) => choose(line, event.target.value)}>
                        <option value="">— type below or choose —</option>
                        {productList.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}
                      </select>
                      <input required maxLength={160} placeholder="Product name" value={line.productName} onChange={(event) => setLine(line.key, { productName: event.target.value })} />
                    </td>
                    <td data-label="Image">
                      {/* eslint-disable-next-line @next/next/no-img-element -- the item's small data URL */}
                      {line.itemId && pictures[line.itemId] ? <img src={pictures[line.itemId]} alt="" style={{ width: 48, height: 48, objectFit: "contain" }} /> : <small>—</small>}
                    </td>
                    <td data-label="Color"><input maxLength={80} value={line.color} onChange={(event) => setLine(line.key, { color: event.target.value })} /></td>
                    <td data-label="Size"><input maxLength={60} value={line.size} onChange={(event) => setLine(line.key, { size: event.target.value })} /></td>
                    <td data-label="Unit">
                      <select value={line.unit} onChange={(event) => setLine(line.key, { unit: event.target.value })}>{[...new Set([...MOULDING_UNITS, line.unit])].map((unit) => <option key={unit}>{unit}</option>)}</select>
                    </td>
                    <td data-label="Quantity" className="inv-num"><input required type="number" min="0.001" step="any" inputMode="decimal" value={line.quantity} onChange={(event) => setLine(line.key, { quantity: event.target.value })} /></td>
                    <td data-label="Rate" className="inv-num"><input type="number" min="0" step="any" inputMode="decimal" placeholder="0" value={line.unitPrice} onChange={(event) => setLine(line.key, { unitPrice: event.target.value })} /></td>
                    <td data-label="Amount" className="inv-num">{formatAmount((Number(line.quantity) || 0) * (Number(line.unitPrice) || 0))}</td>
                    <td className="os-row-actions">
                      {lines.length > 1 && <button type="button" className="os-icon-button" title="Remove line" aria-label="Remove line" onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}><Trash2 size={15} /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button variant="secondary" onClick={() => setLines((current) => [...current, blankLine()])}><Plus size={15} /> Add line</Button>
          <table className="af7-totals os-totals">
            <tbody>
              <tr><th>Amount before tax</th><td>{formatAmount(subtotal)}</td></tr>
              <tr><th>{header.invoiceType === "SALES_TAX" ? "Sales tax 18%" : "Sales tax"}</th><td>{header.invoiceType === "SALES_TAX" ? formatAmount(tax) : "None"}</td></tr>
              <tr><th>Total</th><td>{formatAmount(subtotal + tax)}</td></tr>
            </tbody>
          </table>
          <div className="inv-field os-notes"><label htmlFor="mo-notes">Remarks / special instructions</label><textarea id="mo-notes" rows={2} maxLength={4000} value={header.notes} onChange={setField("notes")} /></div>
        </section>

        {error && <p className="inv-dialog__error" role="alert">{error}</p>}
        <div className="os-actions"><Button type="submit" variant="primary" loading={saving}>{editing ? "Save changes" : "Save order"}</Button></div>
      </form>
    </main>
  );
}

export default function MouldingOrderForm({ orderId }) {
  const order = useApiData(orderId ? `/api/moulding/orders/${encodeURIComponent(orderId)}` : null);
  if (!orderId) return <Editor />;
  if (order.error) return <main className="inv-page"><p className="inv-dialog__error" role="alert">{order.error}</p></main>;
  if (!order.data) return <main className="inv-page"><p className="inv-state" role="status">Loading…</p></main>;
  if (order.data.status === "CANCELLED") return <main className="inv-page"><p className="inv-dialog__error" role="alert">A cancelled order cannot be edited. <Link href={`/moulding/orders/${orderId}`}>Back to the order</Link></p></main>;
  return <Editor order={order.data} />;
}
