/*
 * Injection moulding (D-079): a separate section from the zipper business.
 *
 * MOULDING_STAGES is a PLACEHOLDER: the owner has not confirmed the
 * moulding process yet. Change the list here (keys, labels, order) when it
 * is confirmed; an order only stores the key of the stage it is at, so a
 * stage that is renamed keeps working and one that is removed shows its key.
 */

export const MOULDING_STAGES = [
  { key: "order-received", label: "Order received" },
  { key: "production", label: "Production (moulding)" },
  { key: "quality-check", label: "Quality check" },
  { key: "packing", label: "Packing" },
  { key: "delivered", label: "Delivered" },
];

export const MOULDING_STAGE_KEYS = MOULDING_STAGES.map((stage) => stage.key);
export const mouldingStageLabel = (key) => MOULDING_STAGES.find((stage) => stage.key === key)?.label ?? key ?? "—";

/* Item kinds in the moulding inventory. */
export const MOULDING_KINDS = [
  { key: "PRODUCT", label: "Products" },
  { key: "RAW_MATERIAL", label: "Raw material" },
];

/* Suggested categories; any other name can be typed. */
export const MOULDING_PRODUCT_CATEGORIES = ["Tipping", "Wax tagstring", "Tagstring", "Other"];
export const MOULDING_MATERIAL_CATEGORIES = ["Plastic granules", "Masterbatch (colour)", "String", "Wax", "Other"];

export const MOULDING_UNITS = ["Pcs", "Dozen", "Gross", "Kg", "Mtr", "Roll", "Set"];

export const MOULDING_ORDER_STATUS_LABELS = { DRAFT: "Draft", CONFIRMED: "Confirmed", CANCELLED: "Cancelled" };
