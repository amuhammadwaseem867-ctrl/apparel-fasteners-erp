"use client";

/* Injection moulding ORDER SHEET (D-079): no customer prices; Sr#, Product, Image, Color, Size, Unit, Quantity. */

import Link from "next/link";

import { Af7Fields, Af7Page, Af7Section, Af7Signatures } from "@/components/print/Af7Document";
import MouldingLines from "@/components/print/MouldingLines";
import useApiData from "@/lib/inventory/useApiData";
import useCompany from "@/lib/useCompany";

const day = (value) => (value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");

export default function MouldingOrderSheetClient({ id }) {
  const company = useCompany();
  const { data: order, error } = useApiData(`/api/moulding/orders/${encodeURIComponent(id)}`);
  if (error) return <main className="print-doc print-doc--message"><p role="alert">{error}</p><Link href="/moulding/orders">Back to moulding orders</Link></main>;
  if (!order) return <main className="print-doc print-doc--message"><p role="status">Loading order sheet…</p></main>;

  return (
    <main className="print-doc">
      <nav className="print-doc__toolbar" aria-label="Document actions">
        <Link href={`/moulding/orders/${order.id}`}>Back to order</Link>
        <button type="button" onClick={() => window.print()}>Print</button>
      </nav>
      <Af7Page
        company={company}
        title="ORDER SHEET"
        subtitle={<Af7Fields rows={[["Order no.", order.orderNumber], ["Dated", day(order.orderDate)], ["Delivery date", day(order.deliveryDate)]]} />}
      >
        <p style={{ margin: "0 0 10px", padding: "6px 10px", border: "1px solid #1f2a44", color: "#1f2a44", fontWeight: 700, letterSpacing: "0.08em", fontSize: 12 }}>INJECTION MOULDING</p>
        {order.status === "DRAFT" && <p className="af7__notice">NOT CONFIRMED: this order is still a draft.</p>}
        {order.status === "CANCELLED" && <p className="af7__notice">CANCELLED: do not produce.</p>}
        <Af7Section number="1" title="Order details">
          <MouldingLines lines={order.lines} />
          {order.notes && <p style={{ whiteSpace: "pre-line" }}><strong>Remarks:</strong> {order.notes}</p>}
        </Af7Section>
        <div className="af7__spacer" />
        <Af7Section number="2" title="Authorization / signature">
          <Af7Signatures roles={[["PREPARED BY"], ["CHECKED BY"], ["AUTHORIZED BY"]]} />
        </Af7Section>
      </Af7Page>
    </main>
  );
}
