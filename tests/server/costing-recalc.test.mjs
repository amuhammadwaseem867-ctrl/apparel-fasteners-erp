import assert from "node:assert/strict";
import test from "node:test";

// The service module needs a database address to load; these tests never connect.
process.env.DATABASE_URL ??= "postgresql://u:p@127.0.0.1:5432/unused";

const { savedInvoice, invoiceCosting, invoiceCostingSchema, monthOf } = await import("../../server/costing/costing.service.ts");
const { DEFAULT_COSTING_RATES } = await import("../../server/costing/costing-rules.ts");

const record = { recordNumber: "QC-2026-000300", reference: "AF-26-1202", documentDate: "2026-11-18", customerName: "Test" };
const messy = {
  notes: ["x".repeat(450), "Not costed lines are worth 10.00 (before sales tax), kept apart from the profit."],
  order: { lines: [
    { productName: "#5 Metal Zipper Close End", size: "7 Inch", finish: "Antique Brass", unit: "Pcs", quantity: "1,000", amount: "25,000" },
    { productName: "", quantity: 0, amount: null },
    { productName: "#4.5 YG Auto Gap Chain Roll", unit: "Mtr", quantity: 200, amount: -5 },
  ] },
};

test("old strict parse would throw on this record (the reported break)", () => {
  const notes = messy.notes;
  assert.throws(() => invoiceCostingSchema.shape.invoices.element.parse({ number: record.reference, date: record.documentDate, notes, lines: messy.order.lines }));
});

test("new recalculation reads it and costs it", () => {
  const invoice = savedInvoice(record, messy);
  assert.equal(invoice.lines[0].quantity, 1000);
  assert.equal(invoice.lines[0].amount, 25000);
  assert.equal(invoice.lines[2].amount, null);
  assert.equal(invoice.notes.length, 1);
  const costing = invoiceCosting(invoice, DEFAULT_COSTING_RATES);
  assert.ok(costing.totals.materialCost > 0);
  assert.equal(costing.totals.revenue, 25000);
});

test("month of a costing date", () => {
  assert.equal(monthOf("2026-11-18"), "2026-11");
  assert.equal(monthOf("bad"), null);
});

test("a long pasted search is cut to 120 characters, not refused", async () => {
  const { costingRecordQuerySchema } = await import("../../server/costing/costing.service.ts");
  const parsed = costingRecordQuerySchema.parse({ search: `  ${"AF-26-1183 ".repeat(40)}` });
  assert.equal(parsed.search.length, 120);
});

test("a costing date must be a real date (D-083)", async () => {
  const { costingRecordEditSchema } = await import("../../server/costing/costing.service.ts");
  assert.ok(costingRecordEditSchema.safeParse({ documentDate: "2026-11-18" }).success);
  assert.ok(!costingRecordEditSchema.safeParse({ documentDate: "18-11-2026" }).success);
  assert.ok(!costingRecordEditSchema.safeParse({ documentDate: "2026-13-40" }).success);
});
