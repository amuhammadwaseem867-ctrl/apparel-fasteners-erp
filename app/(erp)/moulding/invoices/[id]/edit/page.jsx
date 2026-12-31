import MouldingInvoiceEdit from "@/components/moulding/InvoiceEdit";

/* Edit a moulding invoice (D-117). */
export default async function EditMouldingInvoicePage({ params }) {
  const { id } = await params;
  return <MouldingInvoiceEdit id={id} />;
}

export const instant = false;
