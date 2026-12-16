import MouldingOrderForm from "@/components/moulding/OrderForm";

export default async function EditMouldingOrderPage({ params }) {
  const { id } = await params;

  return <MouldingOrderForm orderId={id} />;
}

export const instant = false;
