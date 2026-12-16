"use client";

/* Receive, issue or count a moulding item's stock (D-079). Every change is kept in its history. */

import { useState } from "react";

import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import { apiRequest } from "@/lib/api/client";

const TITLES = { RECEIPT: "Receive stock", ISSUE: "Issue stock", ADJUSTMENT: "Stock count (set the balance)" };

export default function StockDialog({ item, movementType, onClose, onSaved }) {
  const [quantity, setQuantity] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await apiRequest("/api/moulding/stock", { method: "POST", body: JSON.stringify({ itemId: item.id, movementType, quantity: Number(quantity), reference, note }) });
      onSaved();
    } catch (cause) {
      setError(cause.message);
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={saving ? undefined : onClose} title={TITLES[movementType]} description={`${item.code} · ${item.name} · in stock ${Number(item.onHand).toLocaleString()} ${item.unit}`}>
      <form className="inv-dialog" onSubmit={save}>
        <div className="inv-dialog__grid">
          <div className="inv-field">
            <label htmlFor="ms-qty">{movementType === "ADJUSTMENT" ? `Counted quantity (${item.unit}) *` : `Quantity (${item.unit}) *`}</label>
            <input id="ms-qty" type="number" required min={movementType === "ADJUSTMENT" ? "0" : "0.001"} step="any" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          </div>
          <div className="inv-field"><label htmlFor="ms-ref">Reference</label><input id="ms-ref" maxLength={80} placeholder={movementType === "ISSUE" ? "INJ-26-0001" : "Supplier bill / GRN"} value={reference} onChange={(event) => setReference(event.target.value)} /></div>
        </div>
        <div className="inv-field"><label htmlFor="ms-note">Note</label><input id="ms-note" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} /></div>
        {error && <p className="inv-dialog__error" role="alert">{error}</p>}
        <div className="inv-dialog__actions">
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving}>Save</Button>
        </div>
      </form>
    </Modal>
  );
}
