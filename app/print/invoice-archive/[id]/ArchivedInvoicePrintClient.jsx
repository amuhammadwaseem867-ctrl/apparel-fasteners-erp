"use client";

/* An archived invoice / proforma / order sheet (D-090), printed in the AF7 layout as it was written. */

import Link from "next/link";

import { Af7Fields, Af7Page, Af7Section } from "@/components/print/Af7Document";
import useApiData from "@/lib/inventory/useApiData";
import useCompany from "@/lib/useCompany";

const TITLES = { SALES_TAX: "SALES TAX INVOICE", NON_TAX: "NON SALES TAX INVOICE", PROFORMA: "PROFORMA INVOICE", ORDER_SHEET: "ORDER SHEET" };
const day = (value) => (value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");
const n = (value, digits = 2) => (value === "" || value === null || value === undefined ? "" : Number(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const qty = (value) => Number(value).toLocaleString("en-US", { maximumFractionDigits: 3 });

export default function ArchivedInvoicePrintClient({ id }) {
  const company = useCompany();
  const { data: doc, error } = useApiData(`/api/finance/invoice-archive/${encodeURIComponent(id)}`);
  if (error) return <main className="print-doc print-doc--message"><p role="alert">{error}</p><Link href="/finance/invoices">Back to invoices</Link></main>;
  if (!doc) return <main className="print-doc print-doc--message"><p role="status">Loading…</p></main>;
  const priced = doc.lines.some((line) => line.amount !== "");
  const money = doc.currency === "USD" ? (value) => `$ ${n(value)}` : n;
  const units = [...new Set(doc.lines.map((line) => line.unit))];
  const hasTape = doc.lines.some((line) => line.tapeColor);
  const hasFinish = doc.lines.some((line) => line.finish);

  return (
    <main className="print-doc">
      <nav className="print-doc__toolbar" aria-label="Document actions">
        {/* D-116: injection moulding's documents go back to Moulding invoices. */}
        {/^INJ-/i.test(doc.number) ? <Link href="/moulding/invoices">Back to moulding invoices</Link> : <Link href="/finance/invoices">Back to invoices</Link>}
        <button type="button" onClick={() => window.print()}>Print</button>
        <a href={`/api/finance/invoice-archive/${id}/excel`} download>Download Excel</a>
        <Link href={`/print/invoice-archive/${id}/order-sheet`}>Order sheet</Link>
      </nav>
      {/* Like the ERP invoices (D-085, D-086): one page; the header shows the number, the date is in the details. */}
      <Af7Page company={company} title={TITLES[doc.kind] ?? "INVOICE"} longTitle={doc.kind === "NON_TAX"} onePage subtitle={<Af7Fields rows={[["Invoice no.", doc.number]]} />}>
        <div className="af7__two">
          <Af7Section title="Consignee">
            <Af7Fields rows={[
              ["Customer PO #", doc.customerPo], ["Consignee", doc.customerName], ["Address", doc.customerAddress], ["Contact #", doc.customerPhone],
              ["Contact person", doc.customerContact], ["NTN #", doc.customerNtn], ["STRN #", doc.customerStrn],
            ]} />
          </Af7Section>
          <Af7Section title="Document details">
            <Af7Fields rows={[["Date", day(doc.documentDate)], ["Currency", doc.currency], ...(doc.kind === "SALES_TAX" ? [["NTN #", company.taxRegistration]] : [])]} />
          </Af7Section>
        </div>

        <Af7Section title="Product / item details">
          <table className="af7__table">
            <thead>
              <tr><th>#</th><th>Description</th>{hasTape && <th>Tape color</th>}{hasFinish && <th>Finish</th>}<th>Size</th><th>Unit</th><th>Qty</th>{priced && <><th>Rate</th><th>Amount</th></>}</tr>
            </thead>
            <tbody>
              {doc.lines.map((line) => (
                <tr key={line.id}>
                  <td className="center">{line.lineNo}</td>
                  <td>{line.description}{line.po ? <small> · PO {line.po}</small> : null}</td>
                  {hasTape && <td>{line.tapeColor}</td>}
                  {hasFinish && <td>{line.finish}</td>}
                  <td>{line.size}</td>
                  <td className="center">{line.unit}</td>
                  <td className="num">{qty(line.quantity)}</td>
                  {priced && <><td className="num">{n(line.rate, 2)}</td><td className="num">{line.amount === "" ? "" : money(line.amount)}</td></>}
                </tr>
              ))}
              <tr className="af7__total-row">
                <td colSpan={4 + (hasTape ? 1 : 0) + (hasFinish ? 1 : 0)}>TOTAL{units.length === 1 ? ` (${units[0]})` : ""}</td>
                <td className="num">{units.length === 1 ? qty(doc.lines.reduce((sum, line) => sum + Number(line.quantity), 0)) : ""}</td>
                {priced && <><td /><td className="num">{money(doc.subtotal)}</td></>}
              </tr>
            </tbody>
          </table>
          {priced && (
            <table className="af7__totals">
              <tbody>
                <tr><th>Total amount before GST</th><td>{money(doc.subtotal)}</td></tr>
                {Number(doc.taxTotal) > 0 && <tr><th>GST</th><td>{money(doc.taxTotal)}</td></tr>}
                <tr className="af7__strong"><th>{Number(doc.taxTotal) > 0 ? "Total amount including GST" : "Total amount"}</th><td>{money(doc.totalAmount)}</td></tr>
              </tbody>
            </table>
          )}
        </Af7Section>

        <div className="af7__spacer" />
        <Af7Section title="Bank / payment details">
          <div className="af7__bank">
            <Af7Fields rows={[["Bank name", company.bankName], ["Account name", company.accountName], ["Account no.", company.accountNumber], ["IBAN", company.iban],
              ...(company.bankCode ? [["Bank code", company.bankCode]] : []), ...(company.branchCode ? [["Branch code", company.branchCode]] : []), ["Branch / address", company.bankBranch]]} />
          </div>
        </Af7Section>
        {doc.notes && <p className="print-doc__no-print-note" style={{ whiteSpace: "pre-line", fontSize: 11 }}><strong>Notes:</strong> {doc.notes}</p>}
      </Af7Page>
    </main>
  );
}
