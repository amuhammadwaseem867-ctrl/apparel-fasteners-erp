/* D-098: first in, first out layers. */
import assert from "node:assert/strict";
import test from "node:test";

import { fifoLayers, fifoSummary } from "../../server/inventory/fifo.ts";

test("issues use up the oldest stock first; the oldest layer left is the FIFO rate", () => {
  const layers = fifoLayers([
    { quantity: 1000, unitCost: 8 },
    { quantity: 500, unitCost: 10 },
    { quantity: -1200, unitCost: null },
    { quantity: 300, unitCost: null },
  ], 9);
  assert.deepEqual(layers, [{ quantity: 300, unitCost: 10 }, { quantity: 300, unitCost: 9 }], "the 8 lot is gone, 300 of the 10 lot left; a line with no price takes the item's rate");
  assert.deepEqual(fifoSummary(layers, 9), { onHand: 600, fifoRate: 10, value: 5700, layers });
});

test("taking out more than is in empties the layers; nothing in stock falls back to the item's rate", () => {
  const layers = fifoLayers([{ quantity: 10, unitCost: 5 }, { quantity: -15, unitCost: null }], 7);
  assert.deepEqual(layers, []);
  assert.deepEqual(fifoSummary(layers, 7), { onHand: 0, fifoRate: 7, value: 0, layers: [] });
});
