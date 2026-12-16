import MouldingOrderSheetClient from "./MouldingOrderSheetClient";

export default async function PrintPage({ params }) {
  const { id } = await params;

  return <MouldingOrderSheetClient id={id} />;
}

export const instant = false;
