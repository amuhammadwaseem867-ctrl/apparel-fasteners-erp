/*
 * D-093: the stock report becomes the stock of the categories it covers,
 * in its own pattern; other categories are not touched; a dry run changes
 * nothing; loading it again changes nothing.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { db } from "../../server/core/database/client.ts";
import { createLocation, createWarehouse, postStockDocument } from "../../server/inventory/inventory.service.ts";
import { stockDocumentInputSchema } from "../../server/inventory/inventory.validation.ts";
import { getStockReport, itemFromReport, loadStockReport } from "../../server/inventory/stock-report.service.ts";
import { createProduct, getProduct } from "../../server/products/product.service.ts";

const run = `SR${Date.now().toString(36).toUpperCase()}`;
const actor = randomUUID();
const stockOf = async (id) => Number((await db.runtime().query(db.raw.sql`select coalesce(sum("onHand"), 0)::text as n from erp_stock_balances where "productId" = ${id}::uuid`.returnsRow({ n: "pg/text@1" }).build()))[0].n);

test("report rows become items in the report's pattern", () => {
  const slider = itemFromReport({ sku: "500001", section: "4.5 # YG Sliders", kind: "pieces", name: "4.5 YG Sliders", logo: "Orignal Logo", colour: "Antique Silver", material: "Brass", placement: "", page: "", shade: "", size: "4.5", piecesPerKg: 435, rollMeters: null, unitPrice: 9, quantity: 105 });
  assert.deepEqual([slider.category, slider.unit, slider.logoType, slider.finish, slider.description, slider.location, slider.unitWeightGrams.toFixed(4)],
    ["Sliders", "Pcs", "Orignal Logo", "Antique Silver", "4.5 # YG Sliders", "General", "2.2989"]);
  const tape = itemFromReport({ sku: "1051", section: "4.5 # Tape Library", kind: "tape", name: "4.5 # Tape", logo: "Standard", colour: "Blue", material: "Polyester", placement: "", page: "Page #1", shade: "Ice / Powder Blue", size: "4.5", piecesPerKg: null, rollMeters: null, unitPrice: 487.5, quantity: 0.84 });
  assert.deepEqual([tape.category, tape.unit, tape.itemType, tape.color, tape.variant, tape.finish], ["Tape", "Kgs", "Page #1", "Blue", "Ice / Powder Blue", null]);
  const chain = itemFromReport({ sku: "500135", section: "4.5 # Chain Roll (Y-Cut) Long Chain Roll", kind: "chain", name: "4.5 # Chain Roll Black-Y Cut", logo: "Long Cain", colour: "Mate Silver", material: "Brass", placement: "", page: "", shade: "", size: "4.5", piecesPerKg: null, rollMeters: 200, unitPrice: null, quantity: 74 });
  assert.deepEqual([chain.category, chain.unit, chain.itemType, chain.variant], ["Chain Roll", "Mtr", "Long Chain", "200 m roll"]);
  assert.equal(itemFromReport({ ...slider, sku: "x", kind: "pieces", name: "5# Box Two Way", logo: "", colour: "", page: "", shade: "", placement: "", piecesPerKg: null, unitPrice: null, quantity: 1, section: "Two Way Pin Box", material: "", size: "5", rollMeters: null }).category, "Pin Box");
});

test("stock report: dry run changes nothing; the load sets the covered stock, archives the rest, keeps other categories", async () => {
  const warehouse = await createWarehouse({ code: `W-${run}`, name: "Main", warehouseType: "GENERAL" }, actor);
  const shelf = await createLocation({ warehouseId: warehouse.id, code: `S-${run}`, name: `Shelf ${run}` }, actor);
  const post = (productId, quantity) => postStockDocument(stockDocumentInputSchema.parse({ documentType: "STOCK_IN", idempotencyKey: randomUUID(), reason: "Test", lines: [{ productId, locationId: shelf.id, quantity }] }), actor);
  const oldSlider = await createProduct({ sku: `OLD-${run}`, name: `Old slider ${run}`, category: "Sliders", productType: "Raw Material", unit: "Pcs", unitPrice: 0, status: "ACTIVE", minimumStock: 0 }, actor);
  const teeth = await createProduct({ sku: `TEE-${run}`, name: `Teeth ${run}`, category: "Teeth", productType: "Raw Material", unit: "Kgs", unitPrice: 0, status: "ACTIVE", minimumStock: 0 }, actor);
  await post(oldSlider.id, 500);
  await post(teeth.id, 12);

  const data = {
    asOf: "2026-11-30",
    items: [
      { sku: `${run}-1`, section: "4.5 # YG Sliders", kind: "pieces", name: "4.5 YG Sliders", logo: "Logo", colour: "Antique Brass", material: "Brass", placement: `Shelf ${run}`, size: "4.5", piecesPerKg: 480, unitPrice: 9.5, quantity: 1200 },
      { sku: `${run}-2`, section: "5 # Chain Roll", kind: "chain", name: "5 # Chain Roll Navy Plain", logo: "Long Cain", colour: "Golden Brass", material: "Brass", size: "5", rollMeters: 100, quantity: 190.5 },
      { sku: `${run}-3`, section: "5 # Tape Library", kind: "tape", name: "5 # Tape", logo: "5# Tape", colour: "Green", shade: "Dark Olive", page: "Page #1", material: "Polyester", size: "5", quantity: 2.85 },
      { sku: `${run}-4`, section: "5 # Tape Library", kind: "tape", name: "5 # Tape", colour: "Pink", page: "Page #2", size: "5", quantity: 0 },
    ],
  };

  const dry = await loadStockReport(data, actor, { dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.added, 4);
  assert.ok(dry.archived.some((row) => row.startsWith(`OLD-${run} `)));
  assert.equal(await stockOf(oldSlider.id), 500, "a dry run changes nothing");
  assert.equal((await db.runtime().query(db.raw.sql`select count(*)::text as n from erp_products where sku = ${`${run}-1`}`.returnsRow({ n: "pg/text@1" }).build()))[0].n, "0");

  const done = await loadStockReport(data, actor);
  assert.equal(done.dryRun, false);
  assert.equal(done.documents.length, 2, "one stock in and one adjustment");
  assert.deepEqual(done.stock, { pieces: 1200, metres: 190.5, kg: 2.85 });
  assert.equal(await stockOf(oldSlider.id), 0);
  assert.equal((await getProduct(oldSlider.id)).status, "ARCHIVED", "an item the report does not have is archived");
  assert.equal(await stockOf(teeth.id), 12, "teeth are not the report's");

  const report = await getStockReport();
  const yg = report.sections.find((section) => section.title === "4.5 # YG Sliders").rows.find((row) => row.sku === `${run}-1`);
  assert.deepEqual([yg.quantity, yg.kg, yg.piecesPerKg, yg.amount, yg.placement], [1200, 2.5, 480, 11400, `Shelf ${run}`]);
  const chain = report.sections.find((section) => section.title === "5 # Chain Roll").rows.find((row) => row.sku === `${run}-2`);
  assert.deepEqual([chain.quantity, chain.rolls, chain.rollMeters, chain.rollType, chain.placement], [190.5, 1.905, 100, "Long Chain", "General"]);
  const tapes = report.sections.find((section) => section.title === "5 # Tape Library").rows.filter((row) => row.sku.startsWith(run));
  assert.deepEqual(tapes.map((row) => [row.sku, row.quantity, row.page, row.shade]), [[`${run}-3`, 2.85, "Page #1", "Dark Olive"], [`${run}-4`, 0, "Page #2", null]]);

  const again = await loadStockReport(data, actor);
  assert.deepEqual([again.increases, again.decreases, again.documents.length, again.archived.length], [0, 0, 0, 0], "loading it again changes nothing");

  // Leave the shared test database as the other tests expect it: their list items active.
  await db.runtime().query(db.raw.sql`update erp_products set status = 'ACTIVE' where sku = any(string_to_array(${done.archived.map((row) => row.split(" ")[0]).join("|")}, '|')) returning id::text as id`.returnsRow({ id: "pg/text@1" }).build());
});
