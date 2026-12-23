/* D-101: searching stock by location, movements by item / location / document, reservations by item. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createLocation, createWarehouse, listBalances, listMovements, listReservations, postStockDocument } from "../../server/inventory/inventory.service.ts";
import { balanceQuerySchema, movementQuerySchema, reservationQuerySchema, stockDocumentInputSchema } from "../../server/inventory/inventory.validation.ts";
import { createProduct } from "../../server/products/product.service.ts";

const run = `IS${Date.now().toString(36).toUpperCase()}`;
const actor = randomUUID();

test("inventory search: balances by location, movements by item, location or document", async () => {
  const warehouse = await createWarehouse({ code: `W-${run}`, name: "Main", warehouseType: "GENERAL" }, actor);
  const shelf = await createLocation({ warehouseId: warehouse.id, code: `S-${run}`, name: `Rack ${run}` }, actor);
  const item = await createProduct({ sku: `${run}-A`, name: `Search item ${run}`, category: "Sliders", productType: "Raw Material", unit: "Pcs", unitPrice: 1, status: "ACTIVE", minimumStock: 0 }, actor);
  const { document } = await postStockDocument(stockDocumentInputSchema.parse({ documentType: "STOCK_IN", idempotencyKey: randomUUID(), reason: "Test", reference: `REF-${run}`, lines: [{ productId: item.id, locationId: shelf.id, quantity: 10 }] }), actor);

  const balances = (search) => listBalances(balanceQuerySchema.parse({ search, pageSize: 100 }));
  assert.equal((await balances(`Rack ${run}`)).balances.length, 1, "a location's name finds its stock");
  assert.equal((await balances(`${run}-A`)).balances.length, 1);

  const movements = (search) => listMovements(movementQuerySchema.parse({ search, pageSize: 100 }));
  for (const term of [`${run}-a`, `Rack ${run}`, `REF-${run}`, document.documentNumber]) {
    assert.equal((await movements(term)).movements.length, 1, `found by ${term}`);
  }
  assert.equal((await movements(`${run}-nothing`)).movements.length, 0);

  const reservations = await listReservations(reservationQuerySchema.parse({ search: `${run}-nothing`, pageSize: 100 }));
  assert.equal(reservations.reservations.length, 0);
});
