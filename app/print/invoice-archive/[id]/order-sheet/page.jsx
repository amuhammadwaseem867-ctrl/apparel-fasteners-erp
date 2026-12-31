import ArchivedOrderSheetClient from "./ArchivedOrderSheetClient";

export default async function PrintPage({ params }) {
  const { id } = await params;

  return <ArchivedOrderSheetClient id={id} />;
}

export const instant = false;
