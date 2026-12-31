"use client";

/*
 * The ORDER SHEET of an invoice made before the ERP (D-118), as the ERP's
 * order sheet (D-082): the invoice no., PO no. and date, the lines without
 * prices, and below the stock-out receipt (chain rolls, tape rolls, tape,
 * brass, stops, pin boxes, sliders …) worked out from the lines' costing,
 * with a box per row to tick as each item is handed out.
 */

import Link from "next/link";

import { Af7Fields, Af7Page, Af7Section } from "@/components/print/Af7Document";
import { StockOutReceipt, issuedItems } from "@/components/print/CostingDocument";
import useApiData from "@/lib/inventory/useApiData";
import useCompany from "@/lib/useCompany";

const day = (value) => (value ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");
const qty = (value) => Number(value).toLocaleString("en-US", { maximumFractionDigits: 3 });

export default function ArchivedOrderSheetClient({ id }) {
  const company = useCompany();
  const { data: doc, error } = useApiData(`/api/finance/invoice-archive/${encodeURIComponent(id)}`);
  const costing = useApiData(`/api/finance/invoice-archive/${encodeURIComponent(id)}/costing`);
  const backHref = `/print/invoice-archive/${encodeURIComponent(id)}`;

  if (error) return <main className="print-doc print-doc--message"><p role="alert">{error}</p><Link href="/finance/invoices">Back to invoices</Link></main>;
  if (!doc) return <main className="print-doc print-doc--message"><p role="status">Loading order sheet…</p></main>;

  const total = doc.lines.reduce((sum, line) => sum + Number(line.quantity), 0);
  const units = [...new Set(doc.lines.map((line) => line.unit))];
  const issued = issuedItems(costing.data?.sections);
  const notCosted = costing.data?.skipped ?? [];

  return (
    <main className="print-doc">
      <nav className="print-doc__toolbar" aria-label="Document actions">
        <Link href={backHref}>Back to invoice</Link>
        <button type="button" onClick={() => window.print()}>Print</button>
      </nav>
      <Af7Page
        company={company}
        title="ORDER SHEET"
        onePage
        subtitle={<Af7Fields rows={[["Invoice no.", doc.number], ["PO no.", doc.customerPo || "—"], ["Dated", day(doc.documentDate)]]} />}
      >
        <Af7Section number="1" title="Order details">
          <table className="af7__table">
            <colgroup>
              <col style={{ width: "5%" }} /><col style={{ width: "35%" }} /><col style={{ width: "19%" }} /><col style={{ width: "12%" }} /><col style={{ width: "9%" }} /><col style={{ width: "7%" }} /><col style={{ width: "13%" }} />
            </colgroup>
            <thead>
              <tr><th>#</th><th>Description</th><th>Tape color</th><th>Finish</th><th>Size</th><th>Unit</th><th>Quantity</th></tr>
            </thead>
            <tbody>
              {doc.lines.map((line, index) => (
                <tr key={line.id}>
                  <td className="center">{index + 1}</td>
                  <td>{line.description}</td>
                  <td>{line.tapeColor}</td>
                  <td>{line.finish}</td>
                  <td>{line.size}</td>
                  <td className="center">{line.unit}</td>
                  <td className="num">{qty(line.quantity)}</td>
                </tr>
              ))}
              <tr className="af7__total-row"><td colSpan={6}>TOTAL{units.length === 1 ? ` (${units[0]})` : ""}</td><td className="num">{units.length === 1 ? qty(total) : ""}</td></tr>
            </tbody>
          </table>
        </Af7Section>

        {issued.length > 0 && <StockOutReceipt items={issued} number="2" checkboxes />}
        {!costing.data && !costing.error && <p className="af7__small" role="status">Working out the material to issue…</p>}
        {costing.data && notCosted.length > 0 && (
          <p className="af7__small print-doc__no-print-note">Not in the stock-out receipt (no costing rates): {notCosted.map((row) => `line ${row.lineNo} ${row.productName}`).join("; ")}.</p>
        )}
        <div className="af7__spacer" />
      </Af7Page>
    </main>
  );
}
