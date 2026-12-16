"use client";

/* Add or edit an injection moulding item (D-079): a product or raw material, with an optional picture. */

import { useState } from "react";

import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import { MOULDING_KINDS, MOULDING_MATERIAL_CATEGORIES, MOULDING_PRODUCT_CATEGORIES, MOULDING_UNITS } from "@/config/moulding";
import { apiRequest } from "@/lib/api/client";

/* Shrinks a picture to at most 480 px and a JPEG, so it stays small. */
function shrink(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("The picture could not be read."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("That file is not a picture."));
      img.onload = () => {
        const scale = Math.min(1, 480 / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const context = canvas.getContext("2d");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

const blank = (kind) => ({ code: "", name: "", kind, category: "", color: "", size: "", unit: kind === "RAW_MATERIAL" ? "Kg" : "Pcs", unitPrice: "", minimumStock: "", status: "ACTIVE" });

export default function ItemDialog({ item, kind = "PRODUCT", onClose, onSaved }) {
  const editing = Boolean(item?.id);
  const [form, setForm] = useState(() => (editing ? { ...item, unitPrice: String(Number(item.unitPrice) || ""), minimumStock: String(Number(item.minimumStock) || "") } : blank(kind)));
  const [image, setImage] = useState(item?.image ?? null);
  const [imageChanged, setImageChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const categories = form.kind === "RAW_MATERIAL" ? MOULDING_MATERIAL_CATEGORIES : MOULDING_PRODUCT_CATEGORIES;

  async function pick(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      setImage(await shrink(file));
      setImageChanged(true);
      setError("");
    } catch (cause) {
      setError(cause.message);
    }
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const body = {
      code: form.code, name: form.name, kind: form.kind, category: form.category, color: form.color, size: form.size, unit: form.unit,
      unitPrice: Number(form.unitPrice || 0), minimumStock: Number(form.minimumStock || 0), status: form.status,
      ...(imageChanged || !editing ? { image } : {}),
    };
    try {
      const saved = await apiRequest(editing ? `/api/moulding/items/${item.id}` : "/api/moulding/items", { method: editing ? "PUT" : "POST", body: JSON.stringify(body) });
      onSaved(saved);
    } catch (cause) {
      setError(cause.message);
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={saving ? undefined : onClose} title={editing ? `Edit ${item.code}` : form.kind === "RAW_MATERIAL" ? "New raw material" : "New product"} size="large">
      <form className="inv-dialog" onSubmit={save}>
        <div className="inv-dialog__grid">
          <div className="inv-field"><label htmlFor="mi-kind">Type</label>
            <select id="mi-kind" value={form.kind} onChange={set("kind")}>{MOULDING_KINDS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select>
          </div>
          <div className="inv-field"><label htmlFor="mi-code">Code *</label><input id="mi-code" required maxLength={40} placeholder="TIP-001" value={form.code} onChange={set("code")} /></div>
          <div className="inv-field"><label htmlFor="mi-name">Name *</label><input id="mi-name" required maxLength={160} placeholder="Plastic tipping" value={form.name} onChange={set("name")} /></div>
          <div className="inv-field"><label htmlFor="mi-category">Category *</label>
            <input id="mi-category" required list="mi-categories" maxLength={80} value={form.category} onChange={set("category")} />
            <datalist id="mi-categories">{categories.map((category) => <option key={category} value={category} />)}</datalist>
          </div>
          <div className="inv-field"><label htmlFor="mi-color">Color</label><input id="mi-color" maxLength={80} value={form.color} onChange={set("color")} /></div>
          <div className="inv-field"><label htmlFor="mi-size">Size</label><input id="mi-size" maxLength={60} value={form.size} onChange={set("size")} /></div>
          <div className="inv-field"><label htmlFor="mi-unit">Unit</label>
            <select id="mi-unit" value={form.unit} onChange={set("unit")}>{[...new Set([...MOULDING_UNITS, form.unit])].map((unit) => <option key={unit}>{unit}</option>)}</select>
          </div>
          <div className="inv-field"><label htmlFor="mi-price">{form.kind === "RAW_MATERIAL" ? "Cost per unit" : "Sale rate"}</label><input id="mi-price" type="number" min="0" step="any" value={form.unitPrice} onChange={set("unitPrice")} /></div>
          <div className="inv-field"><label htmlFor="mi-min">Minimum stock</label><input id="mi-min" type="number" min="0" step="any" value={form.minimumStock} onChange={set("minimumStock")} /></div>
          {editing && (
            <div className="inv-field"><label htmlFor="mi-status">Status</label>
              <select id="mi-status" value={form.status} onChange={set("status")}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive (hidden)</option></select>
            </div>
          )}
        </div>
        <div className="inv-field">
          <label htmlFor="mi-image">Picture (shown on the order sheet and invoice)</label>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a small data URL, nothing to optimise */}
            {image ? <img src={image} alt="" style={{ width: 72, height: 72, objectFit: "contain", border: "1px solid #d6dbe6", borderRadius: 8, background: "#fff" }} /> : <span className="inv-field__hint">No picture</span>}
            <input id="mi-image" type="file" accept="image/png,image/jpeg,image/webp" onChange={pick} />
            {image && <button type="button" className="inv-text-button" onClick={() => { setImage(null); setImageChanged(true); }}>Remove picture</button>}
          </div>
        </div>
        {error && <p className="inv-dialog__error" role="alert">{error}</p>}
        <div className="inv-dialog__actions">
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving}>{editing ? "Save" : "Add"}</Button>
        </div>
      </form>
    </Modal>
  );
}
