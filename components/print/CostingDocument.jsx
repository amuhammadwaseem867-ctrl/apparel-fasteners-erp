/*
 * The AF7 costing document (D-055), laid out like the master costing sheet:
 * per gauge and end, the chain roll (tape) consumption, brass, wastage,
 * recoverable brass scrap and every material's consumption and expense,
 * then the total cost, profit and the stock-out receipt. Used by an
 * order's costing report and by quick costing (D-059).
 */

import { Af7Fields, Af7Page, Af7Section } from "@/components/print/Af7Document";

const day = (value) => (value ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");
const n = (value, digits = 2) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pkr = (value) => n(value, 2);

/* "#5 Open end", "#5 Open end · Aluminium". */
export const sectionLabel = (section) => section.end === "Moulding" ? `Injection moulding · ${section.lines?.[0]?.mouldingRate?.name ?? ""}` : `#${section.gauge} ${section.end}${section.material === "Aluminium" ? " · Aluminium" : ""}${
  section.chainSource === "no-chain" ? " · customer's chain" : section.chainSource === "plating-only" ? " · plating job" : ""}`;

const ISSUED_KEYS = ["tape", "brass", "aluminium-chain", "aluminium-teeth", "aluminium-teeth-plain", "bottom-stop", "pin-box", "two-way-pin-box", "puller", "top-stop"];

/*
 * The chain made for a section (D-118): chain rolls and the tape rolls they
 * are set on (one tape roll per chain roll), with the cut wastage, for
 * zippers and chain rolls made here from tape and brass. Not for
 * ready-made aluminium chain, the customer's chain or a plating job.
 */
function rollItems(section) {
  const made = section.end !== "Moulding" && section.material !== "Aluminium" && (section.chainSource ?? "full") === "full" && Number(section.meters) > 0;
  if (!made) return [];
  const meters = Number(section.meters) + Number(section.wastage?.meters ?? 0);
  const rolls = Number(section.rolls) + Number(section.wastage?.rolls ?? 0);
  const perRoll = rolls > 0 ? Math.round(meters / rolls) : 0;
  const label = sectionLabel(section);
  return [
    { key: "chain-roll", name: "Chain roll", unit: "Roll", total: rolls, label: `${label} · Chain roll (${n(meters, 2)} m${perRoll ? `, ${perRoll} m a roll` : ""})` },
    { key: "tape-roll", name: "Tape roll", unit: "Roll", total: rolls, label: `${label} · Tape roll (${n(Number(section.tapeKg) + Number(section.wastage?.tapeKg ?? 0), 3)} kg)` },
  ];
}

/* The items the store hands out for the costed sections (the master sheet's stock-out receipt), chain and tape rolls first. */
export function issuedItems(sections) {
  return (sections ?? []).flatMap((section) => [
    ...rollItems(section),
    ...section.items
      .filter((item) => ISSUED_KEYS.includes(item.key))
      .map((item) => ({ ...item, label: `${sectionLabel(section)} · ${item.name}` })),
  ]);
}

/*
 * Stock-out receipt · inventory issued to production. With `checkboxes`
 * (the order sheet, D-082) each row ends in a box to tick when the item is
 * handed out: tickable on screen and printed as an empty or ticked box.
 */
export function StockOutReceipt({ items, number, checkboxes = false }) {
  return (
    <Af7Section number={number} title="Stock-out receipt · inventory issued to production">
      <table className="af7__table">
        <thead><tr><th>#</th><th>Item description</th><th>Quantity issued</th><th>UOM</th><th>Item code</th><th>Rack location</th><th>Remarks</th>{checkboxes && <th>Issued</th>}</tr></thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={`${item.label}-${index}`}>
              <td className="center">{index + 1}</td>
              <td>{item.label}</td>
              <td className="num">{n(item.total, item.unit === "Pcs" ? 0 : 3)}</td>
              <td className="center">{item.unit}</td>
              <td /><td /><td />
              {checkboxes && <td className="center"><input type="checkbox" className="af7__check" aria-label={`${item.label} issued`} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </Af7Section>
  );
}

function Section({ section, number }) {
  const brass = section.material !== "Aluminium" && (section.chainSource ?? "full") === "full" && section.end !== "Moulding";
  const unit = section.countUnit === "Mtr" ? "m" : "pcs";
  const g = section.lines[0];
  // Injection moulding (D-107): pieces x the cost rate; no chain, brass or wastage.
  const moulding = section.end === "Moulding";
  return (
    <>
      {moulding && <Af7Section number={`${number}.1`} title={`${sectionLabel(section)} · lines`}>
        <table className="af7__table">
          <thead><tr><th>#</th><th>Item</th><th>Size</th><th>Qty (pcs)</th><th>Cost per pc</th></tr></thead>
          <tbody>
            {section.lines.map((line) => (
              <tr key={line.lineNo}><td className="center">{line.lineNo}</td><td>{line.productName}</td><td>{line.size}</td><td className="num">{n(line.quantity, 0)}</td><td className="num">{n(line.mouldingRate?.costPerPc, 4)}</td></tr>
            ))}
          </tbody>
        </table>
      </Af7Section>}
      {!moulding && <Af7Section number={`${number}.1`} title={`${sectionLabel(section)} · chain roll (tape) consumption`}>
        <table className="af7__table">
          <thead><tr><th>#</th><th>Item / finish</th><th>Qty ({unit})</th><th>Size</th><th>Size (cm)</th><th>Cut (cm, with margin)</th><th>Meters</th><th>Rolls</th><th>Tape (kg)</th></tr></thead>
          <tbody>
            {section.lines.map((line) => (
              <tr key={line.lineNo}>
                <td className="center">{line.lineNo}</td>
                <td>{line.productName}{line.finish ? ` · ${line.finish}` : ""}</td>
                <td className="num">{n(line.quantity, 0)}</td>
                <td>{line.size}</td>
                <td className="num">{n(line.sizeCm)}</td>
                <td className="num">{n(line.cutCm)}</td>
                <td className="num">{n(line.meters, 3)}</td>
                <td className="num">{n(line.rolls, 3)}</td>
                <td className="num">{n(line.tapeKg, 3)}</td>
              </tr>
            ))}
            <tr className="af7__total-row"><td colSpan={2}>TOTAL</td><td className="num">{n(section.pieces, 0)}</td><td colSpan={3} /><td className="num">{n(section.meters, 3)}</td><td className="num">{n(section.rolls, 3)}</td><td className="num">{n(section.tapeKg, 3)}</td></tr>
          </tbody>
        </table>
      </Af7Section>}

      {brass && !moulding && <Af7Section number={`${number}.2`} title="Brass per piece and complete order (teeth to teeth)">
        <table className="af7__table">
          <thead><tr><th>#</th><th>Teeth length (cm)</th><th>Qty</th><th>Meters per zipper</th><th>Brass per meter (g)</th><th>Per zipper (g)</th><th>Total brass (g)</th><th>Total brass (kg)</th></tr></thead>
          <tbody>
            {section.lines.map((line) => (
              <tr key={line.lineNo}>
                <td className="center">{line.lineNo}</td>
                <td className="num">{n(line.teethCm)}</td>
                <td className="num">{n(line.quantity, 0)}</td>
                <td className="num">{n(line.teethCm / 100, 4)}</td>
                <td className="num">{n(line.brassGramsPerZipper / (line.teethCm / 100), 2)}</td>
                <td className="num">{n(line.brassGramsPerZipper, 3)}</td>
                <td className="num">{n(line.brassKg * 1000, 2)}</td>
                <td className="num">{n(line.brassKg, 3)}</td>
              </tr>
            ))}
            <tr className="af7__total-row"><td colSpan={2}>TOTAL</td><td className="num">{n(section.pieces, 0)}</td><td colSpan={3} /><td className="num">{n(section.brassKg * 1000, 2)}</td><td className="num">{n(section.brassKg, 3)}</td></tr>
          </tbody>
        </table>
        {(section.end === "Open end" || section.end === "2-way open end") && <p className="af7__small" style={{ padding: "0 8px" }}>{section.end}: the teeth cut from the gap ({n(section.lines.reduce((sum, line) => sum + line.gapBrassKg, 0), 3)} kg brass) are recovered as scrap.</p>}
      </Af7Section>}

      {brass && !moulding && <Af7Section number={`${number}.3`} title="Wastage and recoverable brass scrap">
        <table className="af7__table">
          <thead><tr><th>Wastage (kg)</th><th>Wastage in rolls</th><th>Wastage in meters</th><th>Brass wastage (kg)</th><th>Tape wastage (kg)</th><th>Brass scrap (kg)</th><th>Recoverable value (PKR)</th><th>Per piece</th></tr></thead>
          <tbody>
            <tr>
              <td className="num">{n(section.wastage.kg, 3)}</td>
              <td className="num">{n(section.wastage.rolls, 5)}</td>
              <td className="num">{n(section.wastage.meters, 4)}</td>
              <td className="num">{n(section.wastage.brassKg, 5)}</td>
              <td className="num">{n(section.wastage.tapeKg, 5)}</td>
              <td className="num">{n(section.scrap.kg, 4)}</td>
              <td className="num">{pkr(section.scrap.value)}</td>
              <td className="num">{n(section.scrap.perPiece, 4)}</td>
            </tr>
          </tbody>
        </table>
        {g && <p className="af7__small" style={{ padding: "0 8px" }}>Wastage by order meters: under 1,000 m 0.04 kg, to 2,000 m 0.2 kg, above 0.1 kg per 1,000 m. Scrap recovered at the brass rate × recovery %.</p>}
      </Af7Section>}

      {section.chainSource === "no-chain" && <p className="af7__small" style={{ padding: "0 8px" }}>The customer gives the chain roll: no tape, teeth or dyeing of ours.</p>}
      {section.chainSource === "plating-only" && <p className="af7__small" style={{ padding: "0 8px" }}>Plating job on the customer&rsquo;s chain: plating per meter only.</p>}
      {!brass && !moulding && (section.chainSource ?? "full") === "full" && <p className="af7__small" style={{ padding: "0 8px" }}>{section.end === "Chain roll"
        ? "Aluminium chain roll: made here from tape and aluminium teeth (grams per meter x teeth price per kg); no brass or scrap."
        : "Aluminium: the chain is bought ready-made, costed per meter; no tape, brass or scrap of ours."}</p>}
      {section.customerSliders > 0 && <p className="af7__small" style={{ padding: "0 8px" }}>Customer&rsquo;s sliders on {n(section.customerSliders, 0)} pcs: no slider cost.</p>}
      <Af7Section number={`${number}.4`} title="Material requirement & consumption">
        <table className="af7__table">
          <thead><tr><th>Item</th><th>Required</th><th>Rejection</th><th>Total utilized</th><th>Unit price</th><th>Rejection value</th><th>Total expense</th><th>Per piece</th></tr></thead>
          <tbody>
            {section.items.map((item) => (
              <tr key={item.key}>
                <td>{item.name} ({item.unit})</td>
                <td className="num">{n(item.required, item.unit === "Pcs" ? 0 : 3)}</td>
                <td className="num">{item.rejection ? n(item.rejection, 4) : "—"}</td>
                <td className="num">{n(item.total, item.unit === "Pcs" ? 0 : 3)}</td>
                <td className="num">{n(item.unitPrice, 4)}</td>
                <td className="num">{item.rejectionValue ? pkr(item.rejectionValue) : "—"}</td>
                <td className="num">{pkr(item.expense)}</td>
                <td className="num">{n(item.perPiece, 4)}</td>
              </tr>
            ))}
            <tr className="af7__total-row"><td colSpan={5}>TOTAL</td><td className="num">{pkr(section.rejectionValue)}</td><td className="num">{pkr(section.totalExpense)}</td><td className="num">{n(section.totalExpense / section.pieces, 4)}</td></tr>
            <tr><td colSpan={6}>Less: recoverable brass scrap</td><td className="num">−{pkr(section.scrap.value)}</td><td className="num">−{n(section.scrap.perPiece, 4)}</td></tr>
            <tr className="af7__total-row"><td colSpan={6}>TOTAL MATERIAL COST AGAINST ORDER ({sectionLabel(section)})</td><td className="num">{pkr(section.materialCost)}</td><td className="num">{n(section.perPiece, 4)}</td></tr>
          </tbody>
        </table>
      </Af7Section>
    </>
  );
}

export default function CostingDocument({ data, company }) {
  const { order, sections, skipped, totals } = data;
  const issued = issuedItems(sections);

  return (
    <Af7Page
      company={company}
      title={data.quick ? "QUICK COSTING" : data.invoice ? "INVOICE COSTING" : "ORDER COSTING"}
      longTitle
      subtitle={<Af7Fields rows={[
        ...(data.recordNumber ? [["Costing no.", data.recordNumber]] : []),
        [data.quick ? "Reference" : data.invoice ? "Invoice no." : "Order no.", order.orderNumber],
        ["Dated", day(order.orderDate)],
        ["Customer", order.customerName],
      ]} />}
    >
      <p className="af7__notice">CONFIDENTIAL · internal costing, not for the customer.{data.quick || data.invoice ? " Costing only: no order, invoice or accounting entry was made." : ""}</p>
      {(data.notes ?? []).map((note) => <p key={note} className="af7__small" style={{ padding: "0 8px" }}>{note}</p>)}
      {!data.ratesConfigured && <p className="af7__small" style={{ padding: "0 8px" }}>Rates: the master costing sheet&rsquo;s defaults. Set your own in Costing rates.</p>}

      <Af7Section number="1" title="Order summary">
        <table className="af7__table">
          <thead><tr><th>Pieces</th><th>Tape (m)</th><th>Tape (kg)</th><th>Brass (kg)</th><th>Material expense</th><th>Scrap recovered</th><th>Material cost</th><th>Per piece</th><th>Order value (before GST)</th><th>Profit</th><th>Margin</th></tr></thead>
          <tbody>
            <tr>
              <td className="num">{n(totals.pieces, 0)}</td>
              <td className="num">{n(totals.meters, 2)}</td>
              <td className="num">{n(totals.tapeKg, 3)}</td>
              <td className="num">{n(totals.brassKg, 3)}</td>
              <td className="num">{pkr(totals.totalExpense)}</td>
              <td className="num">{pkr(totals.scrapValue)}</td>
              <td className="num"><strong>{pkr(totals.materialCost)}</strong></td>
              <td className="num">{n(totals.perPiece, 4)}</td>
              <td className="num">{pkr(totals.revenue)}</td>
              <td className="num"><strong>{totals.revenue > 0 ? pkr(totals.profit) : "—"}</strong></td>
              <td className="num">{totals.revenue > 0 ? `${n(totals.marginPercent, 1)}%` : "—"}</td>
            </tr>
          </tbody>
        </table>
        {skipped.length > 0 && (
          <p className="af7__small" style={{ padding: "0 8px" }}>
            Not costed: {skipped.map((row) => `line ${row.lineNo} ${row.productName} (${row.reason})`).join("; ")}
            {totals.leftOutRevenue > 0 && <> Their sale value, {pkr(totals.leftOutRevenue)}, is left out of the sale value and profit above.</>}
          </p>
        )}
      </Af7Section>

      {sections.length === 0 && <p className="af7__notice">No line could be costed. Each line needs a gauge in its item name (e.g. #5), a size and a quantity.</p>}
      {sections.map((section, index) => <Section key={sectionLabel(section) + section.countUnit} section={section} number={index + 2} />)}

      {issued.length > 0 && <StockOutReceipt items={issued} number={sections.length + 2} />}

      <div className="af7__spacer" />
    </Af7Page>
  );
}
