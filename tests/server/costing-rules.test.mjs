/*
 * D-055: the costing engine reproduces the master costing sheet. With the
 * sheet's own wastage (0.02 kg) the numbers match its cells; the owner's
 * answers (tape 90 / 75 m per kg, wastage by meters, dyeing and plating
 * per meter) are checked separately.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_COSTING_RATES, costOrder, gaugeOf, sizeInCm, wastageKg } from "../../server/costing/costing-rules.ts";

const close = (actual, expected, digits = 4) => assert.ok(Math.abs(actual - expected) < 10 ** -digits, `${actual} != ${expected}`);
const sheetWastage = { ...DEFAULT_COSTING_RATES, wastageSmallKg: 0.02, wastageMediumKg: 0.02, wastageLargeKgPer1000m: 0 };
/* The master sheet's dyeing and plating rates, for the tests of how they are charged. */
const withDyeingPlating = {
  ...DEFAULT_COSTING_RATES,
  gauges: DEFAULT_COSTING_RATES.gauges.map((gauge) => ({ ...gauge, dyeingPerMeter: gauge.gauge === "5" ? 500 / 90 : 350 / 90, platingPerMeter: 4.873 })),
};
const line = (lineNo, productName, size, quantity, finish = "Shiny Black") => ({ lineNo, productName, size, finish, quantity });

test("gauge and size are read from the order sheet", () => {
  assert.equal(gaugeOf("#5 Metal Zipper Open End"), "5");
  assert.equal(gaugeOf("#4.5 Metal Zipper Close End"), "4.5");
  assert.equal(gaugeOf("4.5# Y-Cut"), "4.5");
  assert.equal(gaugeOf("Metal zipper"), null);
  close(sizeInCm("24 Inch"), 60.96);
  close(sizeInCm("12.5 cm"), 12.5);
  close(sizeInCm("19.5\""), 49.53);
  assert.equal(sizeInCm(""), null);
});

test("#4.5 Y-Cut AF-26-1146 (9,000 pcs): meters, rolls, brass, wastage and pieces items match the sheet", () => {
  const lines = [[12, 1459], [12.5, 3400], [13, 2695], [13.5, 1201], [14, 245]]
    .map(([cm, qty], index) => line(index + 1, "#4.5 Metal Zipper Close End", `${cm} cm`, qty, "Shiny Nickel"));
  const { sections } = costOrder(lines, sheetWastage, 0);
  const [section] = sections;
  assert.equal(section.pieces, 9000);
  close(section.meters, 1461.865);
  close(section.rolls, 7.309325);
  close(section.brassKg, 29.6181312);
  close(section.wastage.rolls, 0.0026315789);
  close(section.wastage.meters, 0.5263157895);
  close(section.wastage.brassKg, 0.0154736842);
  close(section.wastage.tapeKg, 0.0058479532);
  close(section.scrap.value, 35.2026315789);
  const expense = (key) => section.items.find((item) => item.key === key).expense;
  close(expense("brass"), 103717.6170947, 3);
  close(expense("bottom-stop"), 6511.05, 3);
  close(expense("puller"), 81000);
  close(expense("top-stop"), 4498.11, 3);
  close(expense("packing"), 1350);
  // Owner's answer: 1 kg of #4.5 tape is 90 m (the sheet divided by 100).
  close(section.tapeKg, 1461.865 / 90);
});

test("#5 open end AF-26-414 (395 pcs): gap brass is recovered with the wastage at 65%", () => {
  const lines = [[19.5, 47], [20.5, 100], [21.5, 100], [22, 100], [22, 48]]
    .map(([inches, qty], index) => line(index + 1, "#5 Metal Zipper Open End", `${inches} Inch`, qty));
  const [section] = costOrder(lines, sheetWastage, 0).sections;
  assert.equal(section.end, "Open end");
  close(section.meters, 228.4615);
  close(section.rolls, 2.284615);
  close(section.brassKg, 8.779306455);
  close(section.scrap.kg, 0.7558115227);
  close(section.scrap.value, 1719.4712142, 3);
  close(section.items.find((item) => item.key === "puller").expense, 12403);
  close(section.items.find((item) => item.key === "top-stop").expense, 487.43, 3);
  assert.ok(section.items.some((item) => item.key === "pin-box") && !section.items.some((item) => item.key === "bottom-stop"), "open end: pin box set, no bottom stop");
  // Owner's answer: 1 kg of #5 tape is 75 m.
  close(section.tapeKg, 228.4615 / 75);
});

test("wastage follows the note: 0.04 kg under 1,000 m, 0.2 kg to 2,000 m, then 0.1 kg per 1,000 m", () => {
  assert.equal(wastageKg(0, DEFAULT_COSTING_RATES), 0);
  assert.equal(wastageKg(999, DEFAULT_COSTING_RATES), 0.04);
  assert.equal(wastageKg(1461.865, DEFAULT_COSTING_RATES), 0.2);
  close(wastageKg(3000, DEFAULT_COSTING_RATES), 0.3);
});

test("dyeing per meter on all tape, plating per meter only on plated finishes; totals and profit add up", () => {
  const order = costOrder([
    line(1, "#5 Metal Zipper Close End", "7 Inch", 1000, "Antique Brass"),
    line(2, "#5 Metal Zipper Close End", "7 Inch", 1000, "Gun Metal"),
    line(3, "#4.5 Metal Zipper Open End", "26 Inch", 100, "Shiny Silver"),
    line(4, "Packing tape", "", 5, ""),
  ], withDyeingPlating, 50000);
  assert.deepEqual(order.sections.map((section) => `${section.gauge} ${section.end}`), ["4.5 Open end", "5 Close end"]);
  assert.deepEqual(order.skipped.map((row) => row.lineNo), [4]);
  const five = order.sections[1];
  const dyeing = five.items.find((item) => item.key === "dyeing");
  const plating = five.items.find((item) => item.key === "plating");
  close(dyeing.required, five.meters);
  close(plating.required, five.meters / 2, 6);
  assert.ok(!order.sections[0].items.some((item) => item.key === "plating"), "Shiny Silver is not a plated finish");
  close(five.materialCost, five.totalExpense - five.scrap.value, 6);
  close(order.totals.materialCost, order.sections[0].materialCost + five.materialCost, 6);
  close(order.totals.profit, 50000 - order.totals.materialCost, 6);
  close(order.totals.perPiece, order.totals.materialCost / 2100, 6);
});

test("2-way open end (D-059): two-way pin box set, two sliders, gap brass recovered; own section", async () => {
  const { endOf } = await import("../../server/costing/costing-rules.ts");
  assert.equal(endOf("#5 Metal Zipper 2 Way Open End"), "2-way open end");
  assert.equal(endOf("#5 Two-Way zipper"), "2-way open end");
  assert.equal(endOf("#5 Metal Zipper Open End"), "Open end");
  assert.equal(endOf("#5 Metal Zipper Close End"), "Close end");
  const order = costOrder([
    line(1, "#5 Metal Zipper 2 Way Open End", "26 Inch", 300, "Antique Brass"),
    line(2, "#5 Metal Zipper Open End", "26 Inch", 300, "Antique Brass"),
  ], DEFAULT_COSTING_RATES, 0);
  const twoWay = order.sections.find((section) => section.end === "2-way open end");
  const oneWay = order.sections.find((section) => section.end === "Open end");
  const get = (section, key) => section.items.find((item) => item.key === key);
  assert.equal(get(twoWay, "two-way-pin-box").required, 300);
  close(get(twoWay, "two-way-pin-box").expense, 300 * 2.0969);
  assert.equal(get(twoWay, "puller").required, 600, "two sliders per zipper");
  assert.ok(!get(twoWay, "pin-box") && !get(twoWay, "bottom-stop"));
  assert.equal(get(oneWay, "puller").required, 300);
  close(twoWay.scrap.kg, oneWay.scrap.kg, 9);
});

test("invoice lines (D-060): aluminium chain, customer's slider or chain, chain rolls by the meter, plating jobs", () => {
  const order = costOrder([
    line(1, "#5 Aluminum Zipper Open End Right Insert with DA Puller", "20 Inch", 100, "Silver"),
    line(2, "#5 Metal Zipper Open End Right Insert with Customer Slider", "20 Inch", 100, "Antique Brass"),
    { ...line(3, "#4.5 Brass Chain Roll", "", 250, "Golden Brass"), unit: "MTR" },
    { ...line(4, "#4.5 Brass Auto-gap chain rolls for Plating", "", 100, "Antique Silver"), unit: "Mtr" },
    line(5, "#5 Metal Zipper Open End (Use AF Pin Box And Stopper)", "26 Inch", 50, "Antique Brass"),
    line(6, "#5 Sliders", "#5", 2000, ""),
  ], withDyeingPlating, 0);
  const find = (label) => order.sections.find((section) => `${section.gauge} ${section.end} ${section.material} ${section.chainSource}` === label);
  const keys = (section) => section.items.map((item) => item.key);
  const alu = find("5 Open end Aluminium full");
  assert.deepEqual(keys(alu), ["aluminium-chain", "pin-box", "puller", "top-stop", "packing"]);
  close(alu.items[0].expense, alu.meters * 61, 6);
  assert.equal(alu.scrap.value, 0);
  const customerSlider = find("5 Open end Brass full");
  assert.ok(!keys(customerSlider).includes("puller"), "the customer's slider costs us nothing");
  assert.equal(customerSlider.customerSliders, 100);
  const chain = find("4.5 Chain roll Brass full");
  assert.equal(chain.countUnit, "Mtr");
  close(chain.meters, 250);
  assert.deepEqual(keys(chain), ["tape", "dyeing", "brass"], "chain only: no stops, sliders or packing (golden brass is not plated)");
  const plating = find("4.5 Chain roll Brass plating-only");
  assert.deepEqual(keys(plating), ["plating"]);
  close(plating.materialCost, 100 * 4.873, 6);
  const parts = find("5 Open end Brass no-chain");
  assert.deepEqual(keys(parts), ["pin-box", "top-stop", "packing"], "Use AF pin box and stopper: only those are ours");
  assert.deepEqual(order.skipped.map((row) => row.lineNo), [6], "loose sliders are not costed: no slider buy price");
});

test("dyeing and plating are not charged by default (owner, 2026-11-23): no such items, no cost", () => {
  const order = costOrder([
    line(1, "#5 Metal Zipper Close End", "7 Inch", 1000, "Antique Brass"),
    { ...line(2, "#4.5 Brass Chain Roll for Plating", "", 100, "Antique Silver"), unit: "Mtr" },
  ], DEFAULT_COSTING_RATES, 0);
  const keys = order.sections.flatMap((section) => section.items.map((item) => item.key));
  assert.ok(!keys.includes("dyeing") && !keys.includes("plating"), keys.join(","));
  const platingJob = order.sections.find((section) => section.chainSource === "plating-only");
  assert.equal(platingJob.materialCost, 0, "a plating job costs nothing when plating is not charged");
});

test("D-065: an aluminium chain roll is costed as tape + aluminium teeth, not ready-made chain; aluminium zippers keep the chain rate", () => {
  const rates = DEFAULT_COSTING_RATES;
  const g5 = rates.gauges.find((g) => g.gauge === "5");
  const roll = costOrder([
    { lineNo: 1, productName: "#5 Aluminum Chain Roll Y -CUT", size: null, finish: null, quantity: 10, unit: "Roll" },
    { lineNo: 2, productName: "#5 Aluminum long Chain Roll Plain Teeth", size: null, finish: null, quantity: 2, unit: "Roll" },
  ], rates, 10 * 5200 + 2 * 4500);
  const section = roll.sections[0];
  assert.equal(roll.sections.length, 1);
  assert.deepEqual(section.items.map((i) => i.key), ["tape", "aluminium-teeth", "aluminium-teeth-plain"]);
  const meters = 12 * g5.rollMeters;
  const expected = (meters / g5.tapeMetersPerKg) * g5.tapePricePerKg
    + (1000 * g5.aluminiumGramsPerMeter / 1000) * rates.aluminiumTeethPricePerKg
    + (200 * g5.aluminiumGramsPerMeter / 1000) * rates.aluminiumPlainTeethPricePerKg;
  assert.ok(Math.abs(section.materialCost - expected) < 1e-6);
  assert.ok(roll.totals.profit > 0, "rolls sold at 45-52 per meter are no longer a loss");

  const zipper = costOrder([{ lineNo: 1, productName: "#5 Aluminum Zipper Close End", size: "7 Inch", finish: null, quantity: 100 }], rates, 0);
  assert.ok(zipper.sections[0].items.some((i) => i.key === "aluminium-chain"));
});

test("D-066: tape, sliders and pins sold alone; gauge without #; zipper with the customer's chain; roll count in pieces", () => {
  const rates = DEFAULT_COSTING_RATES;
  const g5 = rates.gauges.find((g) => g.gauge === "5");
  const order = costOrder([
    { lineNo: 1, productName: "#5 Tape White", size: null, finish: null, quantity: 100, unit: "KG" },
    { lineNo: 2, productName: "4.5 SS Slider", size: null, finish: null, quantity: 1000, unit: "Pcs" },
    { lineNo: 3, productName: "Two Way Pin", size: null, finish: null, quantity: 500, unit: "Pcs" },
    { lineNo: 4, productName: "#5 Metal Zipper Open End Right insert wih Customer Chain Roll and Customer Slider Pin Box and Top Stop AF Use", size: "32 Inch", finish: null, quantity: 300 },
    { lineNo: 5, productName: "#5 Aluminum Long Chain Rolls Y-Cut", size: null, finish: null, quantity: 10, unit: "Pcs" },
    { lineNo: 6, productName: "4.5 YG Auto Gap Chain Roll", size: "20 Inch", finish: null, quantity: 100, unit: "Pcs" },
    { lineNo: 7, productName: "Sliders", size: null, finish: null, quantity: 10, unit: "Pcs" },
    { lineNo: 8, productName: "#5 Tape", size: null, finish: null, quantity: 5, unit: "Pcs" },
  ], rates, 0);
  const by = (end) => order.sections.find((s) => s.end === end);
  assert.ok(Math.abs(by("Tape").materialCost - 100 * g5.tapePricePerKg) < 1e-9);
  assert.equal(by("Slider"), undefined, "loose sliders are not costed");
  assert.ok(Math.abs(by("Pin").materialCost - 500 * g5.twoWayPinBoxSetPerPc) < 1e-9);
  const zipper = by("Open end");
  assert.equal(zipper.chainSource, "no-chain");
  assert.deepEqual(zipper.items.map((i) => i.key), ["pin-box", "top-stop", "packing"]);
  const rolls = order.sections.find((s) => s.end === "Chain roll" && s.material === "Aluminium");
  assert.equal(rolls.meters, 10 * g5.rollMeters);
  assert.ok(order.sections.some((s) => s.end === "Chain roll" && s.gauge === "4.5"));
  assert.deepEqual(order.skipped.map((row) => row.lineNo), [2, 7, 8], "loose sliders; tape without kg or meters");
  assert.equal(order.sections.find((s) => s.end === "Chain roll" && s.gauge === "4.5").countUnit, "Pcs");
});

test("D-095: aluminium zippers use their own section of rates; brass zippers and rates saved before it are unchanged", () => {
  const lines = [
    { lineNo: 1, productName: "#5 Aluminium Zipper Open End", size: "20 inch", finish: "Silver", quantity: 1000, unit: "Pcs" },
    { lineNo: 2, productName: "#5 Metal Zipper Open End", size: "20 inch", finish: "Golden Brass", quantity: 1000, unit: "Pcs" },
    { lineNo: 3, productName: "#5 Aluminium Pin Box", size: null, finish: null, quantity: 500, unit: "Pcs" },
  ];
  const before = costOrder(lines, DEFAULT_COSTING_RATES, 0);
  // Rates saved before D-095 (no aluminium section) cost exactly as the defaults.
  const legacy = costOrder(lines, { ...DEFAULT_COSTING_RATES, aluminium: undefined }, 0);
  assert.equal(legacy.totals.materialCost, before.totals.materialCost);

  const g5 = DEFAULT_COSTING_RATES.gauges.find((g) => g.gauge === "5");
  const rates = {
    ...DEFAULT_COSTING_RATES,
    aluminium: { packingPerPc: 0.5, gauges: [{ gauge: "5", chainPerMeter: 70, gramsPerMeter: 13.24, bottomStopPerPc: 0.3, pinBoxSetPerPc: 1.5, twoWayPinBoxSetPerPc: 1.2, topStopPerPc: 0.2, pullerPerPc: 12, sliderPerPc: 0 }] },
  };
  const after = costOrder(lines, rates, 0);
  const alu = after.sections.find((s) => s.material === "Aluminium" && s.end === "Open end");
  const price = (section, key) => section.items.find((i) => i.key === key)?.unitPrice;
  assert.deepEqual(["aluminium-chain", "pin-box", "puller", "top-stop", "packing"].map((key) => price(alu, key)), [70, 1.5, 12, 0.2, 0.5]);
  const brass = after.sections.find((s) => s.material === "Brass" && s.end === "Open end");
  const brassBefore = before.sections.find((s) => s.material === "Brass" && s.end === "Open end");
  assert.equal(brass.materialCost, brassBefore.materialCost, "brass zippers are not touched");
  assert.deepEqual([price(brass, "pin-box"), price(brass, "puller"), price(brass, "packing")], [g5.pinBoxSetPerPc, g5.pullerPerPc, DEFAULT_COSTING_RATES.packingPerPc]);
  const pin = after.sections.find((s) => s.end === "Pin");
  assert.equal(pin.material, "Aluminium");
  assert.equal(price(pin, "pin-box"), 1.5, "an aluminium pin box sold alone takes the aluminium rate");
});

test("D-099: dozens and grosses, O/E and separating, aluminium spellings, nylon and kg left out, order slider and teeth type", () => {
  const one = (line) => costOrder([{ lineNo: 1, size: "20 Inch", finish: "Antique Brass", unit: "Pcs", ...line }], DEFAULT_COSTING_RATES, 0);
  assert.equal(one({ productName: "#5 Metal Zipper Open End", quantity: 10, unit: "Dozen" }).totals.pieces, 120);
  assert.equal(one({ productName: "#5 Metal Zipper Open End", quantity: 1, unit: "Gross" }).totals.pieces, 144);
  assert.equal(one({ productName: "#5 Metal Zipper O/E", quantity: 10 }).sections[0].end, "Open end");
  assert.equal(one({ productName: "5# Metal Zipper Separating", quantity: 10 }).sections[0].end, "Open end");
  assert.equal(one({ productName: "#5 Almunium Zipper Close End", quantity: 10 }).sections[0].material, "Aluminium");
  assert.match(one({ productName: "#5 Nylon Zipper Close End", quantity: 10 }).skipped[0].reason, /Nylon/);
  assert.match(one({ productName: "#3 Invisible Zipper", quantity: 10 }).skipped[0].reason, /Nylon, plastic or invisible/);
  assert.match(one({ productName: "#5 Metal Zipper Close End", quantity: 5, unit: "Kg" }).skipped[0].reason, /not by weight/);
  assert.equal(one({ productName: "#5 Zipper Close End", quantity: 10, teethType: "Aluminium" }).sections[0].material, "Aluminium", "the order line's teeth type");
  const own = one({ productName: "#5 Metal Zipper Close End", quantity: 10, slider: "Customer slider" }).sections[0];
  assert.ok(!own.items.some((item) => item.key === "puller"), "the order line says the customer gives the slider");
});

test("D-099: a line that cannot be costed leaves its sale value out of the profit", () => {
  const order = costOrder([
    { lineNo: 1, productName: "#5 Metal Zipper Close End", size: "20 Inch", finish: "Antique Brass", quantity: 100, amount: 15000 },
    { lineNo: 2, productName: "#5 Nylon Zipper Close End", size: "20 Inch", finish: "Black", quantity: 100, amount: 5000 },
  ], DEFAULT_COSTING_RATES, 20000);
  assert.equal(order.totals.revenue, 15000);
  assert.equal(order.totals.leftOutRevenue, 5000);
  assert.equal(order.totals.profit, 15000 - order.totals.materialCost);
});

test("D-102: a slider sold alone takes its own kind's price from the stock (DA, Man, SS), else the gauge's rate", async () => {
  const { sliderWords } = await import("../../server/costing/costing-rules.ts");
  assert.deepEqual(sliderWords("4.5 YG Sliders Stainless Steel SS"), ["ss", "yg"]);
  const rates = {
    ...DEFAULT_COSTING_RATES,
    gauges: DEFAULT_COSTING_RATES.gauges.map((g) => ({ ...g, sliderPerPc: g.gauge === "5" ? 13 : g.sliderPerPc })),
    sliderPrices: [
      { gauge: "5", aluminium: false, words: ["man"], price: 30, stock: 100 },
      { gauge: "5", aluminium: false, words: ["da"], price: 10, stock: 300 },
      { gauge: "5", aluminium: false, words: ["da"], price: 14, stock: 100 },
      { gauge: "4.5", aluminium: false, words: ["ss", "yg"], price: 3.5, stock: 0 },
    ],
  };
  const price = (productName) => {
    const order = costOrder([{ lineNo: 1, productName, size: null, finish: null, quantity: 10 }], rates, 0);
    return order.sections[0]?.items[0]?.unitPrice ?? order.skipped[0]?.reason;
  };
  assert.equal(price("#5 Man Slider"), 30);
  assert.equal(price("#5 DA Slider"), 11, "(10 x 300 + 14 x 100) / 400");
  assert.equal(price("4.5 SS Slider"), 3.5);
  assert.equal(price("#5 Sliders"), 13, "no kind named: the gauge's slider rate");
  const mixed = costOrder([
    { lineNo: 1, productName: "#5 Man Slider", size: null, finish: null, quantity: 10 },
    { lineNo: 2, productName: "#5 DA Slider", size: null, finish: null, quantity: 10 },
  ], rates, 0);
  assert.equal(mixed.totals.materialCost, 10 * 30 + 10 * 11, "each line at its own kind's price");
});

test("D-107: tipping and tag string are costed at the injection moulding rates", () => {
  const names = ["Wax Tag String", "ABS Tipping Transparent", "Rubber Tipping", "Tag String", "ROUNG TAG STRING", "UNIWORTH Price Tag String", "Tipping"];
  const lines = names.map((productName, index) => ({ lineNo: index + 1, productName, size: "24 cm", finish: null, quantity: 1000, unit: "Pcs", amount: 2000 }));
  const result = costOrder(lines, DEFAULT_COSTING_RATES, 10000);
  const cost = Object.fromEntries(result.sections.map((section) => [section.lines[0].productName, section.perPiece]));
  assert.deepEqual(cost, { "Wax Tag String": 2.5, "ABS Tipping Transparent": 0.4, "Rubber Tipping": 1.23, "Tag String": 0.3, "ROUNG TAG STRING": 0.7, "UNIWORTH Price Tag String": 0.169, Tipping: 1.5 });
  assert.deepEqual(result.skipped, [], "every line has a rate");
  assert.equal(Math.round(result.totals.materialCost * 100) / 100, 6799);
  // A "not costed" name leaves the line out.
  const skipping = { ...DEFAULT_COSTING_RATES, moulding: { ...DEFAULT_COSTING_RATES.moulding, notCosted: "price tag string" } };
  assert.deepEqual(costOrder(lines, skipping, 10000).skipped.map((row) => row.productName), ["UNIWORTH Price Tag String"]);
  // Rates saved without the section, or with a changed rate.
  const changed = { ...DEFAULT_COSTING_RATES, moulding: { ...DEFAULT_COSTING_RATES.moulding, rates: [{ code: "", name: "Wax", names: "wax tag string", costPerPc: 2 }] } };
  assert.equal(costOrder(lines.slice(0, 1), changed, 2000).totals.materialCost, 2000);
});
