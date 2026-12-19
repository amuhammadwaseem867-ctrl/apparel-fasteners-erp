"use client";

/*
 * Injection moulding INVOICE (D-079): the AF7 invoice layout with the
 * moulding item table (Sr#, Product, Image, Color, Size, Unit, Quantity,
 * Rate, Amount). Sales tax (GST 18%) or non sales tax, from the order.
 * It is a printout of the moulding order: it is not posted to the zipper
 * invoices, receivables or ledger.
 */

import Link from "next/link";

import { Af7Fields, Af7Page, Af7Section, Af7Stamp } from "@/components/print/Af7Document";
import MouldingLines from "@/components/print/MouldingLines";
import { formatAmount } from "@/lib/formatters/formatters";
import useApiData from "@/lib/inventory/useApiData";
import { invoiceBank } from "@/config/company";
import useCompany from "@/lib/useCompany";

const day = (value) => (value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");
const addDays = (value, days) => {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

export default function MouldingInvoiceClient({ id }) {
  const company = useCompany();
  const { data: order, error } = useApiData(`/api/moulding/orders/${encodeURIComponent(id)}`);
  if (error) return <main className="print-doc print-doc--message"><p role="alert">{error}</p><Link href="/moulding/orders">Back to moulding orders</Link></main>;
  if (!order) return <main className="print-doc print-doc--message"><p role="status">Loading invoice…</p></main>;
  const salesTax = order.invoiceType === "SALES_TAX";
  const bank = invoiceBank(company, salesTax ? "SALES_TAX" : "NON_TAX");
  const paymentTerms = order.paymentTermsDays ? `${order.paymentTermsDays} days from invoice date` : company.paymentTerms;

  return (
    <main className="print-doc">
      <nav className="print-doc__toolbar" aria-label="Document actions">
        <Link href={`/moulding/orders/${order.id}`}>Back to order</Link>
        <button type="button" onClick={() => window.print()}>Print</button>
      </nav>
      <Af7Page
        company={company}
        title={salesTax ? "SALES TAX INVOICE" : "NON SALES TAX INVOICE"}
        longTitle={!salesTax}
        showTaxRegistration={false}
        onePage
        // D-086: the date (and on a sales tax invoice the NTN) are in the invoice details below.
        subtitle={<Af7Fields rows={[["Invoice no.", order.orderNumber]]} />}
      >
        {order.status === "DRAFT" && <p className="af7__notice">DRAFT: the order is not confirmed. This is not a valid invoice.</p>}
        {order.status === "CANCELLED" && <p className="af7__notice">CANCELLED: this invoice is void.</p>}

        <div className="af7__two">
          <Af7Section title="Consignee">
            <Af7Fields rows={[
              ["Customer PO #", order.customerPo],
              ["Consignee", order.customerName],
              ["Address", order.customerAddress],
              ["Contact #", order.customerPhone],
              ["Contact person", order.customerContactPerson],
              ...(salesTax ? [["NTN #", order.customerNtn], ["STRN #", order.customerStrn]] : []),
            ]} />
          </Af7Section>
          <Af7Section title="Invoice details">
            <Af7Fields rows={[
              ["Date", day(order.orderDate)],
              ["Order no.", order.orderNumber],
              ["Due date", day(addDays(order.orderDate, order.paymentTermsDays))],
              ...(salesTax ? [["NTN #", company.taxRegistration]] : []),
            ]} />
          </Af7Section>
        </div>

        <Af7Section title="Product / item details">
          <MouldingLines lines={order.lines} priced />
          <table className="af7__totals">
            <tbody>
              {salesTax ? (
                <>
                  <tr><th>Total amount before GST</th><td>{formatAmount(order.subtotal)}</td></tr>
                  <tr><th>GST 18%</th><td>{formatAmount(order.taxTotal)}</td></tr>
                  <tr className="af7__strong"><th>Total amount including GST</th><td>{formatAmount(order.totalAmount)}</td></tr>
                </>
              ) : <tr className="af7__strong"><th>Total amount</th><td>{formatAmount(order.totalAmount)}</td></tr>}
            </tbody>
          </table>
        </Af7Section>

        <div className="af7__two">
          <Af7Section title="Commercial terms">
            <Af7Fields rows={[["Production time", company.productionTime], ["Payment terms", paymentTerms], ["Shipment terms", company.shipmentTerms], ["Shipment mode", company.shipmentMode]]} />
          </Af7Section>
          <Af7Section title="Shipment details">
            <Af7Fields rows={[["Port of loading", company.portOfLoading], ["Port of discharge", ""], ["Country of origin", company.countryOfOrigin]]} />
          </Af7Section>
        </div>

        <div className="af7__spacer" />
        <Af7Section title="Bank / payment details">
          <div className="af7__bank">
            <Af7Fields rows={[["Bank name", bank.bankName], ["Account name", bank.accountName], ["Account no.", bank.accountNumber], ["IBAN", bank.iban],
              ...(bank.bankCode ? [["Bank code", bank.bankCode]] : []), ...(bank.branchCode ? [["Branch code", bank.branchCode]] : []), ["Branch / address", bank.bankBranch]]} />
            <Af7Stamp />
            <div className="af7__signature">
              <strong>CUSTOMER ACKNOWLEDGEMENT</strong>
              <span className="af7__sign-line">Signature</span>
            </div>
          </div>
        </Af7Section>
        {order.notes && <p style={{ whiteSpace: "pre-line" }}><strong>Notes:</strong> {order.notes}</p>}
      </Af7Page>
    </main>
  );
}
