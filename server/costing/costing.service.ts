/*
 * Order costing report (D-055): an order's lines costed with the costing
 * rates. The rates are kept in erp_app_settings under "costing.rates",
 * apart from the general settings list; until they are saved, the master
 * sheet's rates (DEFAULT_COSTING_RATES) are used.
 */

import { z } from "zod";

import { recordAuditEvent } from "../auth/audit.service";
import { db } from "../core/database/client";
import { AppError } from "../core/errors/app-error";
import { allocateDocumentNumber } from "../inventory/inventory.service";
import { getSalesOrder } from "../sales/sales.service";
import { aluminiumFromBrass, DEFAULT_COSTING_RATES, DEFAULT_MOULDING_RATES, costOrder, type CostingRates, type MouldingRates } from "./costing-rules";
import { inventoryRateSuggestions, inventorySliderPrices, type RateSuggestion } from "./inventory-rates";
import type { SliderPrice } from "./costing-rules";

const KEY = "costing.rates";
const rate = z.number().finite().min(0).max(100000000);
const positive = z.number().finite().gt(0).max(100000000);

export const gaugeRatesSchema = z.object({
  gauge: z.string().trim().regex(/^\d+(\.\d+)?$/, "Use a number, e.g. 4.5 or 5.").transform((value) => String(Number(value))),
  marginCm: rate,
  rollMeters: positive,
  tapeMetersPerKg: positive,
  brassGramsPerMeter: rate,
  rollWeightKg: positive,
  brassKgPerRoll: rate,
  openEndGapCm: rate,
  tapePricePerKg: rate,
  dyeingPerMeter: rate,
  platingPerMeter: rate,
  bottomStopPerPc: rate,
  pinBoxSetPerPc: rate,
  // Rates saved before 2-way zippers (D-059) have none: the default is used.
  twoWayPinBoxSetPerPc: rate.optional(),
  aluminiumChainPerMeter: rate.optional(),
  aluminiumGramsPerMeter: rate.optional(),
  topStopPerPc: rate,
  pullerPerPc: rate,
  // D-087; saved before it: 0 (sliders sold alone stay not costed).
  sliderPerPc: rate.optional(),
});

/* Aluminium zippers' own rates for one gauge (D-095). */
export const aluminiumGaugeSchema = z.object({
  gauge: z.string().trim().regex(/^\d+(\.\d+)?$/, "Use a number, e.g. 4.5 or 5.").transform((value) => String(Number(value))),
  chainPerMeter: rate,
  gramsPerMeter: rate,
  bottomStopPerPc: rate,
  pinBoxSetPerPc: rate,
  twoWayPinBoxSetPerPc: rate,
  topStopPerPc: rate,
  pullerPerPc: rate,
  sliderPerPc: rate,
});

export const costingRatesSchema = z.object({
  brassPricePerKg: rate,
  // Saved before D-065: the default is used.
  aluminiumTeethPricePerKg: rate.optional(),
  aluminiumPlainTeethPricePerKg: rate.optional(),
  packingPerPc: rate,
  scrapRecoveryPercent: z.number().finite().min(0).max(100),
  teethDeductionCm: rate,
  wastageSmallKg: rate,
  wastageMediumKg: rate,
  wastageLargeKgPer1000m: rate,
  platedFinishes: z.array(z.string().trim().min(1).max(40)).max(30),
  gauges: z.array(gaugeRatesSchema).min(1).max(20),
  // Saved before D-095: aluminium zippers start from the brass gauges' rates.
  aluminium: z.object({ packingPerPc: rate, gauges: z.array(aluminiumGaugeSchema).max(20) }).optional(),
}).superRefine((value, context) => {
  const gauges = value.gauges.map((item) => item.gauge);
  if (new Set(gauges).size !== gauges.length) context.addIssue({ code: "custom", path: ["gauges"], message: "Each gauge only once." });
  const aluminium = value.aluminium?.gauges.map((item) => item.gauge) ?? [];
  if (new Set(aluminium).size !== aluminium.length) context.addIssue({ code: "custom", path: ["aluminium", "gauges"], message: "Each aluminium gauge only once." });
  // The cut margin and roll length come from the gauge's main rates.
  const missing = aluminium.filter((gauge) => !gauges.includes(gauge));
  if (missing.length) context.addIssue({ code: "custom", path: ["aluminium", "gauges"], message: `Add #${missing.join(", #")} to the per-gauge rates too: its cut margin and roll length come from there.` });
});

/*
 * Monthly rates (D-080): a month (YYYY-MM) can have its own rates, kept under
 * "costing.rates.YYYY-MM". A costing dated in that month uses them; months
 * without their own rates use the general rates ("costing.rates").
 */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const monthSchema = z.string().trim().regex(MONTH, "Use a month like 2026-11.");
const keyFor = (month?: string | null) => (month ? `${KEY}.${month}` : KEY);
export const monthOf = (date: unknown) => {
  const month = String(date ?? "").slice(0, 7);
  return MONTH.test(month) ? month : null;
};

type LoadedRates = CostingRates & { configured: boolean; month: string | null; monthConfigured: boolean };

export async function getCostingRates(month?: string | null): Promise<LoadedRates> {
  const wanted = month ? monthSchema.parse(month) : null;
  if (wanted) {
    const own = await db.orm.public.AppSetting.where({ key: keyFor(wanted) }).first();
    if (own) return { ...readRates(own.value), configured: true, month: wanted, monthConfigured: true };
  }
  const row = await db.orm.public.AppSetting.where({ key: KEY }).first();
  if (!row) return { ...DEFAULT_COSTING_RATES, configured: false, month: wanted, monthConfigured: false };
  return { ...readRates(row.value), configured: true, month: wanted, monthConfigured: false };
}

/* The months that have their own rates, newest first. */
export async function listRateMonths() {
  const list = await rows<{ key: string }>(db.runtime(), db.raw.sql`
    select key from erp_app_settings where key like ${`${KEY}.%`} order by key desc
  `.returnsRow({ key: "pg/text@1" }).build());
  return list.map((row) => row.key.slice(KEY.length + 1)).filter((month) => MONTH.test(month));
}

/* Removes a month's own rates; that month goes back to the general rates. */
export async function deleteMonthRates(month: string, actorId: string) {
  const wanted = monthSchema.parse(month);
  await rows(db.runtime(), db.raw.sql`delete from erp_app_settings where key = ${keyFor(wanted)} returning key`.returnsRow({ key: "pg/text@1" }).build());
  await recordAuditEvent({ actorId, action: "COSTING_RATES_UPDATED", entityType: "AppSetting", entityId: null, metadata: { key: keyFor(wanted), removed: true } });
  return getCostingRates(wanted);
}

/*
 * Rates left at 0 are taken from the inventory (D-102): tape per kg, top
 * stop, bottom stop, puller / slider, slider sold alone and the pin box
 * sets, per gauge, metal and aluminium, at the stock's FIFO rate (D-098).
 * A rate that is set is never changed; dyeing, plating and the rest have
 * no inventory price and stay as they are. The costing lists what it took.
 */
const FROM_INVENTORY: Record<string, string[]> = {
  tapePricePerKg: ["tapePricePerKg"],
  topStopPerPc: ["topStopPerPc"],
  bottomStopPerPc: ["bottomStopPerPc"],
  pullerPerPc: ["pullerPerPc", "sliderPerPc"],
  pinBoxSetPerPc: ["pinBoxSetPerPc"],
  twoWayPinBoxSetPerPc: ["twoWayPinBoxSetPerPc"],
};

export type InventoryFill = { gauge: string; material: "Brass" | "Aluminium"; key: string; value: number };

export function fillZeroRates<T extends CostingRates>(rates: T, suggestions: RateSuggestion[]): T & { fromInventory: InventoryFill[] } {
  const fromInventory: InventoryFill[] = [];
  const fill = <G extends { gauge: string }>(gauge: G, material: "Brass" | "Aluminium"): G => {
    const next = { ...gauge } as Record<string, unknown>;
    for (const suggestion of suggestions.filter((item) => item.material === material && item.gauge === gauge.gauge)) {
      for (const key of FROM_INVENTORY[suggestion.key] ?? []) {
        if (key in next && Number(next[key] ?? 0) === 0 && suggestion.value > 0) {
          next[key] = suggestion.value;
          fromInventory.push({ gauge: gauge.gauge, material, key, value: suggestion.value });
        }
      }
    }
    return next as G;
  };
  return {
    ...rates,
    gauges: rates.gauges.map((gauge) => fill(gauge, "Brass")),
    ...(rates.aluminium ? { aluminium: { ...rates.aluminium, gauges: rates.aluminium.gauges.map((gauge) => fill(gauge, "Aluminium")) } } : {}),
    fromInventory,
  };
}

/* The rates a costing uses: the month's (or general) rates, zeros taken from the inventory (D-102). */
export async function costingRatesFor(month?: string | null, suggestions?: Promise<RateSuggestion[]>, sliders?: Promise<SliderPrice[]>) {
  const [rates, found, sliderPrices, moulding] = await Promise.all([getCostingRates(month), suggestions ?? inventoryRateSuggestions(), sliders ?? inventorySliderPrices(), getMouldingCostRates()]);
  // Sliders sold alone are priced as their own kind in stock (DA, Man, SS ...) (D-102).
  // Injection moulding has its own cost rates, kept under Injection moulding (D-107).
  return { ...fillZeroRates(rates, found), sliderPrices, moulding };
}

/*
 * Injection moulding cost rates (D-107): tipping and tag string cost per
 * piece, one set for all months, kept apart from the zipper rates under
 * "moulding.cost-rates" and edited under Injection moulding. Until saved,
 * the owner's sheet (Tag_String_cost.xlsx).
 */
const MOULDING_KEY = "moulding.cost-rates";
export const mouldingCostRatesSchema = z.object({
  rates: z.array(z.object({
    code: z.string().trim().max(40).default(""),
    name: z.string().trim().min(1, "Each rate needs an item name.").max(80),
    names: z.string().trim().max(400).default(""),
    costPerPc: rate,
  })).max(60),
  notCosted: z.string().trim().max(400).default(""),
});

export async function getMouldingCostRates(): Promise<MouldingRates & { configured?: boolean }> {
  const row = await db.orm.public.AppSetting.where({ key: MOULDING_KEY }).first();
  if (!row) return { ...DEFAULT_MOULDING_RATES, configured: false };
  let raw: unknown = null;
  try { raw = JSON.parse(row.value); } catch { raw = null; }
  const parsed = mouldingCostRatesSchema.safeParse(raw);
  if (!parsed.success) throw new AppError("The saved injection moulding cost rates are invalid; save them again.", { code: "SETTING_INVALID", status: 500 });
  return { ...parsed.data, configured: true };
}

export async function setMouldingCostRates(value: unknown, actorId: string) {
  const parsed = mouldingCostRatesSchema.safeParse(value);
  if (!parsed.success) throw new AppError("Cost rates validation failed.", { code: "VALIDATION_FAILED", status: 400, details: parsed.error.issues });
  await db.runtime().query(db.raw.sql`
    insert into erp_app_settings (key, value, "updatedBy", "updatedAt") values (${MOULDING_KEY}, ${JSON.stringify(parsed.data)}, ${actorId}::uuid, now())
    on conflict (key) do update set value = excluded.value, "updatedBy" = excluded."updatedBy", "updatedAt" = now()
    returning key
  `.returnsRow({ key: "pg/text@1" }).build() as never);
  await recordAuditEvent({ actorId, action: "COSTING_RATES_UPDATED", entityType: "AppSetting", entityId: null, metadata: { key: MOULDING_KEY } });
  return getMouldingCostRates();
}

/* One rates lookup per month for a run of costings; the inventory is read once. */
function ratesByMonth() {
  const cache = new Map<string, Promise<LoadedRates>>();
  let suggestions: Promise<RateSuggestion[]> | null = null;
  let sliders: Promise<SliderPrice[]> | null = null;
  return (date: unknown) => {
    const month = monthOf(date) ?? "";
    suggestions ??= inventoryRateSuggestions();
    sliders ??= inventorySliderPrices();
    if (!cache.has(month)) cache.set(month, costingRatesFor(month || null, suggestions, sliders));
    return cache.get(month)!;
  };
}

function readRates(value: string): CostingRates {
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    raw = null;
  }
  const parsed = costingRatesSchema.safeParse(raw);
  if (!parsed.success) throw new AppError("The saved costing rates are invalid; save them again.", { code: "SETTING_INVALID", status: 500 });
  const gauges = parsed.data.gauges.map((gauge) => ({
    ...gauge,
    twoWayPinBoxSetPerPc: gauge.twoWayPinBoxSetPerPc
      ?? DEFAULT_COSTING_RATES.gauges.find((item) => item.gauge === gauge.gauge)?.twoWayPinBoxSetPerPc
      ?? DEFAULT_COSTING_RATES.gauges[0].twoWayPinBoxSetPerPc,
    aluminiumChainPerMeter: gauge.aluminiumChainPerMeter
      ?? DEFAULT_COSTING_RATES.gauges.find((item) => item.gauge === gauge.gauge)?.aluminiumChainPerMeter
      ?? DEFAULT_COSTING_RATES.gauges[0].aluminiumChainPerMeter,
    aluminiumGramsPerMeter: gauge.aluminiumGramsPerMeter
      ?? DEFAULT_COSTING_RATES.gauges.find((item) => item.gauge === gauge.gauge)?.aluminiumGramsPerMeter
      ?? DEFAULT_COSTING_RATES.gauges[1].aluminiumGramsPerMeter,
    sliderPerPc: gauge.sliderPerPc ?? 0,
  }));
  return {
    ...parsed.data,
    aluminiumTeethPricePerKg: parsed.data.aluminiumTeethPricePerKg ?? DEFAULT_COSTING_RATES.aluminiumTeethPricePerKg,
    aluminiumPlainTeethPricePerKg: parsed.data.aluminiumPlainTeethPricePerKg ?? DEFAULT_COSTING_RATES.aluminiumPlainTeethPricePerKg,
    gauges,
    // Saved before D-095: aluminium zippers as they were costed then (brass parts, packing, old chain rate).
    aluminium: parsed.data.aluminium ?? { packingPerPc: parsed.data.packingPerPc, gauges: gauges.map(aluminiumFromBrass) },
  };
}

/* Saves the general rates, or with a month (YYYY-MM) that month's own rates. */
export async function setCostingRates(value: unknown, actorId: string, month?: string | null) {
  const wanted = month ? monthSchema.parse(month) : null;
  const parsed = costingRatesSchema.safeParse(value);
  if (!parsed.success) throw new AppError("Costing rates validation failed.", { code: "VALIDATION_FAILED", status: 400, details: parsed.error.issues });
  const json = JSON.stringify(parsed.data);
  const key = keyFor(wanted);
  await db.runtime().query(db.raw.sql`
    insert into erp_app_settings (key, value, "updatedBy", "updatedAt") values (${key}, ${json}, ${actorId}::uuid, now())
    on conflict (key) do update set value = excluded.value, "updatedBy" = excluded."updatedBy", "updatedAt" = now()
    returning key
  `.returnsRow({ key: "pg/text@1" }).build() as never);
  await recordAuditEvent({ actorId, action: "COSTING_RATES_UPDATED", entityType: "AppSetting", entityId: null, metadata: { key } });
  return getCostingRates(wanted);
}

/* The consumption and cost of one order, with its revenue (before sales tax) and profit. */
export async function getOrderCosting(salesOrderId: string) {
  const order = await getSalesOrder(salesOrderId);
  const rates = await costingRatesFor(monthOf(order.orderDate));
  const revenue = Number(order.subtotal) - Number(order.discountTotal);
  const lines = order.lines.map((line, index) => ({
    lineNo: line.lineNo ?? index + 1,
    productName: line.productName,
    size: line.size ?? null,
    finish: line.finish ?? null,
    quantity: Number(line.quantity),
    // D-099: the line's own unit (a chain roll in Mtr, a zipper in dozens), teeth type and slider.
    unit: line.unit ?? null,
    teethType: line.teethType ?? null,
    slider: line.slider ?? null,
    amount: Number(line.quantity) * Number(line.unitPrice) * (1 - Number(line.discountPercent ?? 0) / 100),
  }));
  return {
    order: {
      id: order.id,
      orderNumber: order.orderNumber,
      orderDate: order.orderDate,
      status: order.status,
      customerName: order.customer?.name ?? null,
      lines: order.lines.map((line) => ({ id: line.id, productName: line.productName, size: line.size, finish: line.finish, teethType: line.teethType, slider: line.slider, tapeColor: line.tapeColor, quantity: Number(line.quantity), unit: line.unit })),
    },
    ratesConfigured: rates.configured,
    rates,
    ...costOrder(lines, rates, revenue),
  };
}

/*
 * Quick costing (D-059): the costing document for lines typed in by hand,
 * for quick documentation. It only reads the costing rates: no order,
 * invoice, stock or accounting entry is made, and nothing is saved.
 */
export const quickCostingSchema = z.object({
  customerName: z.string().trim().max(160).default(""),
  reference: z.string().trim().max(80).default(""),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-16."),
  lines: z.array(z.object({
    productName: z.string().trim().min(1, "Each line needs an item, e.g. #5 Metal Zipper Close End.").max(160),
    size: z.string().trim().max(40).default(""),
    finish: z.string().trim().max(60).default(""),
    quantity: z.number().finite().gt(0, "Quantity must be more than 0.").max(100000000),
    unitPrice: z.number().finite().min(0).max(100000000).default(0),
    unit: z.enum(["Pcs", "Mtr", "Roll"]).default("Pcs"),
  })).min(1, "Add at least one line.").max(100),
});

export async function getQuickCosting(input: unknown) {
  const parsed = quickCostingSchema.safeParse(input);
  if (!parsed.success) throw new AppError("Quick costing validation failed.", { code: "VALIDATION_FAILED", status: 400, details: parsed.error.issues });
  const { customerName, reference, date, lines } = parsed.data;
  const rates = await costingRatesFor(monthOf(date));
  const revenue = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  const costLines = lines.map((line, index) => ({
    lineNo: index + 1,
    productName: line.productName,
    size: line.size || null,
    finish: line.finish || null,
    quantity: line.quantity,
    unit: line.unit,
    amount: line.quantity * line.unitPrice,
  }));
  return {
    quick: true,
    order: {
      id: null,
      orderNumber: reference || "—",
      orderDate: date,
      status: null,
      customerName: customerName || "—",
      lines: lines.map((line, index) => ({ id: String(index + 1), ...line })),
    },
    ratesConfigured: rates.configured,
    rates,
    ...costOrder(costLines, rates, revenue),
  };
}

/* ------------------------------------------------------------------ */
/* Costing history (D-060)                                             */
/* ------------------------------------------------------------------ */

type CostingResult = Awaited<ReturnType<typeof getQuickCosting>>;
type Runner = Parameters<Parameters<typeof db.transaction>[0]>[0] | ReturnType<typeof db.runtime>;

async function rows<T>(runner: Runner, plan: unknown) {
  return (await runner.query(plan as never)) as unknown as T[];
}

const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

async function insertRecord(tx: Runner, input: {
  source: "QUICK" | "INVOICE"; date: string; customerName: string; reference: string; result: CostingResult | Record<string, unknown>;
  totals: { pieces: number; revenue: number; materialCost: number; profit: number }; notCostedRevenue: number;
}, actorId: string) {
  const number = await allocateDocumentNumber(tx as never, "QC");
  const data = JSON.stringify({ ...input.result, recordNumber: number });
  const [row] = await rows<{ id: string; recordNumber: string }>(tx, db.raw.sql`
    insert into erp_costing_records (id, "recordNumber", source, "documentDate", "customerName", reference, pieces, revenue, "materialCost", profit, "notCostedRevenue", data, "createdBy", "createdAt")
    values (gen_random_uuid(), ${number}, ${input.source}, ${input.date}, nullif(${input.customerName}, ''), nullif(${input.reference}, ''),
      ${String(input.totals.pieces)}::numeric, ${money(input.totals.revenue)}::numeric, ${money(input.totals.materialCost)}::numeric,
      ${money(input.totals.profit)}::numeric, ${money(input.notCostedRevenue)}::numeric, ${data}, ${actorId}::uuid, now())
    on conflict (source, reference) where source = 'INVOICE' do update set
      "documentDate" = excluded."documentDate", "customerName" = excluded."customerName", pieces = excluded.pieces,
      revenue = excluded.revenue, "materialCost" = excluded."materialCost", profit = excluded.profit,
      "notCostedRevenue" = excluded."notCostedRevenue",
      data = jsonb_set(excluded.data::jsonb, '{recordNumber}', to_jsonb(erp_costing_records."recordNumber"))::text
    returning id::text as id, "recordNumber"
  `.returnsRow({ id: "pg/text@1", recordNumber: "pg/text@1" }).build());
  return row;
}

/* Saves a quick costing to the history; still no order, invoice or accounting entry. */
export async function saveQuickCosting(input: unknown, actorId: string) {
  const result = await getQuickCosting(input);
  const header = quickCostingSchema.parse(input);
  const saved = await db.transaction(async (tx) => {
    const row = await insertRecord(tx, {
      source: "QUICK", date: header.date, customerName: header.customerName, reference: header.reference, result,
      totals: result.totals, notCostedRevenue: 0,
    }, actorId);
    await recordAuditEvent({ actorId, action: "COSTING_SAVED", entityType: "CostingRecord", entityId: row.id, metadata: { recordNumber: row.recordNumber } }, tx);
    return row;
  });
  return getCostingRecord(saved.id);
}

export const costingRecordQuerySchema = z.object({
  // A pasted long text is cut to 120 characters rather than refused (D-080).
  search: z.string().default("").transform((value) => value.trim().slice(0, 120)),
  source: z.enum(["", "QUICK", "INVOICE"]).default(""),
  // D-107: "MOULDING" lists injection moulding costings only (INJ-… invoices).
  business: z.enum(["", "MOULDING"]).default(""),
  from: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default(""),
  to: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default(""),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export async function listCostingRecords(query: unknown) {
  const parsed = costingRecordQuerySchema.safeParse(query ?? {});
  if (!parsed.success) throw new AppError("Invalid filters.", { code: "VALIDATION_FAILED", status: 400, details: parsed.error.issues });
  const filters = parsed.data;
  const pageSize = 50;
  const like = `%${filters.search.toLowerCase()}%`;
  const list = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select id::text as id, "recordNumber", source, "documentDate", coalesce("customerName", '') as "customerName", coalesce(reference, '') as reference,
      pieces::text as pieces, revenue::text as revenue, "materialCost"::text as "materialCost", profit::text as profit, "notCostedRevenue"::text as "notCostedRevenue"
    from erp_costing_records
    where (${filters.search} = '' or lower(coalesce("customerName", '') || ' ' || coalesce(reference, '') || ' ' || "recordNumber") like ${like})
      and (${filters.source} = '' or source = ${filters.source})
      -- D-107: injection moulding costings (INJ-…) only under Injection moulding, and only they there.
      and ((upper(coalesce(reference, '')) like 'INJ-%') = (${filters.business} = 'MOULDING'))
      and (${filters.from} = '' or "documentDate" >= ${filters.from})
      and (${filters.to} = '' or "documentDate" <= ${filters.to})
    order by "documentDate" desc, "recordNumber" desc
    limit ${pageSize + 1} offset ${(filters.page - 1) * pageSize}
  `.returnsRow({
    id: "pg/text@1", recordNumber: "pg/text@1", source: "pg/text@1", documentDate: "pg/text@1", customerName: "pg/text@1", reference: "pg/text@1",
    pieces: "pg/text@1", revenue: "pg/text@1", materialCost: "pg/text@1", profit: "pg/text@1", notCostedRevenue: "pg/text@1",
  }).build());
  const [sums] = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select count(*)::text as count, coalesce(sum(revenue), 0)::text as revenue,
      -- A costing with no value (order sheet, prices in dollars) has no profit or loss to count.
      coalesce(sum("materialCost") filter (where revenue > 0), 0)::text as "materialCost",
      coalesce(sum(profit) filter (where revenue > 0), 0)::text as profit,
      count(*) filter (where revenue = 0)::text as "noValue"
    from erp_costing_records
    where (${filters.search} = '' or lower(coalesce("customerName", '') || ' ' || coalesce(reference, '') || ' ' || "recordNumber") like ${like})
      and (${filters.source} = '' or source = ${filters.source})
      -- D-107: injection moulding costings (INJ-…) only under Injection moulding, and only they there.
      and ((upper(coalesce(reference, '')) like 'INJ-%') = (${filters.business} = 'MOULDING'))
      and (${filters.from} = '' or "documentDate" >= ${filters.from})
      and (${filters.to} = '' or "documentDate" <= ${filters.to})
  `.returnsRow({ count: "pg/text@1", revenue: "pg/text@1", materialCost: "pg/text@1", profit: "pg/text@1", noValue: "pg/text@1" }).build());
  return { records: list.slice(0, pageSize), hasMore: list.length > pageSize, page: filters.page, totals: sums };
}

type RecordRow = {
  id: string; recordNumber: string; source: string; documentDate: string; customerName: string; reference: string;
  revenue: string; materialCost: string; profit: string; notCostedRevenue: string; data: string; createdAt: string;
};

export async function getCostingRecord(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("Costing not found.", { code: "COSTING_NOT_FOUND", status: 404 });
  const [row] = await rows<RecordRow>(db.runtime(), db.raw.sql`
    select id::text as id, "recordNumber", source, "documentDate", coalesce("customerName", '') as "customerName", coalesce(reference, '') as reference,
      revenue::text as revenue, "materialCost"::text as "materialCost", profit::text as profit, "notCostedRevenue"::text as "notCostedRevenue", data, "createdAt"::text as "createdAt"
    from erp_costing_records where id = ${id}::uuid
  `.returnsRow({
    id: "pg/text@1", recordNumber: "pg/text@1", source: "pg/text@1", documentDate: "pg/text@1", customerName: "pg/text@1", reference: "pg/text@1",
    revenue: "pg/text@1", materialCost: "pg/text@1", profit: "pg/text@1", notCostedRevenue: "pg/text@1", data: "pg/text@1", createdAt: "pg/text@1",
  }).build());
  if (!row) throw new AppError("Costing not found.", { code: "COSTING_NOT_FOUND", status: 404 });
  return { ...row, data: JSON.parse(row.data) };
}

export const costingRecordEditSchema = z.object({
  customerName: z.string().trim().max(160).optional(),
  reference: z.string().trim().max(80).optional(),
  // D-083: the costing's date can be corrected.
  documentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-18.").refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Not a real date.").optional(),
});

/*
 * Sets the customer, the date (D-083) and, for a quick costing, the
 * reference; the printout follows. An invoice costing moved into another
 * month is costed again with that month's rates (D-080).
 */
export async function updateCostingRecord(id: string, input: unknown, actorId: string) {
  const record = await getCostingRecord(id);
  const parsed = costingRecordEditSchema.safeParse(input);
  if (!parsed.success) throw new AppError("Costing validation failed.", { code: "VALIDATION_FAILED", status: 400, details: parsed.error.issues });
  const customerName = parsed.data.customerName ?? record.customerName;
  const reference = record.source === "QUICK" && parsed.data.reference !== undefined ? parsed.data.reference : record.reference;
  const documentDate = parsed.data.documentDate ?? String(record.documentDate).slice(0, 10);
  let data = { ...record.data, order: { ...record.data.order, customerName: customerName || "—", orderNumber: reference || "—", orderDate: documentDate } };
  let totals: { pieces: string; revenue: string; materialCost: string; profit: string; notCostedRevenue: string } | null = null;
  if (record.source === "INVOICE" && monthOf(documentDate) !== monthOf(record.documentDate)) {
    const invoice = savedInvoice({ recordNumber: record.recordNumber, reference: record.reference, documentDate, customerName }, record.data);
    const costing = invoiceCosting(invoice, await costingRatesFor(monthOf(documentDate)));
    data = { ...record.data, ...costing.data, recordNumber: record.recordNumber, order: { ...costing.data.order, customerName: customerName || "—" } };
    totals = {
      pieces: String(costing.totals.pieces), revenue: money(costing.totals.revenue), materialCost: money(costing.totals.materialCost),
      profit: money(costing.totals.profit), notCostedRevenue: money(costing.notCostedRevenue),
    };
  }
  await db.transaction(async (tx) => {
    await rows(tx, db.raw.sql`
      update erp_costing_records set "customerName" = nullif(${customerName}, ''), reference = nullif(${reference}, ''), "documentDate" = ${documentDate},
        data = ${JSON.stringify(data)}
      where id = ${id}::uuid returning id
    `.returnsRow({ id: "pg/uuid@1" }).build());
    if (totals) {
      await rows(tx, db.raw.sql`
        update erp_costing_records set pieces = ${totals.pieces}::numeric, revenue = ${totals.revenue}::numeric, "materialCost" = ${totals.materialCost}::numeric,
          profit = ${totals.profit}::numeric, "notCostedRevenue" = ${totals.notCostedRevenue}::numeric
        where id = ${id}::uuid returning id
      `.returnsRow({ id: "pg/uuid@1" }).build());
    }
    await recordAuditEvent({ actorId, action: "COSTING_UPDATED", entityType: "CostingRecord", entityId: id, metadata: {
      recordNumber: record.recordNumber, customerName, ...(documentDate !== String(record.documentDate).slice(0, 10) ? { documentDate, previousDate: record.documentDate, recosted: Boolean(totals) } : {}),
    } }, tx);
  });
  return getCostingRecord(id);
}

/* Quick costings saved by mistake can go; invoice costings stay with their invoice. */
export async function deleteCostingRecord(id: string, actorId: string) {
  const record = await getCostingRecord(id);
  if (record.source !== "QUICK") throw new AppError("Only quick costings can be deleted.", { code: "COSTING_NOT_DELETABLE", status: 409 });
  await db.transaction(async (tx) => {
    await rows(tx, db.raw.sql`delete from erp_costing_records where id = ${id}::uuid returning id`.returnsRow({ id: "pg/uuid@1" }).build());
    await recordAuditEvent({ actorId, action: "COSTING_DELETED", entityType: "CostingRecord", entityId: id, metadata: { recordNumber: record.recordNumber } }, tx);
  });
  return { id };
}

/*
 * Invoice costing (D-060): one costing per invoice from its lines, revenue
 * the line amounts before sales tax. Lines that are not zippers or chain
 * (tape sold by kg, loose sliders, pins) are listed as not costed, their
 * value kept apart from the profit. Saving an invoice again replaces it.
 */
export const invoiceCostingSchema = z.object({
  invoices: z.array(z.object({
    number: z.string().trim().min(1).max(80),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    customerName: z.string().trim().max(160).default(""),
    kind: z.string().trim().max(60).default(""),
    usd: z.boolean().default(false),
    notes: z.array(z.string().max(300)).max(50).default([]),
    lines: z.array(z.object({
      productName: z.string().trim().min(1).max(200),
      size: z.string().trim().max(40).default(""),
      finish: z.string().trim().max(80).default(""),
      tapeColor: z.string().trim().max(60).default(""),
      unit: z.string().trim().max(20).default("Pcs"),
      quantity: z.number().finite().gt(0),
      amount: z.number().finite().min(0).nullable().default(null),
    })).max(300),
  })).min(1).max(500),
});

export function invoiceCosting(invoice: z.infer<typeof invoiceCostingSchema>["invoices"][number], rates: CostingRates & { configured?: boolean }) {
  const lines = invoice.lines.map((line, index) => ({
    lineNo: index + 1, productName: line.productName, size: line.size || null, finish: line.finish || null, quantity: line.quantity, unit: line.unit,
  }));
  const probe = costOrder(lines, rates, 0);
  const skipped = new Set(probe.skipped.map((row) => row.lineNo));
  // Every invoice is in PKR (owner, D-087): a "USD" heading on a sheet was a template slip, never dollars.
  const value = (keep: (lineNo: number) => boolean) => invoice.lines.reduce((total, line, index) => total + (keep(index + 1) ? (line.amount ?? 0) : 0), 0);
  const revenue = value((lineNo) => !skipped.has(lineNo));
  const notCostedRevenue = value((lineNo) => skipped.has(lineNo));
  const result = costOrder(lines, rates, revenue);
  const notes = [...invoice.notes];
  if (notCostedRevenue > 0) notes.push(`Not costed lines are worth ${money(notCostedRevenue)} (before sales tax), kept apart from the profit.`);
  return {
    data: {
      quick: false,
      invoice: true,
      notes,
      order: {
        id: null, orderNumber: invoice.number, orderDate: invoice.date, status: null, customerName: invoice.customerName || "—",
        lines: invoice.lines.map((line, index) => ({ id: String(index + 1), ...line })),
      },
      ratesConfigured: Boolean(rates.configured),
      rates,
      ...result,
    },
    totals: result.totals,
    notCostedRevenue,
  };
}

export async function importInvoiceCostings(input: unknown, actorId: string) {
  const parsed = invoiceCostingSchema.safeParse(input);
  if (!parsed.success) throw new AppError("Invoice costing validation failed.", { code: "VALIDATION_FAILED", status: 400, details: parsed.error.issues });
  const ratesFor = ratesByMonth();
  const monthRates = new Map<string, LoadedRates>();
  for (const invoice of parsed.data.invoices) monthRates.set(invoice.date, await ratesFor(invoice.date));
  return db.transaction(async (tx) => {
    const saved: Array<{ recordNumber: string; reference: string }> = [];
    for (const invoice of parsed.data.invoices) {
      const costing = invoiceCosting(invoice, monthRates.get(invoice.date)!);
      const row = await insertRecord(tx, {
        source: "INVOICE", date: invoice.date, customerName: invoice.customerName, reference: invoice.number,
        result: costing.data, totals: costing.totals, notCostedRevenue: costing.notCostedRevenue,
      }, actorId);
      saved.push({ recordNumber: row.recordNumber, reference: invoice.number });
    }
    await recordAuditEvent({ actorId, action: "INVOICE_COSTINGS_IMPORTED", entityType: "CostingRecord", entityId: null, metadata: { count: saved.length } }, tx);
    return { saved };
  });
}

/*
 * Recalculates saved invoice costings with the costing rates (D-061), from
 * the invoice lines each costing keeps; numbers, dates and customers stay.
 * Each costing uses the rates of its own month (D-080). A date range
 * (from/to) limits the run. A batch at a time, so a slow database never
 * times out; a costing that cannot be read is reported and skipped, never
 * stopping the rest (D-080).
 */
export const recalculateSchema = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  // D-107: injection moulding costings (INJ-…) are recalculated from Moulding costing, the rest from Costing history.
  business: z.enum(["", "MOULDING"]).default(""),
  from: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default(""),
  to: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default(""),
});

type InvoiceInput = z.infer<typeof invoiceCostingSchema>["invoices"][number];
const text = (value: unknown, max: number) => (value === null || value === undefined ? "" : String(value)).trim().slice(0, max);
const isUsdNote = (note: string) => note.startsWith("Prices are in US dollars");
const generatedNote = (note: string) => isUsdNote(note) || note.startsWith("Not costed lines are worth");

/* A saved costing back into invoice lines, forgiving of old or hand-made data (text numbers, long notes). */
export function savedInvoice(record: { recordNumber: string; reference: string; documentDate: string; customerName: string }, saved: Record<string, any>): InvoiceInput {
  const notes: string[] = Array.isArray(saved?.notes) ? saved.notes.map((note: unknown) => String(note ?? "")) : [];
  const lines = Array.isArray(saved?.order?.lines) ? saved.order.lines : [];
  return {
    number: text(record.reference || record.recordNumber, 80),
    date: String(record.documentDate ?? "").slice(0, 10),
    customerName: text(record.customerName, 160),
    kind: text(saved?.kind, 60),
    // D-087: all invoices are PKR; an old "Prices are in US dollars" note is dropped on recalculation.
    usd: false,
    notes: notes.filter((note) => !generatedNote(note)),
    lines: lines.map((line: Record<string, unknown>) => {
      const amount = line?.amount === null || line?.amount === undefined || line?.amount === "" ? null : Number(String(line.amount).replace(/,/g, ""));
      return {
        productName: text(line?.productName, 200) || "(no item name)",
        size: text(line?.size, 40),
        finish: text(line?.finish, 80),
        tapeColor: text(line?.tapeColor, 60),
        unit: text(line?.unit, 20) || "Pcs",
        quantity: Number(String(line?.quantity ?? 0).replace(/,/g, "")) || 0,
        amount: amount !== null && Number.isFinite(amount) && amount >= 0 ? amount : null,
      };
    }),
  };
}

export async function recalculateInvoiceCostings(input: unknown, actorId: string) {
  const parsed = recalculateSchema.safeParse(input ?? {});
  if (!parsed.success) throw new AppError("Recalculate validation failed.", { code: "VALIDATION_FAILED", status: 400, details: parsed.error.issues });
  const { offset, limit, from, to, business } = parsed.data;
  const ratesFor = ratesByMonth();
  const [{ total }] = await rows<{ total: string }>(db.runtime(), db.raw.sql`
    select count(*)::text as total from erp_costing_records
    where source = 'INVOICE' and (${from} = '' or "documentDate" >= ${from}) and (${to} = '' or "documentDate" <= ${to})
      and ((upper(coalesce(reference, '')) like 'INJ-%') = (${business} = 'MOULDING'))
  `.returnsRow({ total: "pg/text@1" }).build());
  const batch = await rows<{ id: string; recordNumber: string; reference: string; documentDate: string; customerName: string; data: string }>(db.runtime(), db.raw.sql`
    select id::text as id, "recordNumber", coalesce(reference, '') as reference, "documentDate", coalesce("customerName", '') as "customerName", data
    from erp_costing_records
    where source = 'INVOICE' and (${from} = '' or "documentDate" >= ${from}) and (${to} = '' or "documentDate" <= ${to})
      and ((upper(coalesce(reference, '')) like 'INJ-%') = (${business} = 'MOULDING'))
    order by "recordNumber" limit ${limit} offset ${offset}
  `.returnsRow({ id: "pg/text@1", recordNumber: "pg/text@1", reference: "pg/text@1", documentDate: "pg/text@1", customerName: "pg/text@1", data: "pg/text@1" }).build());
  // D-103: a line saved without its amount takes it from the same invoice in the archive (Invoices list),
  // when the archive has it line for line: e.g. AF-26-1196, whose amount the first reading missed.
  const references = batch.map((record) => record.reference).filter(Boolean);
  const archived = references.length ? await rows<{ number: string; amounts: string }>(db.runtime(), db.raw.sql`
    select a.number, coalesce(json_agg(l.amount order by l."lineNo")::text, '[]') as amounts
    from erp_invoice_archive a join erp_invoice_archive_lines l on l."archiveId" = a.id
    where a.number = any(string_to_array(${references.join("|")}, '|')) group by a.number
  `.returnsRow({ number: "pg/text@1", amounts: "pg/text@1" }).build()) : [];
  const archiveAmounts = new Map(archived.map((row) => [row.number, (JSON.parse(row.amounts) as Array<number | string | null>).map((value) => (value === null ? null : Number(value)))]));
  // Cost every record first, then write the batch in one statement: one round trip to the live database.
  const updates: Array<Record<string, string>> = [];
  const failed: Array<{ recordNumber: string; reference: string; reason: string }> = [];
  for (const record of batch) {
    try {
      const saved = JSON.parse(record.data);
      const invoice = savedInvoice(record, saved);
      const fromArchive = archiveAmounts.get(record.reference);
      if (fromArchive && fromArchive.length === invoice.lines.length) {
        invoice.lines = invoice.lines.map((line, index) => (line.amount === null && fromArchive[index] !== null && Number.isFinite(fromArchive[index]) ? { ...line, amount: fromArchive[index] } : line));
      }
      const costing = invoiceCosting(invoice, await ratesFor(record.documentDate));
      updates.push({
        id: record.id,
        pieces: String(costing.totals.pieces),
        revenue: money(costing.totals.revenue),
        materialCost: money(costing.totals.materialCost),
        profit: money(costing.totals.profit),
        notCostedRevenue: money(costing.notCostedRevenue),
        data: JSON.stringify({ ...saved, ...costing.data, recordNumber: record.recordNumber, order: { ...costing.data.order, customerName: record.customerName || "—" } }),
      });
    } catch (cause) {
      failed.push({ recordNumber: record.recordNumber, reference: record.reference, reason: cause instanceof Error ? cause.message.slice(0, 200) : "could not be read" });
    }
  }
  if (updates.length) {
    await db.transaction(async (tx) => {
      await rows<{ id: string }>(tx, db.raw.sql`
        update erp_costing_records r set pieces = u.pieces::numeric, revenue = u.revenue::numeric, "materialCost" = u."materialCost"::numeric,
          profit = u.profit::numeric, "notCostedRevenue" = u."notCostedRevenue"::numeric, data = u.data
        from json_to_recordset(${JSON.stringify(updates)}::json) as u(id uuid, pieces text, revenue text, "materialCost" text, profit text, "notCostedRevenue" text, data text)
        where r.id = u.id returning r.id::text as id
      `.returnsRow({ id: "pg/text@1" }).build());
      await recordAuditEvent({ actorId, action: "INVOICE_COSTINGS_RECALCULATED", entityType: "CostingRecord", entityId: null, metadata: { offset, count: updates.length, failed: failed.length, from, to } }, tx);
    });
  }
  const next = offset + batch.length;
  return { recalculated: updates.length, failed, next, total: Number(total), done: next >= Number(total) || batch.length === 0 };
}

/*
 * An edited invoice's costing (D-117): the costing saved for its number is
 * worked out again from the invoice's new lines (its own month's rates),
 * keeping its costing no.; an invoice with none gets one.
 */
export async function refreshInvoiceCosting(input: InvoiceInput, actorId: string) {
  const invoice = invoiceCostingSchema.parse({ invoices: [input] }).invoices[0];
  const costing = invoiceCosting(invoice, await costingRatesFor(monthOf(invoice.date)));
  const [record] = await rows<{ id: string; recordNumber: string; data: string }>(db.runtime(), db.raw.sql`
    select id::text as id, "recordNumber", data::text as data from erp_costing_records where source = 'INVOICE' and reference = ${invoice.number}
    order by "createdAt" limit 1
  `.returnsRow({ id: "pg/text@1", recordNumber: "pg/text@1", data: "pg/text@1" }).build());
  if (!record) return importInvoiceCostings({ invoices: [invoice] }, actorId);
  let saved: Record<string, unknown> = {};
  try { saved = JSON.parse(record.data); } catch { saved = {}; }
  await db.transaction(async (tx) => {
    await rows(tx, db.raw.sql`
      update erp_costing_records set "documentDate" = ${invoice.date}, "customerName" = nullif(${invoice.customerName}, ''),
        pieces = ${String(costing.totals.pieces)}::numeric, revenue = ${money(costing.totals.revenue)}::numeric, "materialCost" = ${money(costing.totals.materialCost)}::numeric,
        profit = ${money(costing.totals.profit)}::numeric, "notCostedRevenue" = ${money(costing.notCostedRevenue)}::numeric,
        data = ${JSON.stringify({ ...saved, ...costing.data, recordNumber: record.recordNumber })}
      where id = ${record.id}::uuid returning id::text as id
    `.returnsRow({ id: "pg/text@1" }).build());
    await recordAuditEvent({ actorId, action: "COSTING_UPDATED", entityType: "CostingRecord", entityId: record.id, metadata: { recordNumber: record.recordNumber, reference: invoice.number, invoiceEdited: true } }, tx);
  });
  return { saved: [{ recordNumber: record.recordNumber, reference: invoice.number }] };
}

/*
 * An archived invoice's material (D-118): its lines costed as an invoice
 * costing (its month's rates, dozens and grosses in pieces) for the order
 * sheet's stock-out receipt. Calculates only; nothing is saved.
 */
export async function archivedInvoiceCosting(invoice: { number: string; documentDate: string; customerName: string; lines: Array<Record<string, unknown>> }) {
  const input = invoiceCostingSchema.parse({ invoices: [{
    number: invoice.number, date: String(invoice.documentDate).slice(0, 10), customerName: invoice.customerName ?? "",
    lines: invoice.lines.map((line) => ({
      productName: String(line.description ?? "").slice(0, 200) || "(no item name)", size: String(line.size ?? "").slice(0, 40), finish: String(line.finish ?? "").slice(0, 80),
      tapeColor: String(line.tapeColor ?? "").slice(0, 60), unit: String(line.unit ?? "Pcs").slice(0, 20) || "Pcs", quantity: Number(line.quantity) || 0.001,
      amount: line.amount === "" || line.amount === null || line.amount === undefined ? null : Math.max(0, Number(line.amount) || 0),
    })),
  }] }).invoices[0];
  const costing = invoiceCosting(input, await costingRatesFor(monthOf(input.date)));
  return { sections: costing.data.sections, skipped: costing.data.skipped };
}
