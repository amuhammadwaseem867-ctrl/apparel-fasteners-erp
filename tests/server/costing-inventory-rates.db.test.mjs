/*
 * D-097: costing rates suggested from the inventory: stock-weighted average
 * price per gauge, aluminium items to the aluminium rates, box + pin as a
 * set, unpriced items left out. Reads only.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { inventoryRateSuggestions } from "../../server/costing/inventory-rates.ts";
import { createLocation, createWarehouse, postStockDocument } from "../../server/inventory/inventory.service.ts";
import { stockDocumentInputSchema } from "../../server/inventory/inventory.validation.ts";
import { createProduct } from "../../server/products/product.service.ts";

const run = `CI${Date.now().toString(36).toUpperCase()}`;
const actor = randomUUID();
// A gauge no other test uses, so the averages are this test's own.
const gauge = String(Number(`7.${Date.now().toString().slice(-8)}1`));

test("inventory rate suggestions: weighted by stock, aluminium apart, pin box set = box + pin", async () => {
  const warehouse = await createWarehouse({ code: `W-${run}`, name: "Main", warehouseType: "GENERAL" }, actor);
  const shelf = await createLocation({ warehouseId: warehouse.id, code: `S-${run}`, name: `Shelf ${run}` }, actor);
  const item = async (sku, category, name, material, price, stock) => {
    const product = await createProduct({ sku: `${run}-${sku}`, name, category, productType: "Raw Material", unit: category === "Tape" ? "Kgs" : "Pcs", unitPrice: price, status: "ACTIVE", minimumStock: 0, size: gauge, material }, actor);
    if (stock) await postStockDocument(stockDocumentInputSchema.parse({ documentType: "STOCK_IN", idempotencyKey: randomUUID(), reason: "Test", lines: [{ productId: product.id, locationId: shelf.id, quantity: stock }] }), actor);
  };
  await item("s1", "Sliders", `${gauge} YG Sliders`, "Brass", 8, 3000);
  await item("s2", "Sliders", `${gauge} YG Sliders`, "Brass", 10, 1000);
  await item("s3", "Sliders", `${gauge} YG Sliders`, "Brass", 0, 5000);
  await item("t1", "Top Stops", `${gauge} Top Stop`, "Aluminium", 0.2, 100);
  await item("b1", "Pin Box", `${gauge} # Box`, "Alloy", 1.5, 0);
  await item("p1", "Pin Box", `${gauge} # Pin`, "Alloy", 0.5, 0);
  await item("tp", "Tape", `${gauge} # Tape`, "Polyester", 400, 2);

  const mine = (await inventoryRateSuggestions()).filter((row) => row.gauge === gauge);
  const find = (material, key) => mine.find((row) => row.material === material && row.key === key);
  assert.equal(find("Brass", "pullerPerPc").value, 8.5, "(8 x 3000 + 10 x 1000) / 4000; the unpriced slider is left out");
  assert.equal(find("Brass", "pullerPerPc").items, 2);
  assert.equal(find("Aluminium", "topStopPerPc").value, 0.2);
  assert.equal(find("Brass", "topStopPerPc"), undefined, "aluminium stops are not the brass zipper's");
  assert.deepEqual([find("Brass", "pinBoxSetPerPc").value, find("Brass", "pinBoxSetPerPc").inStock], [2, false]);
  assert.equal(find("Brass", "tapePricePerKg").value, 400);
  assert.equal(find("Brass", "bottomStopPerPc"), undefined, "no priced bottom: nothing suggested");
});
