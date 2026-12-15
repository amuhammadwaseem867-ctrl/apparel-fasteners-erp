"use client";

/* Order history by month (D-064), on the AF7 document layout. */

import Link from "next/link";

import { Af7Fields, Af7Page, Af7Section, Af7Signatures } from "@/components/print/Af7Document";
import useApiData from "@/lib/inventory/useApiData";
import useCompany from "@/lib/useCompany";

const n = (value, digits = 0) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const monthName = (month) => new Date(`${month}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long" });
const margin = (row) => (Number(row.costedValue) > 0 ? `${n((Number(row.profit) / Number(row.costedValue)) * 100, 1)}%` : "—");

export default function MonthlySummaryPrintClient({ year }) {
  const company = useCompany();
  const { data, error } = useApiData(`/api/sales/monthly-summary?year=${encodeURIComponent(year ?? "")}`);

  if (error) return <main className="print-doc print-doc--message"><p role="alert">{error}</p><Link href="/sales/monthly-summary">Monthly summary</Link></main>;
  if (!data) return <main className="print-doc print-doc--message"><p role="status">Preparing the summary…</p></main>;
  const today = new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

  return (
    <main className="print-doc">
      <nav className="print-doc__toolbar" aria-label="Document actions">
        <Link href="/sales/monthly-summary">Monthly summary</Link>
        <button type="button" onClick={() => window.print()}>Print</button>
      </nav>
      <Af7Page company={company} title="MONTHLY ORDER SUMMARY" longTitle subtitle={<Af7Fields rows={[["Year", data.year], ["Printed", today]]} />}>
        <Af7Section number="1" title={`Orders, invoices, deliveries and payments · ${data.year}`}>
          <table className="af7__table">
            <thead><tr><th>Month</th><th>Orders</th><th>Customers</th><th>Pieces</th><th>Order value (before GST)</th><th>Invoiced</th><th>Pieces delivered</th><th>Received</th></tr></thead>
            <tbody>
              {data.months.map((row) => (
                <tr key={row.month}>
                  <td>{monthName(row.month)}</td>
                  <td className="num">{n(row.orders)}</td>
                  <td className="num">{n(row.customers)}</td>
                  <td className="num">{n(row.pieces)}</td>
                  <td className="num">{n(row.value, 2)}</td>
                  <td className="num">{n(row.invoiced, 2)}</td>
                  <td className="num">{n(row.deliveredPieces)}</td>
                  <td className="num">{n(row.received, 2)}</td>
                </tr>
              ))}
              <tr className="af7__total-row">
                <td>TOTAL</td><td className="num">{n(data.totals.orders)}</td><td /><td className="num">{n(data.totals.pieces)}</td>
                <td className="num">{n(data.totals.value, 2)}</td><td className="num">{n(data.totals.invoiced, 2)}</td>
                <td className="num">{n(data.totals.deliveredPieces)}</td><td className="num">{n(data.totals.received, 2)}</td>
              </tr>
            </tbody>
          </table>
        </Af7Section>
        <Af7Section number="2" title="Costing · value, material cost and profit">
          <table className="af7__table">
            <thead><tr><th>Month</th><th>Costings</th><th>Sale value (before GST)</th><th>Material cost</th><th>Profit</th><th>Margin</th></tr></thead>
            <tbody>
              {data.months.map((row) => (
                <tr key={row.month}>
                  <td>{monthName(row.month)}</td>
                  <td className="num">{n(row.costings)}</td>
                  <td className="num">{n(row.costedValue, 2)}</td>
                  <td className="num">{n(row.materialCost, 2)}</td>
                  <td className="num">{n(row.profit, 2)}</td>
                  <td className="num">{margin(row)}</td>
                </tr>
              ))}
              <tr className="af7__total-row">
                <td>TOTAL</td><td className="num">{n(data.totals.costings)}</td><td className="num">{n(data.totals.costedValue, 2)}</td>
                <td className="num">{n(data.totals.materialCost, 2)}</td><td className="num">{n(data.totals.profit, 2)}</td><td className="num">{margin(data.totals)}</td>
              </tr>
            </tbody>
          </table>
          <p className="af7__small" style={{ padding: "0 8px" }}>Costing figures come from the Costing history (invoices and saved quick costings); costings without prices are left out.</p>
        </Af7Section>
        <div className="af7__spacer" />
        <Af7Section number="3" title="Authorization / signature">
          <Af7Signatures roles={[["PREPARED BY"], ["CHECKED BY"], ["APPROVED BY"]]} />
        </Af7Section>
      </Af7Page>
    </main>
  );
}
