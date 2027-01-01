"use client";

/*
 * One moulding order (D-079): the sheet, confirm / cancel, the process stage
 * (a placeholder list until the owner confirms the moulding process), and
 * the two printouts: order sheet (no rates) and invoice.
 */

import Link from "next/link";
import { useState } from "react";

import Button from "@/components/ui/Button";
import { MOULDING_ORDER_STATUS_LABELS, MOULDING_STAGES, mouldingStageLabel } from "@/config/moulding";
import { apiRequest } from "@/lib/api/client";
import { formatAmount } from "@/lib/formatters/formatters";
import useApiData from "@/lib/inventory/useApiData";
import useCurrentUser from "@/lib/auth/useCurrentUser";

import "@/components/inventory/InventoryWorkspace.css";

const qty = (value) => Number(value ?? 0).toLocaleString("en-US", { maximumFractionDigits: 3 });

export default function MouldingOrderView({ id }) {
  const { can } = useCurrentUser();
  const order = useApiData(`/api/moulding/orders/${encodeURIComponent(id)}`);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const data = order.data;

  /* D-120: "Update to ledger": the delivered order's invoice into the customer ledger. */
  async function updateLedger() {
    setBusy("ledger");
    setMessage("");
    try {
      await apiRequest(`/api/moulding/orders/${id}/ledger`, { method: "POST" });
      setMessage("Posted to the customer ledger.");
      order.reload();
    } catch (cause) {
      setMessage(cause.message);
    } finally {
      setBusy("");
    }
  }

  async function act(body, label) {
    setBusy(body.action);
    setMessage("");
    try {
      await apiRequest(`/api/moulding/orders/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      setMessage(label);
      order.reload();
    } catch (cause) {
      setMessage(cause.message);
    } finally {
      setBusy("");
    }
  }

  if (order.error) return <main className="inv-page"><p className="inv-dialog__error" role="alert">{order.error}</p></main>;
  if (!data) return <main className="inv-page"><p className="inv-state" role="status">Loading…</p></main>;
  const priced = data.lines.some((line) => Number(line.unitPrice) > 0);

  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow"><Link href="/moulding/orders">Injection moulding · orders</Link></p>
          <h1>{data.orderNumber} <span className={`inv-badge ${data.status === "CONFIRMED" ? "inv-badge--good" : data.status === "CANCELLED" ? "inv-badge--danger" : "inv-badge--warning"}`}>{MOULDING_ORDER_STATUS_LABELS[data.status]}</span></h1>
          <p>{data.customerName}{data.customerPo ? ` · PO ${data.customerPo}` : ""} · ordered {data.orderDate}{data.deliveryDate ? ` · delivery ${data.deliveryDate}` : ""}</p>
        </div>
        <div className="inv-header__actions">
          <Link className="inv-link-button" href={`/print/moulding/orders/${id}`}>Print order sheet</Link>
          <Link className="inv-link-button" href={`/print/moulding/invoices/${id}`}>Print invoice</Link>
          <a className="inv-link-button" href={`/api/moulding/orders/${id}/invoice-excel`} download title="This order's invoice as Excel">Invoice Excel</a>
          {data.status !== "CANCELLED" && can("sales:update") && <Link className="inv-link-button" href={`/moulding/orders/${id}/edit`}>{data.status === "DRAFT" ? "Edit" : "Edit order / invoice"}</Link>}
          {data.status === "DRAFT" && can("sales:approve") && <Button variant="primary" loading={busy === "confirm"} onClick={() => act({ action: "confirm" }, "Order confirmed.")}>Confirm order</Button>}
          {data.status !== "CANCELLED" && data.stage !== "delivered" && can("sales:approve") && (
            <Button variant="primary" loading={busy === "deliver"} onClick={() => act({ action: "deliver" }, "Order delivered.")}>Order delivered</Button>
          )}
          {data.status === "CONFIRMED" && data.stage === "delivered" && !data.ledgerUpToDate && can("finance:approve") && (
            <Button variant="primary" loading={busy === "ledger"} onClick={updateLedger}>{data.inLedger ? "Update to ledger (changed)" : "Update to ledger"}</Button>
          )}
          {data.status !== "CANCELLED" && can("sales:approve") && (
            <Button variant="secondary" loading={busy === "cancel"} onClick={() => {
              const reason = window.prompt(`Cancel ${data.orderNumber}? Give the reason:`);
              if (reason && reason.trim().length >= 3) act({ action: "cancel", reason: reason.trim() }, "Order cancelled.");
            }}>Cancel order</Button>
          )}
        </div>
      </header>

      {message && <p className="inv-dialog__success" role="status">{message}</p>}
      {data.status !== "CANCELLED" && (
        <p className="inv-state" style={{ textAlign: "left" }}>
          <strong>Customer ledger:</strong>{" "}
          {data.inLedger
            ? data.ledgerUpToDate
              ? `in the ledger (${formatAmount(data.ledgerAmount)}).`
              : `the ledger has ${formatAmount(data.ledgerAmount)}; the invoice changed to ${formatAmount(data.totalAmount)}. Press "Update to ledger (changed)".`
            : data.stage === "delivered" ? "not yet: press \"Update to ledger\"." : "goes in after delivery: press \"Order delivered\", then \"Update to ledger\"."}
        </p>
      )}
      {!priced && <p className="inv-state">No rates on this order yet: the invoice prints without amounts until rates are added (edit the draft).</p>}

      {data.status === "CONFIRMED" && (
        <section className="inv-card" style={{ padding: 16 }}>
          <div className="inv-field" style={{ maxWidth: 360 }}>
            <label htmlFor="mov-stage">Process stage <small>(provisional list; the moulding process is not confirmed yet)</small></label>
            <select id="mov-stage" value={data.stage ?? ""} disabled={!can("sales:update") || busy === "stage"} onChange={(event) => act({ action: "stage", stage: event.target.value }, `Stage: ${mouldingStageLabel(event.target.value) || "none"}.`)}>
              <option value="">—</option>
              {MOULDING_STAGES.map((stage, index) => <option key={stage.key} value={stage.key}>{index + 1}. {stage.label}</option>)}
              {data.stage && !MOULDING_STAGES.some((stage) => stage.key === data.stage) && <option value={data.stage}>{data.stage}</option>}
            </select>
          </div>
        </section>
      )}

      <section className="inv-card">
        <div className="inv-table-wrap">
          <table className="inv-table">
            <thead><tr><th>Sr#</th><th>Product</th><th>Image</th><th>Color</th><th>Size</th><th>Unit</th><th className="inv-num">Quantity</th><th className="inv-num">Rate</th><th className="inv-num">Amount</th></tr></thead>
            <tbody>
              {data.lines.map((line) => (
                <tr key={line.id}>
                  <td data-label="Sr#">{line.lineNo}</td>
                  <td data-label="Product">{line.productName}{line.itemCode && <small> · {line.itemCode}</small>}</td>
                  {/* eslint-disable-next-line @next/next/no-img-element -- the item's small data URL */}
                  <td data-label="Image">{line.image ? <img src={line.image} alt="" style={{ width: 48, height: 48, objectFit: "contain" }} /> : "—"}</td>
                  <td data-label="Color">{line.color || "—"}</td>
                  <td data-label="Size">{line.size || "—"}</td>
                  <td data-label="Unit">{line.unit}</td>
                  <td data-label="Quantity" className="inv-num">{qty(line.quantity)}</td>
                  <td data-label="Rate" className="inv-num">{Number(line.unitPrice) ? formatAmount(line.unitPrice) : "—"}</td>
                  <td data-label="Amount" className="inv-num">{Number(line.lineTotal) ? formatAmount(line.lineTotal) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <table className="af7-totals os-totals">
          <tbody>
            <tr><th>Amount before tax</th><td>{formatAmount(data.subtotal)}</td></tr>
            <tr><th>{data.invoiceType === "SALES_TAX" ? "Sales tax 18%" : "Sales tax"}</th><td>{data.invoiceType === "SALES_TAX" ? formatAmount(data.taxTotal) : "None (non sales tax)"}</td></tr>
            <tr><th>Total</th><td>{formatAmount(data.totalAmount)}</td></tr>
          </tbody>
        </table>
        {data.notes && <p className="inv-state" style={{ whiteSpace: "pre-line", textAlign: "left" }}><strong>Remarks:</strong> {data.notes}</p>}
      </section>
    </main>
  );
}
