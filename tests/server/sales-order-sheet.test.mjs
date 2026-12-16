import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { COMPANY } from "../../config/company.js";
import {
  formatAmount,
  formatQuantity,
  toSalesOrderSheet,
} from "../../lib/print/salesOrderSheet.js";

const order = {
  orderNumber: "SO-1",
  status: "APPROVED",
  orderDate: "2026-10-01",
  deliveryDate: null,
  notes: "",
  customer: { name: "Customer A", code: "C-A", phone: null, email: "a@x.test" },
  lines: [
    { id: "l1", productName: "Item", isCustom: false, skuReference: null, quantity: 1500.5, unit: "Pcs", unitPrice: 0.125, discountPercent: 5, taxPercent: 0, lineTotal: 178.18 },
  ],
  subtotal: 187.56,
  discountTotal: 9.38,
  taxTotal: 0,
  totalAmount: 178.18,
};

test("document title reflects the order status so a draft never reads as a confirmation", () => {
  assert.equal(toSalesOrderSheet(order).title, "Order Confirmation");
  assert.equal(toSalesOrderSheet(order).isFinal, true);
  assert.equal(toSalesOrderSheet({ ...order, status: "DRAFT" }).title, "Sales Order (Draft)");
  assert.equal(toSalesOrderSheet({ ...order, status: "DRAFT" }).isFinal, false);
  assert.equal(toSalesOrderSheet({ ...order, status: "CANCELLED" }).title, "Sales Order (Cancelled)");
});

test("printed totals are the server values, not recomputed in the browser", () => {
  const sheet = toSalesOrderSheet(order);

  assert.deepEqual(sheet.totals, {
    subtotal: "187.56",
    discount: "9.38",
    tax: "0.00",
    total: "178.18",
  });
  assert.equal(sheet.lines[0].lineTotal, "178.18");
  assert.equal(sheet.lines[0].quantity, "1,500.5");
  assert.equal(sheet.lines[0].unitPrice, "0.125", "sub-cent unit prices keep their stored precision");
  assert.equal(sheet.lines[0].discount, "5%");
});

test("missing optional fields print as explicit placeholders, never invented values", () => {
  const sheet = toSalesOrderSheet(order);

  assert.equal(sheet.deliveryDate, "Not set");
  assert.equal(sheet.notes, null);
  assert.equal(sheet.customer.phone, null);
  assert.equal(sheet.customer.email, "a@x.test");
  assert.equal(sheet.lines[0].sku, "—");
  assert.equal(formatAmount("not a number"), "—");
  assert.equal(formatQuantity(undefined), "—");
});

test("company identity holds only what the AF7 company documents show; other details are not invented", () => {
  assert.equal(COMPANY.name, "AF7");
  assert.match(COMPANY.address, /^Plot# 33 B Punjab Small Sundar Industrial Estate II/);
  assert.equal(COMPANY.website, "www.afgroup.com.hk/AF7", "the website the owner gave (D-043)");

  for (const field of ["phone", "email", "taxRegistration", "bankName", "accountName", "accountNumber", "iban", "bankCode", "branchCode", "bankBranch", "productionTime", "paymentTerms", "shipmentTerms", "shipmentMode", "portOfLoading", "hsCode"]) {
    assert.equal(COMPANY[field], "", `${field} must stay empty until the owner supplies it`);
  }
});

test("print routes require a session and load data through the permission-checked API", () => {
  const root = join(import.meta.dirname, "../..");
  const layout = readFileSync(join(root, "app/print/layout.jsx"), "utf8");
  const client = readFileSync(join(root, "app/print/sales-orders/[id]/SalesOrderSheetClient.jsx"), "utf8");

  assert.match(layout, /getCurrentUser\(sessionToken\)/);
  assert.match(layout, /redirect\("\/login"\)/);
  assert.match(client, /useApiData\(`\/api\/sales\/orders\//);
});

test("a #4.5 zipper on the order sheet is always Y-Cut", async () => {
  const { isSize45 } = await import("../../lib/orders/teeth-rules.js");
  const { orderSheetSchema } = await import("../../server/sales/sales.validation.ts");
  assert.equal(isSize45("#4.5 Metal Zipper Close End"), true);
  assert.equal(isSize45("4.5 Brass"), true);
  assert.equal(isSize45("#5 Metal Zipper"), false);
  assert.equal(isSize45("#14.5 Zipper"), false);
  assert.equal(isSize45("#4.55 Zipper"), false);

  const sheet = (teethType) => ({
    customerId: "00000000-0000-4000-8000-000000000001", orderDate: "2026-10-20",
    lines: [{ product: "#4.5 Metal Zipper Close End", teethType, unit: "Pcs", quantity: 100 }],
  });
  const plain = orderSheetSchema.safeParse(sheet("Plain Teeth"));
  assert.equal(plain.success, false);
  assert.match(plain.error.issues[0].message, /#4\.5 zipper is always Y-Cut/);
  assert.equal(orderSheetSchema.safeParse(sheet("Y-Cut")).success, true);
});

test("D-076: no SWIFT code in the company profile, its settings form or the invoice", () => {
  const root = join(import.meta.dirname, "../..");
  assert.equal("swiftCode" in COMPANY, false);
  for (const file of ["app/(erp)/administration/settings/page.jsx", "app/print/invoices/[id]/InvoicePrintClient.jsx", "server/settings/settings.service.ts", "server/finance/invoice-excel.ts"]) {
    assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /swift/i, file);
  }
});
