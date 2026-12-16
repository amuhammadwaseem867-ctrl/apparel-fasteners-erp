/*
 * The injection moulding item table (D-079), shared by its order sheet and
 * invoice: Sr#, Product, Image, Color, Size, Unit, Quantity (and Rate, Amount
 * on the invoice).
 */

import { formatAmount } from "@/lib/formatters/formatters";

const qty = (value) => Number(value ?? 0).toLocaleString("en-US", { maximumFractionDigits: 3 });

export default function MouldingLines({ lines, priced = false }) {
  const units = [...new Set(lines.map((line) => line.unit))];
  const total = lines.reduce((sum, line) => sum + Number(line.quantity), 0);
  return (
    <table className="af7__table">
      <colgroup>
        {priced
          ? <><col style={{ width: "5%" }} /><col style={{ width: "27%" }} /><col style={{ width: "11%" }} /><col style={{ width: "11%" }} /><col style={{ width: "9%" }} /><col style={{ width: "7%" }} /><col style={{ width: "9%" }} /><col style={{ width: "9%" }} /><col style={{ width: "12%" }} /></>
          : <><col style={{ width: "6%" }} /><col style={{ width: "36%" }} /><col style={{ width: "13%" }} /><col style={{ width: "14%" }} /><col style={{ width: "11%" }} /><col style={{ width: "8%" }} /><col style={{ width: "12%" }} /></>}
      </colgroup>
      <thead>
        <tr><th>Sr#</th><th>Product</th><th>Image</th><th>Color</th><th>Size</th><th>Unit</th><th>Quantity</th>{priced && <><th>Rate</th><th>Amount</th></>}</tr>
      </thead>
      <tbody>
        {lines.map((line) => (
          <tr key={line.id}>
            <td className="center">{line.lineNo}</td>
            <td>{line.productName}</td>
            {/* eslint-disable-next-line @next/next/no-img-element -- the item's small data URL */}
            <td className="center">{line.image ? <img src={line.image} alt="" style={{ height: 38, maxWidth: "100%", objectFit: "contain" }} /> : ""}</td>
            <td>{line.color}</td>
            <td>{line.size}</td>
            <td className="center">{line.unit}</td>
            <td className="num">{qty(line.quantity)}</td>
            {priced && <><td className="num">{Number(line.unitPrice) ? formatAmount(line.unitPrice) : ""}</td><td className="num">{Number(line.lineTotal) ? formatAmount(line.lineTotal) : ""}</td></>}
          </tr>
        ))}
        <tr className="af7__total-row">
          <td colSpan={6}>TOTAL{units.length === 1 ? ` (${units[0]})` : ""}</td>
          <td className="num">{units.length === 1 ? qty(total) : ""}</td>
          {priced && <><td /><td className="num">{formatAmount(lines.reduce((sum, line) => sum + Number(line.lineTotal), 0))}</td></>}
        </tr>
      </tbody>
    </table>
  );
}
