/* ERP invoices and the invoices from before the ERP (D-092), one click apart. */

import Link from "next/link";

export default function InvoiceTabs({ active }) {
  const tab = (key, href, label) => (
    <Link href={href} aria-current={active === key ? "page" : undefined} className={`inv-link-button${active === key ? " inv-link-button--primary" : ""}`}>{label}</Link>
  );
  return (
    <nav aria-label="Invoices" style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 12px" }}>
      {tab("erp", "/finance/invoices", "ERP invoices")}
      {tab("before", "/finance/invoice-archive", "Before the ERP (Aug–Dec 2026)")}
    </nav>
  );
}
