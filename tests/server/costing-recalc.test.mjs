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

test("D-087: sliders sold alone at their own price; every invoice in PKR", async () => {
  const { invoiceCosting, savedInvoice } = await import("../../server/costing/costing.service.ts");
  const { DEFAULT_COSTING_RATES } = await import("../../server/costing/costing-rules.ts");
  const withGauge = (patch) => ({ ...DEFAULT_COSTING_RATES, gauges: DEFAULT_COSTING_RATES.gauges.map((g) => (g.gauge === "4.5" ? { ...g, ...patch } : g)) });
  const invoice = (lines, usd = false) => ({ number: "T-1", date: "2026-12-12", customerName: "", kind: "", usd, notes: [], lines });
  // Sliders sold alone: not costed without a price, costed with one.
  const sliders = invoice([{ productName: "4.5 SS Slider", size: "", finish: "Antique Silver", tapeColor: "", unit: "Pcs", quantity: 10000, amount: 40000 }]);
  assert.equal(invoiceCosting(sliders, withGauge({})).notCostedRevenue, 40000);
  const costing = invoiceCosting(sliders, withGauge({ sliderPerPc: 2.5 }));
  assert.equal(costing.totals.revenue, 40000);
  assert.ok(Math.abs(costing.totals.materialCost - 25000) < 1);
  // A sheet once read as dollars is valued in PKR, and the old note goes.
  const saved = { notes: ["Prices are in US dollars: value and profit are left out."], order: { lines: [{ productName: "#5 Metal Zipper Open End with DA Slider", size: "25 Inch", finish: "Antique Brass", unit: "Pcs", quantity: 140, amount: 30800 }] } };
  const again = savedInvoice({ recordNumber: "QC-1", reference: "AF-26-1145", documentDate: "2026-08-19", customerName: "Agility" }, saved);
  assert.equal(again.usd, false);
  const recosted = invoiceCosting(again, DEFAULT_COSTING_RATES);
  assert.equal(recosted.totals.revenue, 30800);
  assert.ok(!recosted.data.notes.some((note) => /dollar/i.test(note)));
  assert.equal(invoiceCosting(invoice(saved.order.lines.map((l) => ({ ...l, tapeColor: "" })), true), DEFAULT_COSTING_RATES).totals.revenue, 30800);
});
