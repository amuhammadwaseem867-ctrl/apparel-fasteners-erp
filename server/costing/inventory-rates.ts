/*
 * Costing rates from the inventory (D-097): the prices the stock items
 * carry, as suggestions for the Costing rates form. Nothing is saved here;
 * the form fills them in and the owner saves.
 *
 * Per gauge (the item's size: 4.5, 5 ...) and material, the average price
 * of the active items, weighted by the stock on hand (a plain average when
 * none is in stock). An item's price is its FIFO rate (D-098): what its
 * oldest stock still on hand cost; with nothing in stock, its rate. Of:
 *   Tape          -> tape price per kg
 *   Top Stops     -> top stop per pc
 *   Bottom        -> bottom stop per pc
 *   Sliders       -> puller / slider per pc
 *   Pin Box       -> pin box set (box + pin) and 2-way set, per pc
 * Items named or made of aluminium go to the aluminium zipper's rates,
 * the rest to the gauge's metal (brass) rates. Items with no price are
 * left out; a rate with no priced item is not suggested.
 */

import { db } from "../core/database/client";
import { fifoByProduct } from "../inventory/fifo";
import { sliderWords, type SliderPrice } from "./costing-rules";

const T = "pg/text@1" as const;

export type RateSuggestion = {
  gauge: string;
  material: "Brass" | "Aluminium";
  key: string;
  value: number;
  items: number;
  inStock: boolean;
};

type Row = { id: string; category: string; name: string; size: string; material: string; price: string; stock: string };

const gaugeOf = (size: string, name: string) => {
  const match = /(\d+(?:\.\d+)?)/.exec(size || name);
  return match ? String(Number(match[1])) : null;
};

function average(rows: Row[]) {
  const priced = rows.filter((row) => Number(row.price) > 0);
  if (!priced.length) return null;
  const stock = priced.reduce((sum, row) => sum + Math.max(0, Number(row.stock)), 0);
  const value = stock > 0
    ? priced.reduce((sum, row) => sum + Number(row.price) * Math.max(0, Number(row.stock)), 0) / stock
    : priced.reduce((sum, row) => sum + Number(row.price), 0) / priced.length;
  return { value: Number(value.toFixed(4)), items: priced.length, inStock: stock > 0 };
}

/* Every active slider in the inventory with its kind and FIFO price, for sliders sold alone (D-102). */
export async function inventorySliderPrices(): Promise<SliderPrice[]> {
  const found = (await db.runtime().query(db.raw.sql`
    select p.id::text as id, p.name, coalesce(p.description, '') as section, coalesce(p.size, '') as size, coalesce(p.material, '') as material,
      p."unitPrice"::text as price
    from erp_products p where p.status = 'ACTIVE' and p.category = 'Sliders'
  `.returnsRow({ id: T, name: T, section: T, size: T, material: T, price: T }).build())) as unknown as Array<Record<string, string>>;
  const fifo = await fifoByProduct(found.map((row) => row.id));
  return found.flatMap((row) => {
    const gauge = gaugeOf(row.size, row.name);
    const stock = fifo.get(row.id);
    const price = stock && stock.onHand > 0 && stock.fifoRate > 0 ? stock.fifoRate : Number(row.price);
    if (!gauge || !(price > 0)) return [];
    return [{
      gauge, aluminium: /alumin|almunium/i.test(`${row.name} ${row.material}`), price, stock: stock?.onHand ?? 0,
      words: sliderWords(`${row.name} ${row.section} ${row.material}`),
    }];
  });
}

export async function inventoryRateSuggestions(): Promise<RateSuggestion[]> {
  const found = (await db.runtime().query(db.raw.sql`
    select p.id::text as id, p.category, p.name, coalesce(p.size, '') as size, coalesce(p.material, '') as material, p."unitPrice"::text as price,
      coalesce((select sum(b."onHand") from erp_stock_balances b where b."productId" = p.id), 0)::text as stock
    from erp_products p
    where p.status = 'ACTIVE' and p.category in ('Tape', 'Top Stops', 'Bottom', 'Sliders', 'Pin Box', 'Two Pins')
  `.returnsRow({ id: T, category: T, name: T, size: T, material: T, price: T, stock: T }).build())) as unknown as Row[];
  // First in, first out: an item in stock is priced at its oldest stock's cost.
  const fifo = await fifoByProduct(found.map((row) => row.id));
  for (const row of found) {
    const stock = fifo.get(row.id);
    if (stock && stock.onHand > 0 && stock.fifoRate > 0) row.price = String(stock.fifoRate);
  }

  const groups = new Map<string, Row[]>();
  for (const row of found) {
    const gauge = gaugeOf(row.size, row.name);
    if (!gauge) continue;
    const aluminium = /alumin|almunium/i.test(`${row.name} ${row.material}`);
    const twoWay = /(2|two)[\s-]*way/i.test(row.name);
    const part = row.category === "Tape" ? "tape"
      : row.category === "Top Stops" ? "top"
        : row.category === "Bottom" ? "bottom"
          : row.category === "Sliders" ? "slider"
            : /\bbox\b/i.test(row.name) ? (twoWay ? "box2" : "box") : (twoWay ? "pin2" : "pin");
    const key = `${gauge}|${row.category === "Tape" ? "Brass" : aluminium ? "Aluminium" : "Brass"}|${part}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  const suggestions: RateSuggestion[] = [];
  const add = (gauge: string, material: RateSuggestion["material"], key: string, result: ReturnType<typeof average>) => {
    if (result && result.value > 0) suggestions.push({ gauge, material, key, ...result });
  };
  const gaugeMaterials = new Set([...groups.keys()].map((key) => key.split("|").slice(0, 2).join("|")));
  for (const pair of gaugeMaterials) {
    const [gauge, material] = pair.split("|") as [string, RateSuggestion["material"]];
    const get = (part: string) => groups.get(`${gauge}|${material}|${part}`) ?? [];
    if (material === "Brass") add(gauge, material, "tapePricePerKg", average(get("tape")));
    add(gauge, material, "topStopPerPc", average(get("top")));
    add(gauge, material, "bottomStopPerPc", average(get("bottom")));
    add(gauge, material, "pullerPerPc", average(get("slider")));
    // A pin box set is a box and a pin, kept apart in the stock.
    for (const [set, box, pin] of [["pinBoxSetPerPc", "box", "pin"], ["twoWayPinBoxSetPerPc", "box2", "pin2"]] as const) {
      const boxRate = average(get(box));
      const pinRate = average(get(pin));
      if (boxRate && pinRate) add(gauge, material, set, { value: Number((boxRate.value + pinRate.value).toFixed(4)), items: boxRate.items + pinRate.items, inStock: boxRate.inStock || pinRate.inStock });
    }
  }
  return suggestions.sort((a, b) => Number(a.gauge) - Number(b.gauge) || a.material.localeCompare(b.material) || a.key.localeCompare(b.key));
}
