import MouldingOrderView from "@/components/moulding/OrderView";

export default async function MouldingOrderPage({ params }) {
  const { id } = await params;

  return <MouldingOrderView id={id} />;
}

export const instant = false;
