import ArchivedInvoicePrintClient from "./ArchivedInvoicePrintClient";

export default async function PrintPage({ params }) {
  const { id } = await params;

  return <ArchivedInvoicePrintClient id={id} />;
}

export const instant = false;
