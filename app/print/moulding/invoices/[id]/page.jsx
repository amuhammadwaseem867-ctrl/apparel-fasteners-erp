import MouldingInvoiceClient from "./MouldingInvoiceClient";

export default async function PrintPage({ params }) {
  const { id } = await params;

  return <MouldingInvoiceClient id={id} />;
}

export const instant = false;
