/*
 * Order costing (D-055): the AF7 master costing sheet as code. For each
 * order line it works out tape (meters, rolls, kg) and brass; per zipper
 * gauge and end it adds wastage, the brass scrap that is recovered, and
 * every material's consumption and expense; the total less the recovered
 * scrap is the material cost of the order.
 *
 * Formulas (from "Master Sheet-Costing", with the owner's answers):
 *   size cm        = size (inches x 2.54)
 *   cut cm         = size cm + margin (#4.5: 3.5, #5: 4)
 *   meters         = cut cm x qty / 100;  rolls = meters / roll meters
 *   tape kg        = meters / tape meters per kg (#4.5: 90, #5: 75)
 *   teeth cm       = size cm - 0.5
 *   brass kg       = teeth cm / 100 x brass g per meter x qty / 1000
 *   open-end gap   = gap cm / 100 x brass g per meter x qty / 1000 (recovered)
 *   wastage kg     = 0.04 under 1,000 m; 0.2 from 1,000 to 2,000 m;
 *                    above, 0.1 kg per 1,000 m
 *   wasted rolls   = wastage kg / roll weight; wasted meters = rolls x roll m
 *   wasted brass   = wasted rolls x brass kg per roll
 *   wasted tape    = wasted meters / tape meters per kg
 *   scrap value    = (wasted brass + gap brass) x brass price x 65%
 *   items          = (required + wastage) x unit price: tape kg, dyeing per
 *                    meter, plating per meter (plated finishes), brass kg,
 *                    bottom stop (closed end), pin box set (open end) or
 *                    two-way pin box set and 2 sliders (2-way open end,
 *                    D-059), puller, 2 top stops per piece, packing
 *   material cost  = sum of items - scrap value
 * Invoices (D-060): an aluminium zipper's chain is bought ready-made, so
 * it is costed as chain meters x aluminium chain price per meter in place
 * of tape, dyeing, plating and brass (no brass scrap); a line "with
 * customer slider / puller" or "without slider" has no slider cost; a
 * chain roll (in meters, rolls, or auto-gap pieces) is chain only, with
 * no stops, sliders or packing. An aluminium chain roll (D-065) is made
 * here: tape kg plus aluminium teeth kg (grams per meter x Y-cut or plain
 * teeth price), not the ready-made chain rate. The customer's own chain roll costs us no
 * chain; a chain roll "for plating" is a plating job on the customer's
 * chain: plating only.
 * Aluminium zippers have their own rates (D-095): per gauge, the ready-made
 * chain per meter, aluminium teeth grams per meter (chain rolls), bottom
 * stop, pin box set, 2-way pin box set, top stop, puller / slider and slider
 * sold alone, and their own packing. Rates saved before D-095 have none:
 * they start from the brass zipper's part prices and the old aluminium
 * chain and teeth rates, so no costing changes until they are set.
 * Pure functions: rates come in, numbers go out (rounded only for display).
 */

export type GaugeRates = {
  gauge: string;
  marginCm: number;
  rollMeters: number;
  tapeMetersPerKg: number;
  brassGramsPerMeter: number;
  rollWeightKg: number;
  brassKgPerRoll: number;
  openEndGapCm: number;
  tapePricePerKg: number;
  dyeingPerMeter: number;
  platingPerMeter: number;
  bottomStopPerPc: number;
  pinBoxSetPerPc: number;
  /* 2-way open end (D-059): its pin box set, in place of the one-way set. */
  twoWayPinBoxSetPerPc: number;
  /* Ready-made aluminium chain, per meter (D-060). */
  aluminiumChainPerMeter: number;
  /* Aluminium chain rolls we make from tape (D-065): teeth grams per meter. */
  aluminiumGramsPerMeter: number;
  topStopPerPc: number;
  pullerPerPc: number;
  /* Sliders sold on their own (D-087): their buy price per piece; 0 leaves them not costed. */
  sliderPerPc: number;
};

/* Aluminium zippers' own rates for one gauge (D-095). */
export type AluminiumGaugeRates = {
  gauge: string;
  chainPerMeter: number;
  gramsPerMeter: number;
  bottomStopPerPc: number;
  pinBoxSetPerPc: number;
  twoWayPinBoxSetPerPc: number;
  topStopPerPc: number;
  pullerPerPc: number;
  sliderPerPc: number;
};

export type AluminiumRates = {
  packingPerPc: number;
  gauges: AluminiumGaugeRates[];
};

export type CostingRates = {
  brassPricePerKg: number;
  /* Aluminium teeth for chain rolls (D-065): Y-cut and plain (common) teeth. */
  aluminiumTeethPricePerKg: number;
  aluminiumPlainTeethPricePerKg: number;
  packingPerPc: number;
  scrapRecoveryPercent: number;
  teethDeductionCm: number;
  wastageSmallKg: number;
  wastageMediumKg: number;
  wastageLargeKgPer1000m: number;
  platedFinishes: string[];
  gauges: GaugeRates[];
  /* Aluminium zippers (D-095); missing on rates saved before it. */
  aluminium?: AluminiumRates;
  /* Sliders in the inventory, for sliders sold alone (D-102): their kind and price. */
  sliderPrices?: SliderPrice[];
  /* Injection moulding (D-107): tipping and tag string cost per piece; missing on rates saved before it. */
  moulding?: MouldingRates;
};

/*
 * Injection moulding cost rates (D-107), from the owner's Tag_String_cost.xlsx.
 * A line is costed at the rate one of whose "names" (comma separated) is in
 * its item name; the longest name found wins, so "Round Tag String" wins
 * over "Tag String". A line with a "not costed" word is left out.
 */
export type MouldingRate = { code: string; name: string; names: string; costPerPc: number };
export type MouldingRates = { rates: MouldingRate[]; notCosted: string };
export const DEFAULT_MOULDING_RATES: MouldingRates = {
  rates: [
    { code: "TP-M05-011", name: "PP Tipping china", names: "pp tipping", costPerPc: 0.5 },
    // Owner (2026-12-24): a bare "Tipping" (Dock race, INJ-26-037) is TPU tipping.
    { code: "TP-M05-011", name: "TPU Tipping", names: "tpu tipping, tipu tipping, tipping", costPerPc: 1.5 },
    // Owner (2026-12-24): rubber tipping 1.23 a piece.
    { code: "TP-M05-011", name: "Rubber Tipping", names: "rubber tipping", costPerPc: 1.23 },
    // Owner (2026-12-24): ABS tipping natural / transparent 0.40; ABS tipping with no colour too.
    { code: "TP-M05-011", name: "ABS Tipping Natural / Transparent", names: "abs tipping natural, abs tipping transparent, abs tipping", costPerPc: 0.4 },
    { code: "TP-M05-011", name: "ABS Tipping Black", names: "abs tipping black, black abs tipping", costPerPc: 1 },
    { code: "TP-M05-011", name: "ABS Tipping White", names: "abs tipping white, white abs tipping", costPerPc: 1 },
    { code: "TGS-M05-012", name: "Wax String", names: "wax string, wax tag string, wax tagstring", costPerPc: 2.5 },
    { code: "TGS-M05-012", name: "Round Tag String", names: "round tag string, roung tag string", costPerPc: 0.7 },
    // Owner (D-107): a plain "Tag String" is the regular one.
    { code: "TGS-M05-012", name: "Regular Tag String", names: "regular tag string, tag string, tagstring", costPerPc: 0.3 },
    { code: "TGS-M05-012", name: "Regular Tag String Natural", names: "regular tag string natural", costPerPc: 0.3 },
    { code: "TGS-M05-013", name: "Special Tag String", names: "special tag string", costPerPc: 0.7 },
    // Owner (2026-12-24): Uniworth's price / black tag string (24 cm) 0.169 a piece.
    { code: "", name: "Uniworth Price / Black Tag String", names: "price tag string, black tag string", costPerPc: 0.169 },
  ],
  notCosted: "",
};

const words = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
const phrases = (list: string) => list.split(",").map((phrase) => words(phrase)).filter((phrase) => phrase.trim());
/* Tipping, tag string, wax string: an injection moulding product (D-107). */
export const isMoulding = (productName: string) => /tipp|tag\s*-?\s*string|wax\s*string/i.test(productName);
export function mouldingRateFor(productName: string, rates: CostingRates): { rate?: MouldingRate; notCosted?: string } {
  const moulding = rates.moulding ?? DEFAULT_MOULDING_RATES;
  const name = words(productName);
  const excluded = phrases(moulding.notCosted).find((phrase) => name.includes(phrase));
  if (excluded) return { notCosted: excluded.trim() };
  let best: { rate: MouldingRate; length: number } | null = null;
  for (const rate of moulding.rates) {
    for (const phrase of phrases(rate.names || rate.name)) {
      if (name.includes(phrase) && (!best || phrase.length > best.length)) best = { rate, length: phrase.length };
    }
  }
  return best ? { rate: best.rate } : {};
}

/* A slider in stock: its gauge, the words that name its kind (DA, Man, SS ...) and its price (D-102). */
export type SliderPrice = { gauge: string; aluminium: boolean; words: string[]; price: number; stock: number };

/* The words that tell one kind of slider from another, in invoices and in the stock report. */
const SLIDER_KINDS = ["da", "man", "ss", "thumb", "wire", "cad", "leone", "buraq", "pepe", "zara", "cloth", "yg"];
export function sliderWords(text: string): string[] {
  const tokens = text.toLowerCase().replace(/stainless(\s*steel)?/g, " ss ").split(/[^a-z0-9]+/);
  return SLIDER_KINDS.filter((kind) => tokens.includes(kind));
}

/* A slider sold alone priced as the same kind in stock: stock-weighted average; null when no kind matches. */
export function sliderPriceFor(productName: string, gauge: string, rates: CostingRates): number | null {
  const words = sliderWords(productName);
  if (!words.length) return null;
  const aluminium = isAluminium(productName);
  const matches = (rates.sliderPrices ?? []).filter((item) => item.gauge === gauge && item.aluminium === aluminium && item.price > 0
    && words.every((word) => item.words.includes(word)));
  if (!matches.length) return null;
  const stock = matches.reduce((sum, item) => sum + Math.max(0, item.stock), 0);
  return stock > 0
    ? matches.reduce((sum, item) => sum + item.price * Math.max(0, item.stock), 0) / stock
    : matches.reduce((sum, item) => sum + item.price, 0) / matches.length;
}

/* An aluminium gauge as it was costed before D-095: the brass zipper's parts, the old aluminium chain and teeth rates. */
export function aluminiumFromBrass(g: GaugeRates): AluminiumGaugeRates {
  return {
    gauge: g.gauge,
    chainPerMeter: g.aluminiumChainPerMeter ?? 61,
    gramsPerMeter: g.aluminiumGramsPerMeter ?? 0,
    bottomStopPerPc: g.bottomStopPerPc,
    pinBoxSetPerPc: g.pinBoxSetPerPc,
    twoWayPinBoxSetPerPc: g.twoWayPinBoxSetPerPc,
    topStopPerPc: g.topStopPerPc,
    pullerPerPc: g.pullerPerPc,
    sliderPerPc: g.sliderPerPc ?? 0,
  };
}

/* The aluminium rates for a gauge: its own, or as before D-095 from the brass gauge. */
export function aluminiumRatesFor(rates: CostingRates, g: GaugeRates): AluminiumGaugeRates {
  return rates.aluminium?.gauges.find((item) => item.gauge === g.gauge) ?? aluminiumFromBrass(g);
}

/*
 * The master sheet's "just material" prices and the owner's answers
 * (2026-10-29). Dyeing and plating are not charged (owner, 2026-11-23):
 * both are 0 until set in Costing rates.
 */
export const DEFAULT_COSTING_RATES: CostingRates = {
  brassPricePerKg: 3500,
  // Inventory sheet prices (2026-12): Y-Cut Aluminium 1580/kg, Common Teeth Aluminium 1355/kg.
  aluminiumTeethPricePerKg: 1580,
  aluminiumPlainTeethPricePerKg: 1355,
  packingPerPc: 0.15,
  scrapRecoveryPercent: 65,
  teethDeductionCm: 0.5,
  wastageSmallKg: 0.04,
  wastageMediumKg: 0.2,
  wastageLargeKgPer1000m: 0.1,
  platedFinishes: ["antique", "nickel", "nickle", "nickal", "matte silver", "mate silver"],
  gauges: [
    {
      gauge: "4.5", marginCm: 3.5, rollMeters: 200, tapeMetersPerKg: 90, brassGramsPerMeter: 26.88, rollWeightKg: 7.6, brassKgPerRoll: 5.88,
      openEndGapCm: 4.5, tapePricePerKg: 487.5, dyeingPerMeter: 0, platingPerMeter: 0,
      bottomStopPerPc: 2.65 * 0.273, pinBoxSetPerPc: 2.677, twoWayPinBoxSetPerPc: 2.0969, aluminiumChainPerMeter: 61, aluminiumGramsPerMeter: 8.54, topStopPerPc: 2.65 * 0.0943, pullerPerPc: 9, sliderPerPc: 0,
    },
    {
      gauge: "5", marginCm: 4, rollMeters: 100, tapeMetersPerKg: 75, brassGramsPerMeter: 41.67, rollWeightKg: 5.5, brassKgPerRoll: 4.16,
      openEndGapCm: 4.5, tapePricePerKg: 244, dyeingPerMeter: 0, platingPerMeter: 0,
      bottomStopPerPc: 1.041, pinBoxSetPerPc: 2.677, twoWayPinBoxSetPerPc: 2.0969, aluminiumChainPerMeter: 61, aluminiumGramsPerMeter: 13.24, topStopPerPc: 0.617, pullerPerPc: 31.4, sliderPerPc: 0,
    },
  ],
};
DEFAULT_COSTING_RATES.moulding = DEFAULT_MOULDING_RATES;
DEFAULT_COSTING_RATES.aluminium = { packingPerPc: DEFAULT_COSTING_RATES.packingPerPc, gauges: DEFAULT_COSTING_RATES.gauges.map(aluminiumFromBrass) };

export type CostingLineInput = {
  lineNo: number;
  productName: string;
  size: string | null;
  finish: string | null;
  quantity: number;
  /* Pcs (default), Dozen, Gross, Mtr / Meter, or Roll. */
  unit?: string | null;
  /* The order line's teeth type and slider (D-099): "Aluminium" teeth or a customer's slider count as if named. */
  teethType?: string | null;
  slider?: string | null;
  /* The line's sale value before tax (D-099): a line that cannot be costed leaves its value out of the profit. */
  amount?: number | null;
};

/* "#5 Metal Zipper", "4.5# Y-Cut", "No. 5" -> "5"; null when no gauge is named. */
export function gaugeOf(productName: string): string | null {
  const match = /#\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*#|\bno\.?\s*(\d+(?:\.\d+)?)/i.exec(productName);
  // "4.5 YG Auto Gap Chain Roll", "4.5 SS Slider": a known gauge at the start, not a length ("5 Mtr").
  const leading = /^\s*(3|4\.5|5|8|10)\s+(?!(m|mtr|mtrs|meters?|metres?|inch|in|cm|mm|kg|pcs|rolls?)\b)/i.exec(productName);
  const value = match?.[1] ?? match?.[2] ?? match?.[3] ?? leading?.[1];
  return value ? String(Number(value)) : null;
}

/* "24 Inch", "24\"", "60 cm", "12.5" (cm) -> centimeters; null when unreadable. */
export function sizeInCm(size: string | null): number | null {
  if (/^\s*#/.test(size ?? "")) return null; // "#5" is a gauge, not a size
  if (!size) return null;
  const match = /(\d+(?:\.\d+)?)\s*(inch(?:es)?|in\b|"|''|cm|mm)?/i.exec(size);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = (match[2] ?? "cm").toLowerCase();
  if (unit === "mm") return value / 10;
  return unit === "cm" ? value : value * 2.54;
}

/* "Open End", "O/E", "OE", "Separating" (D-099). */
export const isOpenEnd = (productName: string) => /open|\bo\s*\/\s*e\b|\boe\b|separat/i.test(productName);

/* "2 Way", "2-way", "Two Way": a two-way separating (open end) zipper with two sliders (D-059). */
export const isTwoWay = (productName: string) => /\b(2|two)[\s-]*way\b/i.test(productName);

export const isChainRoll = (productName: string) => /chain\s*-?\s*rolls?|long\s*chain/i.test(productName);
/* Aluminium, Aluminum and the spellings seen in AF7's sheets (Almunium, Alumunium) (D-099). */
export const isAluminium = (productName: string) => /alumin|almun|alumun|\balu\b/i.test(productName);
/* Nylon, plastic (Vislon) and invisible (coil) zippers have no brass or aluminium chain: no costing rates for them yet (D-099). */
export const isNonMetal = (text: string) => /nylon|plastic|vislon|invisible|\bcoil\b|resin|delrin/i.test(text) && !/metal|brass|alumin|almun|alumun/i.test(text);
/* The customer gives the slider, or none goes on. */
export const hasNoSlider = (productName: string) => /customer('?s)?\s+(slider|puller|da\s+puller)|(without|withut|w\/o)\s+(slider|sider|puller)/i.test(productName)
  || (/\buse\s+af\b/i.test(productName) && !/\buse\s+af\b[^)]*(slider|puller)/i.test(productName));

/* The customer gives the chain roll: we add stops (and slider) only. */
/* "(Use AF Pin Box and Stopper)": only the parts named are ours, so the chain is ours only when named. */
const usesOnlyAfParts = (productName: string) => {
  const match = /\buse\s+af\b([^)]*)/i.exec(productName);
  return match ? !/chain/i.test(match[1]) : false;
};
export const hasCustomerChain = (productName: string) => usesOnlyAfParts(productName)
  || /customer('?s)?\b[^,;]*\bchain\s*-?\s*rolls?|chain\s*-?\s*rolls?\s+(from|of)\s+(the\s+)?customer/i.test(productName);
/* "Chain roll for plating", "Metal chain roll plating": we plate the customer's chain. */
export const isPlainTeeth = (productName: string) => /plain|common/i.test(productName);
export const isPlatingJob = (productName: string) => isChainRoll(productName) && /plating/i.test(productName);

export type ZipperEnd = "Open end" | "Close end" | "2-way open end" | "Chain roll" | "Tape" | "Slider" | "Pin" | "Moulding";
/* "Zipper ... with Customer Chain Roll", "(Use AF Chain Roll and Stopper)": a zipper that names its chain, not a chain roll sold. */
const zipperNamingItsChain = (productName: string) => /\buse\s+af\b[^)]*chain/i.test(productName)
  || (hasCustomerChain(productName) && /zip|open|close|\b(2|two)[\s-]*way\b/i.test(productName));
export const endOf = (productName: string): ZipperEnd => (isChainRoll(productName) && !zipperNamingItsChain(productName) ? "Chain roll"
  : isTwoWay(productName) ? "2-way open end" : isOpenEnd(productName) ? "Open end" : "Close end");

const unitKind = (unit: string | null | undefined) => {
  const text = (unit ?? "").trim().toLowerCase();
  if (/^(m|mtr|mtrs|meter|meters|metre|metres)\b/.test(text)) return "meter";
  if (/^rolls?\b/.test(text)) return "roll";
  // D-099: dozens and grosses are counted in pieces; a zipper by weight cannot be costed.
  if (/^(dz|dzn|doz|dozens?)\b/.test(text)) return "dozen";
  if (/^(gross|grs)\b/.test(text)) return "gross";
  if (/^(kg|kgs|kilo)/.test(text)) return "kg";
  return "piece";
};
const PIECES_PER = { dozen: 12, gross: 144 } as const;

export function isPlated(finish: string | null, rates: CostingRates) {
  const text = (finish ?? "").toLowerCase();
  return Boolean(text) && rates.platedFinishes.some((keyword) => keyword && text.includes(keyword.toLowerCase()));
}

/* The note's rule: 0.04 kg under 1,000 m, 0.2 kg to 2,000 m, then 0.1 kg per 1,000 m. */
export function wastageKg(meters: number, rates: CostingRates) {
  if (meters <= 0) return 0;
  if (meters < 1000) return rates.wastageSmallKg;
  if (meters <= 2000) return rates.wastageMediumKg;
  return (meters / 1000) * rates.wastageLargeKgPer1000m;
}

export type CostedLine = CostingLineInput & {
  gauge: string;
  end: ZipperEnd;
  material: "Brass" | "Aluminium";
  noSlider: boolean;
  /* What we put in: "full", the customer's chain ("no-chain"), or plating only. */
  chainSource: "full" | "no-chain" | "plating-only";
  /* Pieces, or meters for a chain roll sold by the meter or roll. */
  countUnit: "Pcs" | "Mtr" | "Kg";
  sizeCm: number;
  cutCm: number;
  meters: number;
  rolls: number;
  tapeKg: number;
  teethCm: number;
  brassGramsPerZipper: number;
  brassKg: number;
  gapBrassKg: number;
  plated: boolean;
  /* Aluminium chain roll with plain (common) teeth rather than Y-cut (D-065). */
  plainTeeth?: boolean;
  /* A slider sold alone priced as its own kind in stock (D-102). */
  sliderPrice?: number;
  /* Injection moulding (D-107): the cost rate the line takes. */
  mouldingRate?: MouldingRate;
};

export type CostItem = {
  key: string;
  name: string;
  unit: string;
  required: number;
  rejection: number;
  total: number;
  unitPrice: number;
  rejectionValue: number;
  expense: number;
  perPiece: number;
};

export type CostSection = {
  gauge: string;
  end: ZipperEnd;
  material: "Brass" | "Aluminium";
  countUnit: "Pcs" | "Mtr" | "Kg";
  chainSource: "full" | "no-chain" | "plating-only";
  customerSliders: number;
  pieces: number;
  meters: number;
  rolls: number;
  tapeKg: number;
  brassKg: number;
  lines: CostedLine[];
  wastage: { kg: number; rolls: number; meters: number; brassKg: number; tapeKg: number };
  scrap: { kg: number; value: number; perPiece: number };
  items: CostItem[];
  totalExpense: number;
  rejectionValue: number;
  materialCost: number;
  perPiece: number;
};

export type Skipped = { lineNo: number; productName: string; reason: string };

/* Parts sold on their own (D-066): tape, sliders / pullers, pins. */
const partOf = (productName: string): "Tape" | "Slider" | "Pin" | null => {
  if (/zip|chain|courier|couier/i.test(productName)) return null;
  if (/slider|puller/i.test(productName)) return "Slider";
  if (/\bpins?\b/i.test(productName)) return "Pin";
  if (/\btape\b/i.test(productName)) return "Tape";
  return null;
};

function costPart(line: CostingLineInput, part: "Tape" | "Slider" | "Pin", gauge: string | null, rates: CostingRates, skip: (reason: string) => { skipped: Skipped }) {
  // Pins cost the same for every gauge; with no gauge named, #5's rate is used.
  const useGauge = gauge ?? (part === "Pin" ? "5" : null);
  if (!useGauge) return skip(`No gauge (#4.5, #5 ...) on this ${part.toLowerCase()}, so no rate to cost it.`);
  const gaugeRates = rates.gauges.find((item) => item.gauge === useGauge);
  if (!gaugeRates) return skip(`No costing rates for #${useGauge}. Add them in Costing rates.`);
  if (!(line.quantity > 0)) return skip("No quantity.");
  const kind = unitKind(line.unit);
  const isKg = /^(kg|kgs|kilo)/i.test((line.unit ?? "").trim());
  if (part === "Tape" && !isKg && kind !== "meter") return skip("Tape without KG or meters: no way to cost it.");
  const tapeKg = part === "Tape" ? (isKg ? line.quantity : line.quantity / gaugeRates.tapeMetersPerKg) : 0;
  return {
    line: {
      // An aluminium pin or slider sold alone takes the aluminium rates (D-095); tape is tape.
      ...line, gauge: useGauge, end: part, material: (part !== "Tape" && isAluminium(line.productName) ? "Aluminium" : "Brass") as CostedLine["material"], noSlider: true, chainSource: "full" as const,
      countUnit: (part === "Tape" ? "Kg" : "Pcs") as CostedLine["countUnit"], sizeCm: 0, cutCm: 0, meters: 0, rolls: 0,
      tapeKg, teethCm: 0, brassGramsPerZipper: 0, brassKg: 0, gapBrassKg: 0, plated: false,
      ...(part === "Slider" ? { sliderPrice: sliderPriceFor(line.productName, useGauge, rates) ?? undefined } : {}),
    },
  };
}

export function costLine(input: CostingLineInput, rates: CostingRates): { line?: CostedLine; skipped?: Skipped } {
  const skip = (reason: string) => ({ skipped: { lineNo: input.lineNo, productName: input.productName, reason } });
  // D-099: dozens and grosses in pieces; the order line's teeth type and slider as if in the name.
  const per = PIECES_PER[unitKind(input.unit) as keyof typeof PIECES_PER];
  const line: CostingLineInput = per ? { ...input, quantity: input.quantity * per, unit: "Pcs" } : input;
  const aluminiumTeeth = isAluminium(line.teethType ?? "");
  const customerSlider = /^\s*(none|no\b|nil|without|w\/o|customer)/i.test(line.slider ?? "") || hasNoSlider(line.slider ?? "");
  const named = `${line.productName}${aluminiumTeeth ? " (Aluminium)" : ""}`;
  // Injection moulding products (D-107): pieces x their cost rate.
  if (isMoulding(line.productName)) {
    const found = mouldingRateFor(line.productName, rates);
    if (found.notCosted) return skip(`Injection moulding: "${found.notCosted}" is not costed (Costing rates → Injection moulding).`);
    if (!found.rate || !(found.rate.costPerPc > 0)) return skip("Injection moulding: no cost rate's name is in this item's name. Add it in Costing rates → Injection moulding.");
    if (unitKind(line.unit) !== "piece") return skip(`Injection moulding in ${line.unit}: costed by pieces only.`);
    if (!(line.quantity > 0)) return skip("No quantity.");
    return {
      line: {
        ...line, gauge: "", end: "Moulding", material: "Brass", noSlider: true, chainSource: "full", countUnit: "Pcs", sizeCm: 0, cutCm: 0, meters: 0, rolls: 0,
        tapeKg: 0, teethCm: 0, brassGramsPerZipper: 0, brassKg: 0, gapBrassKg: 0, plated: false, mouldingRate: found.rate,
      },
    };
  }
  const gauge = gaugeOf(line.productName);
  const part = partOf(line.productName);
  // Loose sliders (SS, logo, DA, man sliders) differ too much from the puller rate: they are costed at their
  // own buy price, "Slider sold alone per pc" (D-087); until that is set they stay not costed.
  if (part === "Slider") {
    const brass = gauge ? rates.gauges.find((item) => item.gauge === gauge) : undefined;
    const ownKind = gauge ? sliderPriceFor(line.productName, gauge, rates) : null;
    const sliderRate = !brass ? 0 : ownKind ?? (isAluminium(line.productName) ? aluminiumRatesFor(rates, brass).sliderPerPc : brass.sliderPerPc ?? 0);
    if (!gauge) return skip("Slider sold alone with no gauge (#4.5, #5 ...) in the name: no slider price to cost it.");
    if (!(sliderRate > 0)) return skip(`Slider sold alone: set "Slider sold alone per pc" for ${isAluminium(line.productName) ? "aluminium " : ""}#${gauge} in Costing rates to cost it.`);
  }
  if (part) return costPart({ ...line, productName: named }, part, gauge, rates, skip);
  if (isNonMetal(`${line.productName} ${line.teethType ?? ""}`)) return skip("Nylon, plastic or invisible zipper: the costing has rates for metal (brass) and aluminium zippers only.");
  if (unitKind(line.unit) === "kg") return skip(`A zipper or chain roll in ${line.unit}: it is costed by pieces, meters or rolls, not by weight.`);
  if (!gauge) return skip("No zipper gauge (#4.5, #5 ...) in the item name.");
  if (!/zip|chain/i.test(line.productName)) return skip("Not a zipper, chain roll, tape, slider or pin.");
  const gaugeRates = rates.gauges.find((item) => item.gauge === gauge);
  if (!gaugeRates) return skip(`No costing rates for #${gauge}. Add them in Costing rates.`);
  if (!(line.quantity > 0)) return skip("No quantity.");
  const end = endOf(line.productName);
  const material = isAluminium(named) ? "Aluminium" : "Brass";
  const kind = unitKind(line.unit);
  const chainSource = isPlatingJob(line.productName) ? "plating-only" : hasCustomerChain(line.productName) ? "no-chain" : "full";
  // A chain roll sold by the meter or roll: each meter is one "piece" of 100 cm, teeth all along.
  // A chain roll counted in pieces with no size is a count of rolls.
  const asRolls = end === "Chain roll" && kind === "piece" && !sizeInCm(line.size);
  if (end === "Chain roll" && (kind !== "piece" || asRolls)) {
    const meters = kind === "roll" || asRolls ? line.quantity * gaugeRates.rollMeters : line.quantity;
    return {
      line: {
        ...line, quantity: meters, gauge, end, material, noSlider: true, countUnit: "Mtr", chainSource,
        sizeCm: 100, cutCm: 100, meters, rolls: meters / gaugeRates.rollMeters,
        tapeKg: material === "Aluminium" ? 0 : meters / gaugeRates.tapeMetersPerKg,
        teethCm: 100, brassGramsPerZipper: material === "Aluminium" ? 0 : gaugeRates.brassGramsPerMeter,
        brassKg: material === "Aluminium" ? 0 : (meters * gaugeRates.brassGramsPerMeter) / 1000,
        gapBrassKg: 0, plated: chainSource === "plating-only" || (material === "Brass" && isPlated(line.finish, rates)),
        plainTeeth: isPlainTeeth(line.productName),
      },
    };
  }
  const sizeCm = sizeInCm(line.size);
  if (!sizeCm) return skip("No size on the line.");
  const open = end === "Open end" || end === "2-way open end";
  const cutCm = sizeCm + gaugeRates.marginCm;
  const meters = (cutCm * line.quantity) / 100;
  const teethCm = sizeCm - rates.teethDeductionCm;
  const brassGramsPerZipper = material === "Aluminium" ? 0 : (teethCm / 100) * gaugeRates.brassGramsPerMeter;
  return {
    line: {
      ...line,
      gauge,
      end,
      material,
      noSlider: end === "Chain roll" || hasNoSlider(line.productName) || customerSlider,
      chainSource,
      countUnit: "Pcs",
      sizeCm,
      cutCm,
      meters,
      rolls: meters / gaugeRates.rollMeters,
      tapeKg: material === "Aluminium" ? 0 : meters / gaugeRates.tapeMetersPerKg,
      teethCm,
      brassGramsPerZipper,
      brassKg: (brassGramsPerZipper * line.quantity) / 1000,
      gapBrassKg: open && material === "Brass" ? ((gaugeRates.openEndGapCm / 100) * gaugeRates.brassGramsPerMeter * line.quantity) / 1000 : 0,
      plated: chainSource === "plating-only" || (material === "Brass" && isPlated(line.finish, rates)),
      plainTeeth: isPlainTeeth(line.productName),
    },
  };
}

function item(key: string, name: string, unit: string, required: number, rejection: number, unitPrice: number, pieces: number): CostItem {
  const total = required + rejection;
  const expense = total * unitPrice;
  return { key, name, unit, required, rejection, total, unitPrice, rejectionValue: rejection * unitPrice, expense, perPiece: pieces ? expense / pieces : 0 };
}

const sum = <T,>(rows: T[], pick: (row: T) => number) => rows.reduce((total, row) => total + pick(row), 0);

function aluminiumRollItems(lines: CostedLine[], g: GaugeRates, rates: CostingRates, pieces: number) {
  const gramsPerMeter = aluminiumRatesFor(rates, g).gramsPerMeter;
  const tapeKg = sum(lines, (line) => line.meters) / g.tapeMetersPerKg;
  const yCutKg = sum(lines.filter((line) => !line.plainTeeth), (line) => line.meters) * gramsPerMeter / 1000;
  const plainKg = sum(lines.filter((line) => line.plainTeeth), (line) => line.meters) * gramsPerMeter / 1000;
  return [
    item("tape", "Tape", "Kg", tapeKg, 0, g.tapePricePerKg, pieces),
    ...(yCutKg > 0 ? [item("aluminium-teeth", "Aluminium teeth (Y-cut)", "Kg", yCutKg, 0, rates.aluminiumTeethPricePerKg ?? 1580, pieces)] : []),
    ...(plainKg > 0 ? [item("aluminium-teeth-plain", "Aluminium teeth (plain)", "Kg", plainKg, 0, rates.aluminiumPlainTeethPricePerKg ?? 1355, pieces)] : []),
  ];
}

export function costSection(lines: CostedLine[], rates: CostingRates): CostSection {
  const { gauge, end, material, countUnit, chainSource } = lines[0];
  if (end === "Moulding") {
    const rate = lines[0].mouldingRate!;
    const pieces = sum(lines, (line) => line.quantity);
    const items = [item(`moulding-${rate.name}`, rate.name, "Pcs", pieces, 0, rate.costPerPc, pieces)];
    const totalExpense = sum(items, (row) => row.expense);
    return {
      gauge, end, material, countUnit, chainSource, customerSliders: 0, pieces, meters: 0, rolls: 0, tapeKg: 0, brassKg: 0, lines,
      wastage: { kg: 0, rolls: 0, meters: 0, brassKg: 0, tapeKg: 0 }, scrap: { kg: 0, value: 0, perPiece: 0 },
      items, totalExpense, rejectionValue: 0, materialCost: totalExpense, perPiece: pieces ? totalExpense / pieces : 0,
    };
  }
  const g = rates.gauges.find((itemRates) => itemRates.gauge === gauge)!;
  const pieces = sum(lines, (line) => line.quantity);
  const meters = sum(lines, (line) => line.meters);
  const platedMeters = sum(lines.filter((line) => line.plated), (line) => line.meters);
  const tapeKg = sum(lines, (line) => line.tapeKg);
  const brassKg = sum(lines, (line) => line.brassKg);
  const gapBrassKg = sum(lines, (line) => line.gapBrassKg);

  // Aluminium zippers' parts and packing come from their own rates (D-095).
  const parts = material === "Aluminium" ? aluminiumRatesFor(rates, g) : { ...g, sliderPerPc: g.sliderPerPc ?? 0 };
  const packingPerPc = material === "Aluminium" ? rates.aluminium?.packingPerPc ?? rates.packingPerPc : rates.packingPerPc;
  if (end === "Tape" || end === "Slider" || end === "Pin") {
    const twoWay = /(2|two)[\s-]*way/i.test(lines[0].productName);
    const items = [end === "Tape"
      ? item("tape", "Tape", "Kg", tapeKg, 0, g.tapePricePerKg, pieces)
      : end === "Slider"
        // Each slider at its own kind's price when the stock has it (D-102), else the gauge's rate.
        ? item("slider", "Slider (sold alone)", "Pcs", pieces, 0, pieces ? sum(lines, (line) => line.quantity * (line.sliderPrice ?? parts.sliderPerPc)) / pieces : parts.sliderPerPc, pieces)
        : item(twoWay ? "two-way-pin-box" : "pin-box", twoWay ? "Two-way pin box set" : "Pin box set", "Pcs", pieces, 0, twoWay ? parts.twoWayPinBoxSetPerPc : parts.pinBoxSetPerPc, pieces)];
    const totalExpense = sum(items, (row) => row.expense);
    return {
      gauge, end, material, countUnit, chainSource, customerSliders: 0, pieces, meters: 0, rolls: 0, tapeKg, brassKg: 0, lines,
      wastage: { kg: 0, rolls: 0, meters: 0, brassKg: 0, tapeKg: 0 }, scrap: { kg: 0, value: 0, perPiece: 0 },
      items, totalExpense, rejectionValue: 0, materialCost: totalExpense, perPiece: pieces ? totalExpense / pieces : 0,
    };
  }
  const aluminium = material === "Aluminium";
  // Ready-made aluminium chain: no tape or brass wastage of ours (D-060).
  const kg = aluminium || chainSource !== "full" ? 0 : wastageKg(meters, rates);
  const wasteRolls = kg / g.rollWeightKg;
  const wasteMeters = wasteRolls * g.rollMeters;
  const wastage = { kg, rolls: wasteRolls, meters: wasteMeters, brassKg: wasteRolls * g.brassKgPerRoll, tapeKg: wasteMeters / g.tapeMetersPerKg };

  const scrapKg = chainSource === "full" ? wastage.brassKg + gapBrassKg : 0;
  const scrapValue = scrapKg * rates.brassPricePerKg * (rates.scrapRecoveryPercent / 100);

  const sliders = sum(lines.filter((line) => !line.noSlider), (line) => line.quantity * (end === "2-way open end" ? 2 : 1));
  const customerSliders = sum(lines.filter((line) => line.noSlider && end !== "Chain roll"), (line) => line.quantity);
  const chain = chainSource === "no-chain" ? []
    : chainSource === "plating-only" ? (g.platingPerMeter > 0 ? [item("plating", "Plating (customer's chain)", "Meter", meters, 0, g.platingPerMeter, pieces)] : [])
    // An aluminium chain roll is made here from tape and aluminium teeth (D-065).
    : aluminium && end === "Chain roll"
    ? aluminiumRollItems(lines, g, rates, pieces)
    : aluminium
    ? [item("aluminium-chain", "Aluminium chain", "Meter", meters, 0, aluminiumRatesFor(rates, g).chainPerMeter, pieces)]
    : [
      item("tape", "Tape", "Kg", tapeKg, wastage.tapeKg, g.tapePricePerKg, pieces),
      // A rate of 0 means not charged: the item is left off the costing.
      ...(g.dyeingPerMeter > 0 ? [item("dyeing", "Dyeing", "Meter", meters, wastage.meters, g.dyeingPerMeter, pieces)] : []),
      ...(platedMeters > 0 && g.platingPerMeter > 0 ? [item("plating", "Plating", "Meter", platedMeters, wastage.meters * (platedMeters / meters), g.platingPerMeter, pieces)] : []),
      item("brass", "Brass", "Kg", brassKg, wastage.brassKg + gapBrassKg, rates.brassPricePerKg, pieces),
    ];
  const components = end === "Chain roll" ? [] : [
    end === "2-way open end"
      ? item("two-way-pin-box", "Two-way pin box set", "Pcs", pieces, 0, parts.twoWayPinBoxSetPerPc, pieces)
      : end === "Open end"
        ? item("pin-box", "Pin box set", "Pcs", pieces, 0, parts.pinBoxSetPerPc, pieces)
        : item("bottom-stop", "Bottom stop", "Pcs", pieces, 0, parts.bottomStopPerPc, pieces),
    ...(sliders > 0 ? [item("puller", end === "2-way open end" ? "Puller / slider (2 per piece)" : "Puller / slider", "Pcs", sliders, 0, parts.pullerPerPc, pieces)] : []),
    item("top-stop", "Top stop (2 per piece)", "Pcs", pieces * 2, 0, parts.topStopPerPc, pieces),
    item("packing", "Packing", "Pcs", pieces, 0, packingPerPc, pieces),
  ];
  const items = [...chain, ...components];
  const totalExpense = sum(items, (row) => row.expense);
  const materialCost = totalExpense - scrapValue;
  return {
    gauge, end, material, countUnit, chainSource, customerSliders, pieces, meters, rolls: meters / g.rollMeters, tapeKg, brassKg, lines, wastage,
    scrap: { kg: scrapKg, value: scrapValue, perPiece: pieces ? scrapValue / pieces : 0 },
    items, totalExpense, rejectionValue: sum(items, (row) => row.rejectionValue), materialCost, perPiece: pieces ? materialCost / pieces : 0,
  };
}

/* The whole order: one section per gauge and end, as the master sheet has one sheet each. */
export function costOrder(lines: CostingLineInput[], rates: CostingRates, revenue: number) {
  const costed: CostedLine[] = [];
  const skipped: Skipped[] = [];
  for (const line of lines) {
    const result = costLine(line, rates);
    if (result.line) costed.push(result.line);
    if (result.skipped) skipped.push(result.skipped);
  }
  const groups = new Map<string, CostedLine[]>();
  for (const line of costed) {
    const key = `${line.gauge}|${line.end}|${line.material}|${line.countUnit}|${line.chainSource}|${line.mouldingRate?.name ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  const sections = [...groups.values()]
    .map((group) => costSection(group, rates))
    .sort((a, b) => Number(a.gauge) - Number(b.gauge) || a.end.localeCompare(b.end) || a.material.localeCompare(b.material));
  const pieces = sum(sections, (section) => section.pieces);
  const materialCost = sum(sections, (section) => section.materialCost);
  // D-099: what a line that could not be costed sells for is left out of the revenue the profit is worked
  // on, as invoice costings already do; otherwise its value would count as profit with no cost against it.
  const skippedNos = new Set(skipped.map((row) => row.lineNo));
  const leftOutRevenue = sum(lines.filter((line) => skippedNos.has(line.lineNo)), (line) => line.amount ?? 0);
  const costedRevenue = revenue - leftOutRevenue;
  const profit = costedRevenue - materialCost;
  return {
    sections,
    skipped,
    totals: {
      pieces,
      meters: sum(sections, (section) => section.meters),
      tapeKg: sum(sections, (section) => section.tapeKg + section.wastage.tapeKg),
      brassKg: sum(sections, (section) => section.brassKg + section.wastage.brassKg),
      totalExpense: sum(sections, (section) => section.totalExpense),
      scrapValue: sum(sections, (section) => section.scrap.value),
      materialCost,
      perPiece: pieces ? materialCost / pieces : 0,
      revenue: costedRevenue,
      leftOutRevenue,
      profit,
      marginPercent: costedRevenue ? (profit / costedRevenue) * 100 : 0,
    },
  };
}
