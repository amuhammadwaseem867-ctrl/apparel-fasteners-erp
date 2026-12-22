/*
 * The stock report's layout (D-093): AF7's "Stock Report" workbook, kept
 * section by section in the order the workbook has them. An item belongs
 * to a section by its description field (the section title). Kinds:
 *   pieces  sliders, stops, bottoms, pin boxes: pieces per kg, KG and pieces
 *   chain   chain rolls: metres per roll, metres and rolls
 *   tape    tape libraries: book page, shade, KG
 */

export const STOCK_REPORT_SECTIONS = [
  { title: "4.5 # YG Sliders", kind: "pieces" },
  { title: "Stainless Steel", kind: "pieces" },
  { title: "4.5 # Top & Bottom", kind: "pieces" },
  { title: "3 # Sliders", kind: "pieces" },
  { title: "5 # Top & Bottom", kind: "pieces" },
  { title: "5 # Pin Box", kind: "pieces" },
  { title: "Two Way Pin Box", kind: "pieces" },
  { title: "4.5 # Chain Roll (Y-Cut) Long Chain Roll", kind: "chain" },
  { title: "4.5 # Chain Roll (Y-Cut) Auto Gap Chain Roll", kind: "chain" },
  { title: "5 # Chain Roll", kind: "chain" },
  { title: "4.5 # Tape Library", kind: "tape" },
  { title: "5 # Tape Library", kind: "tape" },
];

/* Categories the stock report covers: their stock is the report's (D-093). */
export const STOCK_REPORT_CATEGORIES = ["Sliders", "Top Stops", "Bottom", "Pin Box", "Two Pins", "Chain Roll", "Tape"];

/* Numbers first in order, then letter codes (B-1, C-101) by letter and number. */
export function compareStockReportSku(a, b) {
  const key = (sku) => {
    const match = /^([A-Za-z]*)-?(\d+)/.exec(sku) ?? ["", "", "0"];
    return [match[1].toUpperCase(), Number(match[2])];
  };
  const [pa, na] = key(a);
  const [pb, nb] = key(b);
  if (pa !== pb) return pa === "" ? -1 : pb === "" ? 1 : pa.localeCompare(pb);
  return na - nb || a.localeCompare(b);
}
