/*
 * D-098: receipts keep their price; issues take the oldest stock first; the
 * stock report and the costing rates use the FIFO rate.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { inventoryRateSuggestions } from "../../server/costing/inventory-rates.ts";
import { fifoByProduct } from "../../server/inventory/fifo.ts";
import { createLocation, createWarehouse, postStockDocument } from "../../server/inventory/inventory.service.ts";
import { stockDocumentInputSchema } from "../../server/inventory/inventory.validation.ts";
import { createProduct } from "../../server/products/product.service.ts";

const run = `FF${Date.now().toString(36).toUpperCase()}`;
const actor = randomUUID();
const gauge = String(Number(`9.${Date.now().toString().slice(-8)}1`));

test("FIFO: two lots at different prices, an issue, a transfer and a return", async () => {
  const warehouse = await createWarehouse({ code: `W-${run}`, name: "Main", warehouseType: "GENERAL" }, actor);
  const a = await createLocation({ warehouseId: warehouse.id, code: `A-${run}`, name: `Shelf A ${run}` }, actor);
  const b = await createLocation({ warehouseId: warehouse.id, code: `B-${run}`, name: `Shelf B ${run}` }, actor);
  const slider = await createProduct({ sku: `${run}-S`, name: `${gauge} YG Sliders`, category: "Sliders", productType: "Raw Material", unit: "Pcs", unitPrice: 9, status: "ACTIVE", minimumStock: 0, size: gauge, material: "Brass" }, actor);
  const post = (documentType, lines, extra = {}) => postStockDocument(stockDocumentInputSchema.parse({ documentType, idempotencyKey: randomUUID(), reason: "Test", lines, ...extra }), actor);

  await post("GOODS_RECEIPT", [{ productId: slider.id, locationId: a.id, quantity: 1000, unitCost: 8 }]);
  await post("STOCK_IN", [{ productId: slider.id, locationId: a.id, quantity: 500 }]); // no price: the item's rate, 9
  await post("GOODS_RECEIPT", [{ productId: slider.id, locationId: a.id, quantity: 500, unitCost: 10 }]);
  let [fifo] = (await fifoByProduct([slider.id])).values();
  assert.deepEqual([fifo.onHand, fifo.fifoRate, fifo.value], [2000, 8, 8000 + 4500 + 5000]);

  await post("TRANSFER", [{ productId: slider.id, locationId: a.id, toLocationId: b.id, quantity: 300 }]);
  await post("MATERIAL_ISSUE", [{ productId: slider.id, locationId: a.id, quantity: 1200 }]);
  [fifo] = (await fifoByProduct([slider.id])).values();
  assert.deepEqual(fifo.layers, [{ quantity: 300, unitCost: 9 }, { quantity: 500, unitCost: 10 }], "the 8 lot and 200 of the 9 lot are used; a transfer moves no stock in or out");
  assert.equal(fifo.fifoRate, 9);

  const suggestion = (await inventoryRateSuggestions()).find((row) => row.gauge === gauge && row.key === "pullerPerPc");
  assert.equal(suggestion.value, 9, "costing rates take the FIFO rate, not the item's list rate");

  await post("MATERIAL_RETURN", [{ productId: slider.id, locationId: a.id, quantity: 100 }]);
  [fifo] = (await fifoByProduct([slider.id])).values();
  assert.deepEqual(fifo.layers.at(-1), { quantity: 100, unitCost: 9 }, "a return comes back at the item's rate");
});
