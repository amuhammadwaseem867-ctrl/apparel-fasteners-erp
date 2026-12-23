/*
 * First in, first out (D-098). Every line that brings stock in is a layer:
 * its quantity at its price per unit (the receipt's price; a line with none,
 * such as a return or a count, takes the item's rate). Every line that takes
 * stock out uses up the oldest layers first. What is left is the stock on
 * hand by age: the oldest layer's price is what the next issue costs (the
 * FIFO rate), and the layers together are the stock's FIFO value.
 *
 * Stock is followed per item across all locations: a transfer between
 * locations moves no stock in or out, so it is left out. Only on-hand
 * movements count (reservations and quality holds do not change the stock).
 */

import { db } from "../core/database/client";

export type FifoMove = { quantity: number; unitCost: number | null };
export type FifoLayer = { quantity: number; unitCost: number };

const EPSILON = 1e-9;

/* The layers left after these movements, oldest first. */
export function fifoLayers(moves: FifoMove[], fallbackCost: number): FifoLayer[] {
  const layers: FifoLayer[] = [];
  for (const move of moves) {
    if (move.quantity > 0) {
      layers.push({ quantity: move.quantity, unitCost: move.unitCost ?? fallbackCost });
      continue;
    }
    let out = -move.quantity;
    while (out > EPSILON && layers.length) {
      const oldest = layers[0];
      const used = Math.min(oldest.quantity, out);
      oldest.quantity -= used;
      out -= used;
      if (oldest.quantity <= EPSILON) layers.shift();
    }
  }
  return layers.map((layer) => ({ quantity: Number(layer.quantity.toFixed(6)), unitCost: layer.unitCost }));
}

export type FifoStock = {
  onHand: number;
  /* The price the next issue costs: the oldest layer's; the item's rate when nothing is in stock. */
  fifoRate: number;
  value: number;
  layers: FifoLayer[];
};

export function fifoSummary(layers: FifoLayer[], fallbackCost: number): FifoStock {
  const onHand = layers.reduce((sum, layer) => sum + layer.quantity, 0);
  const value = layers.reduce((sum, layer) => sum + layer.quantity * layer.unitCost, 0);
  return { onHand: Number(onHand.toFixed(6)), fifoRate: layers[0]?.unitCost ?? fallbackCost, value: Number(value.toFixed(2)), layers };
}

type Row = { productId: string; quantity: string; unitCost: string | null; rate: string };

/* FIFO stock for every item, or for the items named. */
export async function fifoByProduct(productIds?: string[]): Promise<Map<string, FifoStock>> {
  const only = productIds?.length ? productIds.join("|") : "";
  const found = (await db.runtime().query(db.raw.sql`
    select m."productId"::text as "productId", m."quantityDelta"::text as quantity, m."unitCost"::text as "unitCost", p."unitPrice"::text as rate
    from erp_stock_movements m join erp_products p on p.id = m."productId"
    where m.bucket = 'ON_HAND' and m."movementType" <> 'TRANSFER'
      and (${only} = '' or m."productId"::text = any(string_to_array(${only}, '|')))
    order by m."productId", m."createdAt", m."documentId", m."lineNo"
  `.returnsRow({ productId: "pg/text@1", quantity: "pg/text@1", unitCost: "pg/text@1", rate: "pg/text@1" }).build())) as unknown as Row[];

  const moves = new Map<string, { rate: number; list: FifoMove[] }>();
  for (const row of found) {
    const entry = moves.get(row.productId) ?? { rate: Number(row.rate), list: [] };
    entry.list.push({ quantity: Number(row.quantity), unitCost: row.unitCost === null ? null : Number(row.unitCost) });
    moves.set(row.productId, entry);
  }
  const result = new Map<string, FifoStock>();
  for (const [productId, { rate, list }] of moves) result.set(productId, fifoSummary(fifoLayers(list, rate), rate));
  return result;
}
