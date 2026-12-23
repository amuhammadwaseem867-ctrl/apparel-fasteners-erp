import { redirect } from "next/navigation";

/* The invoices from before the ERP are in the one invoices list now (D-100). */
export default function InvoiceArchivePage() {
  redirect("/finance/invoices");
}
