import MonthlySummaryPrintClient from "./MonthlySummaryPrintClient";

export default async function PrintPage({ searchParams }) {
  const { year } = await searchParams;

  return <MonthlySummaryPrintClient year={year} />;
}

export const instant = false;
