/*
 * Injection moulding (D-079): items (products and raw material) with their
 * own stock, and orders whose sheet prints as the order sheet and as the
 * invoice. Nothing here touches the zipper tables: no zipper production,
 * stock, invoices or customer ledger. Customers are the company's shared list.
 */

import { z } from "zod";

import { MOULDING_STAGE_KEYS } from "../../config/moulding.js";
import { recordAuditEvent } from "../auth/audit.service";
import { db } from "../core/database/client";
import { AppError } from "../core/errors/app-error";
import { syncMouldingOrderLedger } from "../ledger/postings";

type Runner = Parameters<Parameters<typeof db.transaction>[0]>[0] | ReturnType<typeof db.runtime>;
async function rows<T>(runner: Runner, plan: unknown) {
  return (await (runner as unknown as { query: (plan: never) => Promise<unknown> }).query(plan as never)) as unknown as T[];
}
const T = "pg/text@1" as const;

const SALES_TAX = 18;
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2);
const text = (max: number) => z.string().trim().max(max).optional().or(z.literal("")).transform((value) => value || null);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date (YYYY-MM-DD).");
const uuid = z.string().uuid();
// A picture as a data URL: PNG, JPEG or WebP, kept small (the page shrinks it first).
const image = z.string().max(420_000, "The picture is too large; use a smaller one.")
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "The picture must be a PNG, JPEG or WebP image.");

/* ---------- Items ---------- */

export const mouldingItemSchema = z.object({
  code: z.string().trim().min(1, "Code is required.").max(40).regex(/^[A-Za-z0-9][A-Za-z0-9/._-]*$/, "Use letters, digits, dot, dash, slash or underscore."),
  name: z.string().trim().min(1, "Name is required.").max(160),
  kind: z.enum(["PRODUCT", "RAW_MATERIAL"]).default("PRODUCT"),
  category: z.string().trim().min(1, "Category is required.").max(80),
  color: text(80),
  size: text(60),
  unit: z.string().trim().min(1).max(20).default("Pcs"),
  unitPrice: z.coerce.number().finite().min(0).default(0),
  minimumStock: z.coerce.number().finite().min(0).default(0),
  // null removes the picture; undefined keeps it (on edit).
  image: image.nullable().optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
});

export const mouldingItemQuerySchema = z.object({
  kind: z.enum(["", "PRODUCT", "RAW_MATERIAL"]).default(""),
  search: z.string().trim().max(120).default(""),
  includeInactive: z.enum(["", "1", "true"]).default("").transform((value) => value !== ""),
});

const ITEM_COLUMNS = {
  id: T, code: T, name: T, kind: T, category: T, color: T, size: T, unit: T, unitPrice: T, onHand: T, minimumStock: T, status: T, hasImage: T, updatedAt: T,
};

export async function listMouldingItems(query: unknown) {
  const filters = mouldingItemQuerySchema.parse(query ?? {});
  const like = `%${filters.search.toLowerCase()}%`;
  const items = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select id::text as id, code, name, kind, category, coalesce(color, '') as color, coalesce(size, '') as size, unit,
      "unitPrice"::text as "unitPrice", "onHand"::text as "onHand", "minimumStock"::text as "minimumStock", status,
      (image is not null)::text as "hasImage", "updatedAt"::text as "updatedAt"
    from erp_moulding_items
    where (${filters.kind} = '' or kind = ${filters.kind})
      and (${filters.includeInactive}::boolean or status = 'ACTIVE')
      and (${filters.search} = '' or lower(code || ' ' || name || ' ' || category || ' ' || coalesce(color, '')) like ${like})
    order by kind, category, name
  `.returnsRow(ITEM_COLUMNS).build());
  return {
    items: items.map((item) => ({ ...item, hasImage: item.hasImage === "true", low: Number(item.minimumStock) > 0 && Number(item.onHand) <= Number(item.minimumStock) })),
  };
}

export async function getMouldingItem(id: string) {
  if (!uuid.safeParse(id).success) throw new AppError("Item not found.", { code: "MOULDING_ITEM_NOT_FOUND", status: 404 });
  const [item] = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select id::text as id, code, name, kind, category, coalesce(color, '') as color, coalesce(size, '') as size, unit,
      "unitPrice"::text as "unitPrice", "onHand"::text as "onHand", "minimumStock"::text as "minimumStock", status,
      coalesce(image, '') as image, "updatedAt"::text as "updatedAt"
    from erp_moulding_items where id = ${id}::uuid
  `.returnsRow({
    id: T, code: T, name: T, kind: T, category: T, color: T, size: T, unit: T, unitPrice: T, onHand: T, minimumStock: T, status: T, image: T, updatedAt: T,
  }).build());
  if (!item) throw new AppError("Item not found.", { code: "MOULDING_ITEM_NOT_FOUND", status: 404 });
  const movements = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select id::text as id, "movementType", quantity::text as quantity, "balanceAfter"::text as "balanceAfter",
      coalesce(reference, '') as reference, coalesce(note, '') as note, "createdAt"::text as "createdAt"
    from erp_moulding_stock_movements where "itemId" = ${id}::uuid order by "createdAt" desc limit 200
  `.returnsRow({ id: T, movementType: T, quantity: T, balanceAfter: T, reference: T, note: T, createdAt: T }).build());
  return { ...item, image: item.image || null, movements };
}

function duplicateCode(error: unknown) {
  return /erp_moulding_items_code_key|duplicate key/i.test(String((error as Error)?.message ?? "") + String((error as { cause?: Error })?.cause?.message ?? ""));
}

export async function createMouldingItem(input: unknown, actorId: string) {
  const data = mouldingItemSchema.parse(input);
  try {
    const [row] = await rows<{ id: string }>(db.runtime(), db.raw.sql`
      insert into erp_moulding_items (id, code, name, kind, category, color, size, unit, "unitPrice", "minimumStock", image, status)
      values (gen_random_uuid(), ${data.code}, ${data.name}, ${data.kind}, ${data.category}, nullif(${data.color ?? ""}, ''), nullif(${data.size ?? ""}, ''), ${data.unit},
        ${money(data.unitPrice)}::numeric, ${String(data.minimumStock)}::numeric, nullif(${data.image ?? ""}, ''), ${data.status})
      returning id::text as id
    `.returnsRow({ id: T }).build());
    await recordAuditEvent({ actorId, action: "MOULDING_ITEM_CREATED", entityType: "MouldingItem", entityId: row.id, metadata: { code: data.code } });
    return getMouldingItem(row.id);
  } catch (error) {
    if (duplicateCode(error)) throw new AppError(`Code ${data.code} is already used.`, { code: "MOULDING_ITEM_CODE_TAKEN", status: 409 });
    throw error;
  }
}

export async function updateMouldingItem(id: string, input: unknown, actorId: string) {
  await getMouldingItem(id);
  const data = mouldingItemSchema.parse(input);
  const keepImage = data.image === undefined;
  try {
    await rows(db.runtime(), db.raw.sql`
      update erp_moulding_items set code = ${data.code}, name = ${data.name}, kind = ${data.kind}, category = ${data.category},
        color = nullif(${data.color ?? ""}, ''), size = nullif(${data.size ?? ""}, ''), unit = ${data.unit}, "unitPrice" = ${money(data.unitPrice)}::numeric,
        "minimumStock" = ${String(data.minimumStock)}::numeric, status = ${data.status},
        image = case when ${keepImage}::boolean then image else nullif(${data.image ?? ""}, '') end, "updatedAt" = now()
      where id = ${id}::uuid returning id::text as id
    `.returnsRow({ id: T }).build());
  } catch (error) {
    if (duplicateCode(error)) throw new AppError(`Code ${data.code} is already used.`, { code: "MOULDING_ITEM_CODE_TAKEN", status: 409 });
    throw error;
  }
  await recordAuditEvent({ actorId, action: "MOULDING_ITEM_UPDATED", entityType: "MouldingItem", entityId: id, metadata: { code: data.code } });
  return getMouldingItem(id);
}

/* ---------- Stock ---------- */

export const mouldingStockSchema = z.object({
  itemId: uuid,
  // RECEIPT adds, ISSUE takes out, ADJUSTMENT sets the counted balance.
  movementType: z.enum(["RECEIPT", "ISSUE", "ADJUSTMENT"]),
  quantity: z.coerce.number().finite().min(0).max(1e10),
  reference: text(80),
  note: text(500),
});

export async function recordMouldingStock(input: unknown, actorId: string) {
  const data = mouldingStockSchema.parse(input);
  if (data.movementType !== "ADJUSTMENT" && !(data.quantity > 0)) {
    throw new AppError("Quantity must be more than zero.", { code: "VALIDATION_FAILED", status: 400 });
  }
  const result = await db.transaction(async (tx) => {
    const [item] = await rows<{ onHand: string; code: string }>(tx, db.raw.sql`
      select "onHand"::text as "onHand", code from erp_moulding_items where id = ${data.itemId}::uuid for update
    `.returnsRow({ onHand: T, code: T }).build());
    if (!item) throw new AppError("Item not found.", { code: "MOULDING_ITEM_NOT_FOUND", status: 404 });
    const before = Number(item.onHand);
    const change = data.movementType === "RECEIPT" ? data.quantity : data.movementType === "ISSUE" ? -data.quantity : data.quantity - before;
    const after = Math.round((before + change) * 1000) / 1000;
    if (after < 0) throw new AppError(`Only ${before} in stock; cannot issue ${data.quantity}.`, { code: "MOULDING_STOCK_INSUFFICIENT", status: 409 });
    if (change === 0) throw new AppError("The counted quantity is the same as the stock; nothing to adjust.", { code: "MOULDING_STOCK_UNCHANGED", status: 409 });
    await rows(tx, db.raw.sql`
      update erp_moulding_items set "onHand" = ${String(after)}::numeric, "updatedAt" = now() where id = ${data.itemId}::uuid returning id::text as id
    `.returnsRow({ id: T }).build());
    const [movement] = await rows<{ id: string }>(tx, db.raw.sql`
      insert into erp_moulding_stock_movements (id, "itemId", "movementType", quantity, "balanceAfter", reference, note, "createdBy")
      values (gen_random_uuid(), ${data.itemId}::uuid, ${data.movementType}, ${String(change)}::numeric, ${String(after)}::numeric, nullif(${data.reference ?? ""}, ''), nullif(${data.note ?? ""}, ''), ${actorId}::uuid)
      returning id::text as id
    `.returnsRow({ id: T }).build());
    await recordAuditEvent({ actorId, action: "MOULDING_STOCK_" + data.movementType, entityType: "MouldingItem", entityId: data.itemId, metadata: { code: item.code, change, after } }, tx as never);
    return { movementId: movement.id, onHand: String(after), change };
  });
  return result;
}

/* ---------- Orders ---------- */

const lineSchema = z.object({
  itemId: uuid.optional().or(z.literal("")).transform((value) => value || null),
  productName: z.string().trim().min(1, "Product is required.").max(160),
  color: text(80),
  size: text(60),
  unit: z.string().trim().min(1).max(20),
  quantity: z.coerce.number().finite().gt(0, "Quantity must be more than zero."),
  unitPrice: z.coerce.number().finite().min(0).default(0),
});

export const mouldingOrderSchema = z.object({
  customerId: uuid,
  customerPo: text(80),
  orderDate: day,
  deliveryDate: day.optional().or(z.literal("")).transform((value) => value || null),
  invoiceType: z.enum(["SALES_TAX", "NON_TAX"]).default("SALES_TAX"),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).default(30),
  notes: text(4000),
  lines: z.array(lineSchema).min(1, "Add at least one line.").max(200),
}).refine((value) => !value.deliveryDate || value.deliveryDate >= value.orderDate, { message: "Delivery date cannot be earlier than the order date.", path: ["deliveryDate"] });

export const mouldingOrderQuerySchema = z.object({
  search: z.string().trim().max(120).default(""),
  status: z.enum(["", "DRAFT", "CONFIRMED", "CANCELLED"]).default(""),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export const mouldingOrderActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm") }),
  z.object({ action: z.literal("cancel"), reason: z.string().trim().min(3, "Give a reason.").max(300) }),
  // The stage list is a placeholder (config/moulding.js); "" clears it.
  z.object({ action: z.literal("stage"), stage: z.string().trim().max(40) }),
  // D-120: "Order delivered": confirmed (if still a draft) and at the Delivered stage in one step.
  z.object({ action: z.literal("deliver") }),
]);

function totals(lines: z.infer<typeof lineSchema>[], invoiceType: string) {
  const priced = lines.map((line) => ({ ...line, lineTotal: Math.round(line.quantity * line.unitPrice * 100) / 100 }));
  const subtotal = priced.reduce((sum, line) => sum + line.lineTotal, 0);
  const tax = invoiceType === "SALES_TAX" ? Math.round(subtotal * SALES_TAX) / 100 : 0;
  return { lines: priced, subtotal, tax, total: subtotal + tax };
}

async function nextOrderNumber(tx: Runner, orderDate: string) {
  const year = Number(orderDate.slice(0, 4));
  const [row] = await rows<{ value: string }>(tx, db.raw.sql`
    insert into erp_document_sequences (key, "nextValue", "updatedAt") values (${`INJ-${year}`}, 2, now())
    on conflict (key) do update set "nextValue" = erp_document_sequences."nextValue" + 1, "updatedAt" = now()
    returning ("nextValue" - 1)::text as value
  `.returnsRow({ value: T }).build());
  return `INJ-${String(year).slice(-2)}-${String(Number(row.value)).padStart(4, "0")}`;
}

async function writeLines(tx: Runner, orderId: string, lines: ReturnType<typeof totals>["lines"]) {
  await rows(tx, db.raw.sql`delete from erp_moulding_order_lines where "orderId" = ${orderId}::uuid returning id::text as id`.returnsRow({ id: T }).build());
  const payload = JSON.stringify(lines.map((line, index) => ({
    lineNo: index + 1, itemId: line.itemId, productName: line.productName, color: line.color, size: line.size, unit: line.unit,
    quantity: String(line.quantity), unitPrice: String(line.unitPrice), lineTotal: money(line.lineTotal),
  })));
  await rows(tx, db.raw.sql`
    insert into erp_moulding_order_lines (id, "orderId", "lineNo", "itemId", "productName", color, size, unit, quantity, "unitPrice", "lineTotal")
    select gen_random_uuid(), ${orderId}::uuid, l."lineNo", l."itemId", l."productName", l.color, l.size, l.unit, l.quantity::numeric, l."unitPrice"::numeric, l."lineTotal"::numeric
    from json_to_recordset(${payload}::json) as l("lineNo" int, "itemId" uuid, "productName" text, color text, size text, unit text, quantity text, "unitPrice" text, "lineTotal" text)
    returning id::text as id
  `.returnsRow({ id: T }).build());
}

async function ensureCustomer(tx: Runner, customerId: string) {
  const [customer] = await rows<{ id: string }>(tx, db.raw.sql`select id::text as id from erp_customers where id = ${customerId}::uuid`.returnsRow({ id: T }).build());
  if (!customer) throw new AppError("Choose a customer.", { code: "CUSTOMER_NOT_FOUND", status: 400 });
}

export async function createMouldingOrder(input: unknown, actorId: string) {
  const data = mouldingOrderSchema.parse(input);
  const sum = totals(data.lines, data.invoiceType);
  const id = await db.transaction(async (tx) => {
    await ensureCustomer(tx, data.customerId);
    const orderNumber = await nextOrderNumber(tx, data.orderDate);
    const [order] = await rows<{ id: string }>(tx, db.raw.sql`
      insert into erp_moulding_orders (id, "orderNumber", "customerId", "customerPo", "orderDate", "deliveryDate", "invoiceType", "paymentTermsDays", notes,
        subtotal, "taxTotal", "totalAmount", stage, "createdBy")
      values (gen_random_uuid(), ${orderNumber}, ${data.customerId}::uuid, nullif(${data.customerPo ?? ""}, ''), ${data.orderDate}, nullif(${data.deliveryDate ?? ""}, ''), ${data.invoiceType}, ${data.paymentTermsDays}::int, nullif(${data.notes ?? ""}, ''),
        ${money(sum.subtotal)}::numeric, ${money(sum.tax)}::numeric, ${money(sum.total)}::numeric, nullif(${MOULDING_STAGE_KEYS[0] ?? ""}, ''), ${actorId}::uuid)
      returning id::text as id
    `.returnsRow({ id: T }).build());
    await writeLines(tx, order.id, sum.lines);
    await recordAuditEvent({ actorId, action: "MOULDING_ORDER_CREATED", entityType: "MouldingOrder", entityId: order.id, metadata: { orderNumber, total: money(sum.total) } }, tx as never);
    return order.id;
  });
  return getMouldingOrder(id);
}

export async function updateMouldingOrder(id: string, input: unknown, actorId: string) {
  const current = await getMouldingOrder(id);
  // D-117: a confirmed order (and so its invoice) can be edited too; a cancelled one cannot.
  if (current.status === "CANCELLED") throw new AppError("A cancelled order cannot be edited.", { code: "MOULDING_ORDER_NOT_EDITABLE", status: 409 });
  const data = mouldingOrderSchema.parse(input);
  const sum = totals(data.lines, data.invoiceType);
  await db.transaction(async (tx) => {
    await ensureCustomer(tx, data.customerId);
    await rows(tx, db.raw.sql`
      update erp_moulding_orders set "customerId" = ${data.customerId}::uuid, "customerPo" = nullif(${data.customerPo ?? ""}, ''), "orderDate" = ${data.orderDate},
        "deliveryDate" = nullif(${data.deliveryDate ?? ""}, ''), "invoiceType" = ${data.invoiceType}, "paymentTermsDays" = ${data.paymentTermsDays}::int, notes = nullif(${data.notes ?? ""}, ''),
        subtotal = ${money(sum.subtotal)}::numeric, "taxTotal" = ${money(sum.tax)}::numeric, "totalAmount" = ${money(sum.total)}::numeric, "updatedAt" = now()
      where id = ${id}::uuid and status <> 'CANCELLED' returning id::text as id
    `.returnsRow({ id: T }).build());
    await writeLines(tx, id, sum.lines);
    await recordAuditEvent({ actorId, action: "MOULDING_ORDER_UPDATED", entityType: "MouldingOrder", entityId: id, metadata: { orderNumber: current.orderNumber, total: money(sum.total) } }, tx as never);
  });
  return getMouldingOrder(id);
}

export async function changeMouldingOrder(id: string, input: unknown, actorId: string) {
  const action = mouldingOrderActionSchema.parse(input);
  const order = await getMouldingOrder(id);
  if (action.action === "confirm") {
    if (order.status !== "DRAFT") throw new AppError("Only a draft order can be confirmed.", { code: "MOULDING_ORDER_NOT_DRAFT", status: 409 });
  } else if (action.action === "cancel") {
    if (order.status === "CANCELLED") throw new AppError("This order is already cancelled.", { code: "MOULDING_ORDER_CANCELLED", status: 409 });
  } else if (action.action === "deliver") {
    if (order.status === "CANCELLED") throw new AppError("A cancelled order cannot be delivered.", { code: "MOULDING_ORDER_CANCELLED", status: 409 });
  } else {
    if (order.status !== "CONFIRMED") throw new AppError("Confirm the order before moving it through the process.", { code: "MOULDING_ORDER_NOT_CONFIRMED", status: 409 });
    if (action.stage && !MOULDING_STAGE_KEYS.includes(action.stage)) throw new AppError("Unknown stage.", { code: "VALIDATION_FAILED", status: 400 });
  }
  const status = action.action === "confirm" || action.action === "deliver" ? "CONFIRMED" : action.action === "cancel" ? "CANCELLED" : order.status;
  const stage = action.action === "stage" ? (action.stage || null) : action.action === "deliver" ? "delivered" : order.stage;
  const note = action.action === "cancel" ? `${order.notes ? `${order.notes}\n` : ""}Cancelled: ${action.reason}` : order.notes;
  if (status === "CANCELLED" && order.inLedger && order.paymentsReceived > 0) {
    throw new AppError("Payments are recorded against this moulding invoice: void them first, then cancel.", { code: "MOULDING_ORDER_HAS_PAYMENTS", status: 409 });
  }
  await db.transaction(async (tx) => {
    await rows(tx, db.raw.sql`
      update erp_moulding_orders set status = ${status}, stage = nullif(${stage ?? ""}, ''), notes = nullif(${note ?? ""}, ''), "updatedAt" = now() where id = ${id}::uuid returning id::text as id
    `.returnsRow({ id: T }).build());
    // D-120: a cancelled order leaves the customer ledger.
    if (status === "CANCELLED" && order.inLedger) await syncMouldingOrderLedger(tx as never, id, actorId, true);
  });
  await recordAuditEvent({ actorId, action: `MOULDING_ORDER_${action.action.toUpperCase()}`, entityType: "MouldingOrder", entityId: id, metadata: { orderNumber: order.orderNumber, status, stage } });
  return getMouldingOrder(id);
}

const ORDER_COLUMNS = {
  id: T, orderNumber: T, customerId: T, customerName: T, customerPo: T, orderDate: T, deliveryDate: T, status: T, stage: T, invoiceType: T,
  paymentTermsDays: T, notes: T, subtotal: T, taxTotal: T, totalAmount: T, createdAt: T,
};

export async function listMouldingOrders(query: unknown) {
  const filters = mouldingOrderQuerySchema.parse(query ?? {});
  const like = `%${filters.search.toLowerCase()}%`;
  const pageSize = 50;
  const list = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select o.id::text as id, o."orderNumber", o."customerId"::text as "customerId", c.name as "customerName", coalesce(o."customerPo", '') as "customerPo",
      o."orderDate", coalesce(o."deliveryDate", '') as "deliveryDate", o.status, coalesce(o.stage, '') as stage, o."invoiceType",
      o."paymentTermsDays"::text as "paymentTermsDays", coalesce(o.notes, '') as notes, o.subtotal::text as subtotal, o."taxTotal"::text as "taxTotal",
      o."totalAmount"::text as "totalAmount", o."createdAt"::text as "createdAt",
      (select coalesce(sum(l.quantity), 0)::text from erp_moulding_order_lines l where l."orderId" = o.id) as quantity
    from erp_moulding_orders o join erp_customers c on c.id = o."customerId"
    where (${filters.status} = '' or o.status = ${filters.status})
      and (${filters.search} = '' or lower(o."orderNumber" || ' ' || c.name || ' ' || coalesce(o."customerPo", '')) like ${like})
    order by o."orderDate" desc, o."orderNumber" desc
    limit ${pageSize + 1} offset ${(filters.page - 1) * pageSize}
  `.returnsRow({ ...ORDER_COLUMNS, quantity: T }).build());
  return { orders: list.slice(0, pageSize), hasMore: list.length > pageSize, page: filters.page };
}

export type MouldingOrderView = Record<string, unknown> & {
  id: string; orderNumber: string; status: string; stage: string | null; notes: string; paymentTermsDays: number;
  // D-120: the customer ledger.
  ledgerAmount: string; inLedger: boolean; ledgerUpToDate: boolean; paymentsReceived: number;
  lines: Array<Record<string, unknown> & { lineNo: number; itemId: string | null; image: string | null }>;
};

export async function getMouldingOrder(id: string): Promise<MouldingOrderView> {
  if (!uuid.safeParse(id).success) throw new AppError("Order not found.", { code: "MOULDING_ORDER_NOT_FOUND", status: 404 });
  const [order] = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select o.id::text as id, o."orderNumber", o."customerId"::text as "customerId", c.name as "customerName", coalesce(o."customerPo", '') as "customerPo",
      o."orderDate", coalesce(o."deliveryDate", '') as "deliveryDate", o.status, coalesce(o.stage, '') as stage, o."invoiceType",
      o."paymentTermsDays"::text as "paymentTermsDays", coalesce(o.notes, '') as notes, o.subtotal::text as subtotal, o."taxTotal"::text as "taxTotal",
      o."totalAmount"::text as "totalAmount", o."createdAt"::text as "createdAt",
      coalesce(c.address, '') as "customerAddress", coalesce(c.phone, '') as "customerPhone", coalesce(c."contactPerson", '') as "customerContactPerson",
      coalesce(c.ntn, '') as "customerNtn", coalesce(c.strn, '') as "customerStrn"
    from erp_moulding_orders o join erp_customers c on c.id = o."customerId" where o.id = ${id}::uuid
  `.returnsRow({ ...ORDER_COLUMNS, customerAddress: T, customerPhone: T, customerContactPerson: T, customerNtn: T, customerStrn: T }).build());
  if (!order) throw new AppError("Order not found.", { code: "MOULDING_ORDER_NOT_FOUND", status: 404 });
  const lines = await rows<Record<string, string>>(db.runtime(), db.raw.sql`
    select l.id::text as id, l."lineNo"::text as "lineNo", coalesce(l."itemId"::text, '') as "itemId", l."productName", coalesce(l.color, '') as color,
      coalesce(l.size, '') as size, l.unit, l.quantity::text as quantity, l."unitPrice"::text as "unitPrice", l."lineTotal"::text as "lineTotal",
      coalesce(i.image, '') as image, coalesce(i.code, '') as "itemCode"
    from erp_moulding_order_lines l left join erp_moulding_items i on i.id = l."itemId"
    where l."orderId" = ${id}::uuid order by l."lineNo"
  `.returnsRow({ id: T, lineNo: T, itemId: T, productName: T, color: T, size: T, unit: T, quantity: T, unitPrice: T, lineTotal: T, image: T, itemCode: T }).build());
  // D-120: what the customer ledger carries for the order, and the payments made against it.
  const [ledger] = await rows<{ amount: string; received: string }>(db.runtime(), db.raw.sql`
    select coalesce((select sum(jl.debit - jl.credit) from erp_journal_entries je join erp_journal_lines jl on jl."entryId" = je.id
        join erp_ledger_accounts la on la.id = jl."accountId"
        where je."sourceType" = 'MouldingOrder' and je."sourceId" = ${id}::uuid and la."systemKey" = 'AR'), 0)::text as amount,
      coalesce((select sum(amount) from erp_customer_receipts r where r.status = 'POSTED' and r."invoiceId" is null
        and r."customerId"::text = ${order.customerId} and r."ledgerReference" = ${order.orderNumber}), 0)::text as received
  `.returnsRow({ amount: T, received: T }).build());
  const ledgerAmount = Number(ledger.amount);
  return {
    ...(order as Record<string, string>),
    ledgerAmount: ledger.amount,
    inLedger: ledgerAmount !== 0,
    ledgerUpToDate: ledgerAmount !== 0 && Math.round(ledgerAmount * 100) === Math.round(Number(order.totalAmount) * 100),
    paymentsReceived: Number(ledger.received),
    id: order.id, orderNumber: order.orderNumber, status: order.status, notes: order.notes,
    paymentTermsDays: Number(order.paymentTermsDays),
    stage: order.stage || null,
    lines: lines.map((line) => ({ ...line, lineNo: Number(line.lineNo), itemId: line.itemId || null, image: line.image || null })),
  };
}

/*
 * Moulding invoice and the customer ledger (D-120): once the order is
 * delivered, "Update customer ledger" puts its invoice into the customer
 * ledger and the accounts (and brings them up to date after an edit);
 * "remove" takes it out again, unless payments are recorded against it.
 */
export async function updateMouldingLedger(id: string, actorId: string, remove = false) {
  const order = await getMouldingOrder(id);
  if (!remove) {
    if (order.status !== "CONFIRMED") throw new AppError("Confirm the order first.", { code: "MOULDING_ORDER_NOT_CONFIRMED", status: 409 });
    if (order.stage !== "delivered") throw new AppError("The order goes into the customer ledger once it is delivered: set its stage to Delivered first.", { code: "MOULDING_ORDER_NOT_DELIVERED", status: 409 });
    if (!(Number(order.totalAmount) > 0)) throw new AppError("This order has no amount: add rates before it goes into the customer ledger.", { code: "MOULDING_ORDER_NO_AMOUNT", status: 409 });
  } else {
    if (!order.inLedger) throw new AppError("This moulding invoice is not in the customer ledger.", { code: "MOULDING_ORDER_NOT_IN_LEDGER", status: 409 });
    if (order.paymentsReceived > 0) throw new AppError("Payments are recorded against this moulding invoice: void them first.", { code: "MOULDING_ORDER_HAS_PAYMENTS", status: 409 });
  }
  await db.transaction(async (tx) => {
    await rows(tx, db.raw.sql`select id::text as id from erp_moulding_orders where id = ${id}::uuid for update`.returnsRow({ id: T }).build());
    const result = await syncMouldingOrderLedger(tx as never, id, actorId, remove);
    if (result.changed) {
      await recordAuditEvent({ actorId, action: remove ? "MOULDING_LEDGER_REMOVED" : "MOULDING_LEDGER_UPDATED", entityType: "MouldingOrder", entityId: id, metadata: { orderNumber: order.orderNumber } }, tx as never);
    }
  });
  return getMouldingOrder(id);
}
