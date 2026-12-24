"use client";

/*
 * Costing rates (D-055): the numbers the order costing report uses, per
 * zipper gauge and overall. Prefilled from the master costing sheet until
 * saved. Open to sales:update while costing is being tried out.
 * A month can have its own rates (D-080): costings dated in that month use
 * them; every other month uses the general rates.
 * Aluminium zippers have their own section (D-095): teeth prices, packing
 * and, per gauge, chain, stops, pin boxes and sliders.
 * "Fill from inventory" (D-097) puts the inventory's item prices into the
 * form (stock-weighted average per gauge); nothing is saved until Save.
 */

import Link from "next/link";
import { useState } from "react";

import Button from "@/components/ui/Button";
import { apiRequest } from "@/lib/api/client";
import useCurrentUser from "@/lib/auth/useCurrentUser";
import useApiData from "@/lib/inventory/useApiData";

import "@/components/inventory/InventoryWorkspace.css";

const GLOBAL_FIELDS = [
  ["brassPricePerKg", "Brass price per kg (PKR)"],
  ["packingPerPc", "Packing per piece (PKR)"],
  ["scrapRecoveryPercent", "Brass scrap recovered (%)"],
  ["teethDeductionCm", "Teeth length = size minus (cm)"],
  ["wastageSmallKg", "Wastage under 1,000 m (kg)"],
  ["wastageMediumKg", "Wastage 1,000–2,000 m (kg)"],
  ["wastageLargeKgPer1000m", "Wastage above 2,000 m, per 1,000 m (kg)"],
];

const GAUGE_FIELDS = [
  ["marginCm", "Cut margin (cm)"],
  ["rollMeters", "Roll length (m)"],
  ["tapeMetersPerKg", "Tape meters per kg"],
  ["brassGramsPerMeter", "Brass per meter (g)"],
  ["rollWeightKg", "Roll weight (kg, for wastage)"],
  ["brassKgPerRoll", "Brass per roll (kg, for wastage)"],
  ["openEndGapCm", "Open-end gap (cm)"],
  ["tapePricePerKg", "Tape price per kg"],
  ["dyeingPerMeter", "Dyeing per meter"],
  ["platingPerMeter", "Plating per meter"],
  ["bottomStopPerPc", "Bottom stop per pc (close end)"],
  ["pinBoxSetPerPc", "Pin box set per pc (open end)"],
  ["twoWayPinBoxSetPerPc", "2-way pin box set per pc (2-way open end)"],
  ["topStopPerPc", "Top stop per pc (×2)"],
  ["pullerPerPc", "Puller / slider per pc"],
  ["sliderPerPc", "Slider sold alone per pc (buy price)"],
];

/* Aluminium zipper (D-095): overall, then per gauge. */
const ALUMINIUM_FIELDS = [
  ["aluminiumTeethPricePerKg", "Aluminium teeth Y-cut per kg (chain rolls)"],
  ["aluminiumPlainTeethPricePerKg", "Aluminium teeth plain per kg (chain rolls)"],
];

const ALUMINIUM_GAUGE_FIELDS = [
  ["chainPerMeter", "Aluminium chain per meter (ready-made, zippers)"],
  ["gramsPerMeter", "Aluminium teeth grams per meter (chain rolls)"],
  ["bottomStopPerPc", "Bottom stop per pc (close end)"],
  ["pinBoxSetPerPc", "Pin box set per pc (open end)"],
  ["twoWayPinBoxSetPerPc", "2-way pin box set per pc (2-way open end)"],
  ["topStopPerPc", "Top stop per pc (×2)"],
  ["pullerPerPc", "Puller / slider per pc"],
  ["sliderPerPc", "Slider sold alone per pc (buy price)"],
];

const monthLabel = (month) => (month ? new Date(`${month}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : "");
const thisMonth = () => new Date().toISOString().slice(0, 7);

const blankGauge = (gauge = "") => ({ gauge, ...Object.fromEntries(GAUGE_FIELDS.map(([key]) => [key, 0])) });
const blankAluminiumGauge = (gauge = "") => ({ gauge, ...Object.fromEntries(ALUMINIUM_GAUGE_FIELDS.map(([key]) => [key, 0])) });

function RatesForm({ initial, editable, month, onSaved }) {
  const [rates, setRates] = useState(() => ({ ...initial, platedText: initial.platedFinishes.join(", "), aluminiumPackingPerPc: initial.aluminium?.packingPerPc ?? initial.packingPerPc, aluminiumGauges: initial.aluminium?.gauges ?? [], mouldingRates: initial.moulding?.rates ?? [], mouldingNotCosted: initial.moulding?.notCosted ?? "" }));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const setGlobal = (key) => (event) => setRates((current) => ({ ...current, [key]: event.target.value }));
  const setGauge = (index, key) => (event) => setRates((current) => ({
    ...current,
    gauges: current.gauges.map((gauge, at) => (at === index ? { ...gauge, [key]: event.target.value } : gauge)),
  }));
  const [filling, setFilling] = useState(false);
  const [filled, setFilled] = useState(null);

  async function fillFromInventory() {
    setFilling(true);
    setMessage("");
    try {
      const suggestions = await apiRequest("/api/costing/rates/inventory");
      const changes = [];
      const label = (fields, key) => fields.find(([field]) => field === key)?.[1] ?? key;
      // Worked out once from the form as it is, so the list of changes matches what is filled in.
      const apply = (list, material, fields) => list.map((gauge) => {
        const next = { ...gauge };
        for (const item of suggestions.filter((entry) => entry.material === material && entry.gauge === String(Number(gauge.gauge)))) {
          if (!(item.key in next)) continue;
          changes.push({ gauge: gauge.gauge, material, name: label(fields, item.key), from: Number(gauge[item.key]), to: item.value, items: item.items, inStock: item.inStock });
          next[item.key] = item.value;
        }
        return next;
      });
      const gauges = apply(rates.gauges, "Brass", GAUGE_FIELDS);
      const aluminiumGauges = apply(rates.aluminiumGauges, "Aluminium", ALUMINIUM_GAUGE_FIELDS);
      setRates((current) => ({ ...current, gauges, aluminiumGauges }));
      setFilled(changes);
    } catch (cause) {
      setMessage(cause.message);
    } finally {
      setFilling(false);
    }
  }

  const setAluminiumGauge = (index, key) => (event) => setRates((current) => ({
    ...current,
    aluminiumGauges: current.aluminiumGauges.map((gauge, at) => (at === index ? { ...gauge, [key]: event.target.value } : gauge)),
  }));

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    try {
      const body = {
        ...Object.fromEntries([...GLOBAL_FIELDS, ...ALUMINIUM_FIELDS].map(([key]) => [key, Number(rates[key])])),
        platedFinishes: rates.platedText.split(",").map((word) => word.trim()).filter(Boolean),
        gauges: rates.gauges.map((gauge) => ({ gauge: String(gauge.gauge), ...Object.fromEntries(GAUGE_FIELDS.map(([key]) => [key, Number(gauge[key])])) })),
        aluminium: {
          packingPerPc: Number(rates.aluminiumPackingPerPc),
          gauges: rates.aluminiumGauges.map((gauge) => ({ gauge: String(gauge.gauge), ...Object.fromEntries(ALUMINIUM_GAUGE_FIELDS.map(([key]) => [key, Number(gauge[key])])) })),
        },
        moulding: {
          rates: rates.mouldingRates.map((row) => ({ code: String(row.code ?? ""), name: String(row.name ?? ""), names: String(row.names ?? ""), costPerPc: Number(row.costPerPc) })),
          notCosted: rates.mouldingNotCosted,
        },
      };
      await apiRequest(`/api/costing/rates${month ? `?month=${month}` : ""}`, { method: "PUT", body: JSON.stringify(body) });
      setMessage(month
        ? `Saved for ${monthLabel(month)}. Costings dated in ${monthLabel(month)} now use these rates; to update saved ones, open Costing history, pick ${monthLabel(month)} and press Recalculate.`
        : "Saved. Every month without its own rates now uses these rates.");
      onSaved();
    } catch (cause) {
      setMessage(cause.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save}>
      {editable && (
        <section className="inv-card">
          <div className="inv-card__header">
            <h2>Rates from the inventory</h2>
            <Button type="button" variant="secondary" loading={filling} onClick={fillFromInventory}>Fill from inventory</Button>
          </div>
          <p className="inv-field__hint" style={{ padding: "0 16px 14px" }}>
            Puts the stock items&apos; prices into the form below: tape per kg, top stop, bottom stop, puller / slider and pin box sets, the average of each gauge&apos;s items weighted by the stock on hand. Aluminium items go to the aluminium zipper&apos;s rates. Check the numbers, then save; nothing changes until you do. Rates with no priced item in the inventory stay as they are.
          </p>
          {filled && (filled.length === 0 ? (
            <p className="inv-state inv-state--note" role="status">No priced items for these gauges in the inventory: nothing was filled.</p>
          ) : (
            <div className="inv-table-wrap">
              <table className="inv-table">
                <thead><tr><th>Gauge</th><th>Zipper</th><th>Rate</th><th className="inv-num">Was</th><th className="inv-num">From inventory</th><th>Items averaged</th></tr></thead>
                <tbody>
                  {filled.map((row) => (
                    <tr key={`${row.material}|${row.gauge}|${row.name}`}>
                      <td data-label="Gauge">#{row.gauge}</td>
                      <td data-label="Zipper">{row.material === "Aluminium" ? "Aluminium" : "Metal / brass"}</td>
                      <td data-label="Rate">{row.name}</td>
                      <td data-label="Was" className="inv-num">{row.from.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                      <td data-label="From inventory" className="inv-num"><strong>{row.to.toLocaleString("en-US", { maximumFractionDigits: 4 })}</strong></td>
                      <td data-label="Items averaged">{row.items}{row.inStock ? "" : " (none in stock: plain average)"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          {filled?.length > 0 && <p className="inv-state inv-state--note" role="status">Filled in below. Press {month ? `Save rates for ${monthLabel(month)}` : "Save general rates"} to use them.</p>}
        </section>
      )}
      <section className="inv-card">
        <div className="inv-card__header"><h2>Overall</h2></div>
        <div className="inv-dialog__grid" style={{ padding: 16 }}>
          {GLOBAL_FIELDS.map(([key, label]) => (
            <div className="inv-field" key={key}><label htmlFor={`cr-${key}`}>{label}</label><input id={`cr-${key}`} type="number" step="any" min="0" required disabled={!editable} value={rates[key]} onChange={setGlobal(key)} /></div>
          ))}
          <div className="inv-field" style={{ gridColumn: "1 / -1" }}>
            <label htmlFor="cr-plated">Plated finishes (words, comma separated)</label>
            <input id="cr-plated" disabled={!editable} value={rates.platedText} onChange={setGlobal("platedText")} />
            <small className="inv-field__hint">A line whose finish contains one of these words is charged plating per meter.</small>
          </div>
        </div>
      </section>
      <section className="inv-card">
        <div className="inv-card__header">
          <h2>Per zipper gauge (metal / brass)</h2>
          {editable && <button type="button" className="inv-link-button" onClick={() => setRates((current) => ({ ...current, gauges: [...current.gauges, blankGauge()] }))}>Add gauge</button>}
        </div>
        <div className="inv-table-wrap">
          <table className="inv-table">
            <thead><tr><th>Rate</th>{rates.gauges.map((gauge, index) => (
              <th key={index}>#<input aria-label="Gauge" style={{ width: 60 }} disabled={!editable} value={gauge.gauge} onChange={setGauge(index, "gauge")} /></th>
            ))}</tr></thead>
            <tbody>
              {GAUGE_FIELDS.map(([key, label]) => (
                <tr key={key}>
                  <td data-label="Rate">{label}</td>
                  {rates.gauges.map((gauge, index) => (
                    <td key={index} data-label={`#${gauge.gauge}`}><input aria-label={`${label} #${gauge.gauge}`} type="number" step="any" min="0" required disabled={!editable} style={{ width: 110 }} value={gauge[key]} onChange={setGauge(index, key)} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="inv-card">
        <div className="inv-card__header">
          <h2>Aluminium zipper</h2>
          {editable && <button type="button" className="inv-link-button" onClick={() => setRates((current) => ({ ...current, aluminiumGauges: [...current.aluminiumGauges, blankAluminiumGauge()] }))}>Add gauge</button>}
        </div>
        <p className="inv-field__hint" style={{ padding: "0 16px" }}>Every zipper or chain roll with &quot;Aluminium&quot; in its name is costed with these rates. The cut margin and roll length still come from the gauge above.</p>
        <div className="inv-dialog__grid" style={{ padding: 16 }}>
          {ALUMINIUM_FIELDS.map(([key, label]) => (
            <div className="inv-field" key={key}><label htmlFor={`cr-${key}`}>{label}</label><input id={`cr-${key}`} type="number" step="any" min="0" required disabled={!editable} value={rates[key]} onChange={setGlobal(key)} /></div>
          ))}
          <div className="inv-field"><label htmlFor="cr-al-packing">Packing per piece (PKR)</label><input id="cr-al-packing" type="number" step="any" min="0" required disabled={!editable} value={rates.aluminiumPackingPerPc} onChange={setGlobal("aluminiumPackingPerPc")} /></div>
        </div>
        <div className="inv-table-wrap">
          <table className="inv-table">
            <thead><tr><th>Rate</th>{rates.aluminiumGauges.map((gauge, index) => (
              <th key={index}>#<input aria-label="Aluminium gauge" style={{ width: 60 }} disabled={!editable} value={gauge.gauge} onChange={setAluminiumGauge(index, "gauge")} /></th>
            ))}</tr></thead>
            <tbody>
              {ALUMINIUM_GAUGE_FIELDS.map(([key, label]) => (
                <tr key={key}>
                  <td data-label="Rate">{label}</td>
                  {rates.aluminiumGauges.map((gauge, index) => (
                    <td key={index} data-label={`#${gauge.gauge}`}><input aria-label={`Aluminium ${label} #${gauge.gauge}`} type="number" step="any" min="0" required disabled={!editable} style={{ width: 110 }} value={gauge[key]} onChange={setAluminiumGauge(index, key)} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="inv-card">
        <div className="inv-card__header">
          <h2>Injection moulding (tipping, tag string)</h2>
          {editable && <button type="button" className="inv-link-button" onClick={() => setRates((current) => ({ ...current, mouldingRates: [...current.mouldingRates, { code: "", name: "", names: "", costPerPc: 0 }] }))}>Add rate</button>}
        </div>
        <p className="inv-field__hint" style={{ padding: "0 16px" }}>Cost per piece. A tipping or tag string line is costed at the rate one of whose names is in its item name; the longest name found wins (&quot;round tag string&quot; before &quot;tag string&quot;). Lines with a &quot;not costed&quot; name are left out.</p>
        <div className="inv-table-wrap">
          <table className="inv-table">
            <thead><tr><th>Item ID</th><th>Item</th><th>Names on invoices (comma separated)</th><th className="inv-num">Cost per pc (PKR)</th>{editable && <th />}</tr></thead>
            <tbody>
              {rates.mouldingRates.map((row, index) => {
                const set = (key) => (event) => setRates((current) => ({ ...current, mouldingRates: current.mouldingRates.map((item, at) => (at === index ? { ...item, [key]: event.target.value } : item)) }));
                return (
                  <tr key={index}>
                    <td data-label="Item ID"><input aria-label="Item ID" style={{ width: 120 }} disabled={!editable} value={row.code} onChange={set("code")} /></td>
                    <td data-label="Item"><input aria-label="Item" required disabled={!editable} value={row.name} onChange={set("name")} /></td>
                    <td data-label="Names"><input aria-label={`Names for ${row.name}`} style={{ width: "100%", minWidth: 260 }} disabled={!editable} value={row.names} onChange={set("names")} /></td>
                    <td data-label="Cost per pc" className="inv-num"><input aria-label={`Cost per pc ${row.name}`} type="number" step="any" min="0" required disabled={!editable} style={{ width: 100 }} value={row.costPerPc} onChange={set("costPerPc")} /></td>
                    {editable && <td><button type="button" className="inv-link-button" onClick={() => setRates((current) => ({ ...current, mouldingRates: current.mouldingRates.filter((_, at) => at !== index) }))}>Remove</button></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="inv-field" style={{ padding: 16 }}>
          <label htmlFor="cr-moulding-not">Not costed (names, comma separated)</label>
          <input id="cr-moulding-not" disabled={!editable} value={rates.mouldingNotCosted} onChange={setGlobal("mouldingNotCosted")} />
        </div>
      </section>
      {message && <p className="inv-state inv-state--note" role="status">{message}</p>}
      {editable && <div className="inv-dialog__actions"><Button type="submit" variant="primary" loading={saving}>{month ? `Save rates for ${monthLabel(month)}` : "Save general rates"}</Button></div>}
    </form>
  );
}

export default function CostingRatesPage() {
  const { can } = useCurrentUser();
  const [month, setMonth] = useState("");
  const [message, setMessage] = useState("");
  const rates = useApiData(`/api/costing/rates${month ? `?month=${month}` : ""}`);
  // Rates of another month still on screen while the chosen month loads are never shown or saved.
  const data = rates.data && (rates.data.month ?? "") === month ? rates.data : null;
  const editable = can("sales:update");

  async function removeMonth() {
    if (!window.confirm(`Remove ${monthLabel(month)}'s own rates? That month goes back to the general rates.`)) return;
    try {
      await apiRequest(`/api/costing/rates?month=${month}`, { method: "DELETE" });
      setMessage(`${monthLabel(month)} now uses the general rates. Recalculate that month in Costing history to update saved costings.`);
      rates.reload();
    } catch (cause) {
      setMessage(cause.message);
    }
  }

  return (
    <main className="inv-page">
      <header className="inv-header">
        <div>
          <p className="inv-header__eyebrow"><Link href="/sales/orders">2. Orders</Link></p>
          <h1>Costing rates</h1>
          <p>The prices and factors the costing uses. A month can have its own rates; other months use the general rates. {data && !data.configured ? "Showing the master costing sheet\u2019s rates until you save." : ""}</p>
        </div>
        <div className="inv-header__actions"><Link className="inv-link-button" href="/sales/costing-history">Costing history</Link></div>
      </header>

      <section className="inv-card">
        <div className="inv-dialog__grid" style={{ padding: 16, alignItems: "end" }}>
          <div className="inv-field">
            <label htmlFor="cr-scope">Rates for</label>
            <select id="cr-scope" value={month ? "month" : ""} onChange={(event) => { setMessage(""); setMonth(event.target.value ? (month || thisMonth()) : ""); }}>
              <option value="">General (all months)</option>
              <option value="month">One month</option>
            </select>
          </div>
          {month && (
            <div className="inv-field">
              <label htmlFor="cr-month">Month</label>
              <input id="cr-month" type="month" value={month} onChange={(event) => { setMessage(""); if (event.target.value) setMonth(event.target.value); }} />
            </div>
          )}
          {data?.months?.length > 0 && (
            <div className="inv-field" style={{ gridColumn: "1 / -1" }}>
              <label>Months with their own rates</label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {data.months.map((item) => (
                  <button key={item} type="button" className={`inv-link-button ${item === month ? "inv-link-button--primary" : ""}`} onClick={() => { setMessage(""); setMonth(item); }}>{monthLabel(item)}</button>
                ))}
              </div>
            </div>
          )}
        </div>
        {month && data && (
          <p className="inv-state inv-state--note" role="status">
            {data.monthConfigured
              ? <>{monthLabel(month)} has its own rates. {editable && <button type="button" className="inv-link-button" onClick={removeMonth}>Remove and use general rates</button>}</>
              : <>{monthLabel(month)} has no rates of its own yet: the general rates are shown. Save to give {monthLabel(month)} its own rates.</>}
          </p>
        )}
        {message && <p className="inv-state inv-state--note" role="status">{message}</p>}
      </section>

      {rates.error ? <p className="inv-state inv-state--error" role="alert">{rates.error}</p>
        : !data ? <p className="inv-state" role="status">Loading rates…</p>
          : <RatesForm key={`${month}|${JSON.stringify(data)}`} initial={data} editable={editable} month={month} onSaved={rates.reload} />}
    </main>
  );
}
