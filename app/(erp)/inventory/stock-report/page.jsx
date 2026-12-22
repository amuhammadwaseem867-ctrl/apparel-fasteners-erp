"use client";

/*
 * Stock report (D-093): the stock in the pattern of AF7's "Stock Report"
 * workbook, section by section (sliders, top & bottom, pin boxes, chain
 * rolls, the two tape libraries), each with its grand total, from the
 * live stock. Download Excel gives the same layout.
 */

import { useMemo, useState } from "react";
import { Download } from "lucide-react";

import useApiData from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";
import "./StockReport.css";

const num = (value, digits = 3) => (value === null || value === undefined || value === "" ? "—" : Number(value).toLocaleString("en-US", { maximumFractionDigits: digits }));
const money = (value) => (value ? Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
const dash = (value) => value || "—";

const COLUMNS = {
  pieces: [
    ["SKU Code", (r) => <strong>{r.sku}</strong>], ["Description", (r) => r.name], ["Logo", (r) => dash(r.logo)], ["Colour", (r) => dash(r.colour)],
    ["Material", (r) => dash(r.material)], ["Weight / KG", (r) => num(r.piecesPerKg, 2), true], ["Quantity in KG", (r) => num(r.kg), true],
    ["Quantity in Pieces", (r) => num(r.quantity, 0), true], ["Unit Price", (r) => money(r.unitPrice), true], ["Amount", (r) => money(r.amount), true],
    ["Placement", (r) => dash(r.placement)],
  ],
  chain: [
    ["SKU Code", (r) => <strong>{r.sku}</strong>], ["Description", (r) => r.name], ["Roll / CM", (r) => dash(r.rollType)], ["Colour", (r) => dash(r.colour)],
    ["Material", (r) => dash(r.material)], ["Size in Meters", (r) => num(r.rollMeters, 0), true], ["Quantity in Meters", (r) => num(r.quantity), true],
    ["No of Chain Rolls", (r) => num(r.rolls), true], ["Placement", (r) => dash(r.placement)],
  ],
  tape: [
    ["SKU Code", (r) => <strong>{r.sku}</strong>], ["Book Page #", (r) => dash(r.page)], ["Description", (r) => r.name], ["Logo", (r) => dash(r.logo)],
    ["Colour", (r) => dash(r.colour)], ["Specific Shade", (r) => dash(r.shade)], ["Material", (r) => dash(r.material)],
    ["Quantity in KG", (r) => num(r.quantity), true], ["Unit Price", (r) => money(r.unitPrice), true], ["Amount", (r) => money(r.amount), true],
    ["Placement", (r) => dash(r.placement)],
  ],
};
// The grand total row: which column shows which total.
const TOTALS = {
  pieces: { "Quantity in KG": (t) => num(t.kg), "Quantity in Pieces": (t) => num(t.quantity, 0), Amount: (t) => money(t.amount) },
  chain: { "Quantity in Meters": (t) => num(t.quantity), "No of Chain Rolls": (t) => num(t.rolls) },
  tape: { "Quantity in KG": (t) => num(t.quantity), Amount: (t) => money(t.amount) },
};

export default function StockReportPage() {
  const data = useApiData("/api/inventory/stock-report");
  const [search, setSearch] = useState("");
  const [inStock, setInStock] = useState(true);
  const [section, setSection] = useState("");

  const sections = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data.data?.sections ?? []).filter((entry) => !section || entry.title === section).map((entry) => {
      const rows = entry.rows.filter((row) => (!inStock || row.quantity > 0)
        && (!term || [row.sku, row.name, row.logo, row.colour, row.shade, row.page, row.material].some((value) => String(value ?? "").toLowerCase().includes(term))));
      return { ...entry, rows };
    });
  }, [data.data, search, inStock, section]);

  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow">Inventory</p>
          <h1>Stock report</h1>
          <p>The stock in AF7&apos;s stock report pattern: sliders, top &amp; bottom, pin boxes, chain rolls and the tape libraries, from the live stock.</p>
        </div>
        <div className="inv-header__actions">
          <a className="inv-link-button" href="/api/inventory/stock-report/excel"><Download size={16} /> Download Excel</a>
        </div>
      </header>

      <section className="inv-card">
        <div className="inv-toolbar">
          <div className="inv-field">
            <label htmlFor="sr-search">Search</label>
            <input id="sr-search" type="search" value={search} placeholder="SKU, logo, colour, shade or page" onChange={(event) => setSearch(event.target.value)} />
          </div>
          <div className="inv-field">
            <label htmlFor="sr-section">Section</label>
            <select id="sr-section" value={section} onChange={(event) => setSection(event.target.value)}>
              <option value="">All sections</option>
              {(data.data?.sections ?? []).map((entry) => <option key={entry.title} value={entry.title}>{entry.title}</option>)}
            </select>
          </div>
          <label className="sr-toggle">
            <input type="checkbox" checked={inStock} onChange={(event) => setInStock(event.target.checked)} />
            Only items in stock
          </label>
        </div>

        {data.error ? (
          <p className="inv-state inv-state--error" role="alert">{data.error}</p>
        ) : !data.data ? (
          <p className="inv-state" role="status">Loading stock report…</p>
        ) : data.data.items === 0 ? (
          <p className="inv-state">The stock report has not been loaded yet.</p>
        ) : (
          sections.map((entry) => (
            <section key={entry.title} className="sr-section" aria-label={entry.title}>
              <h2>{entry.title} <small>{entry.rows.length} items</small></h2>
              {entry.rows.length === 0 ? (
                <p className="inv-state">No items match.</p>
              ) : (
                <div className="inv-table-wrap">
                  <table className="inv-table sr-table">
                    <thead>
                      <tr>{COLUMNS[entry.kind].map(([name, , numeric]) => <th key={name} className={numeric ? "inv-num" : undefined}>{name}</th>)}</tr>
                    </thead>
                    <tbody>
                      {entry.rows.map((row) => (
                        <tr key={row.sku}>
                          {COLUMNS[entry.kind].map(([name, value, numeric]) => <td key={name} data-label={name} className={numeric ? "inv-num" : undefined}>{value(row)}</td>)}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        {COLUMNS[entry.kind].map(([name, , numeric], index) => (
                          <td key={name} className={numeric ? "inv-num" : undefined}>
                            {index === 0 ? "Grand Total" : TOTALS[entry.kind][name]?.(entry.totals) ?? ""}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </section>
          ))
        )}
        <p className="sr-footnote">Grand totals are for the whole section, whatever the filters. Kg for pieces is worked out from the weight per kg; amount is quantity × unit price.</p>
      </section>
    </main>
  );
}
