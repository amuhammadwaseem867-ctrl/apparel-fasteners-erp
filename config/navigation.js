/*
 * The ERP menu (D-038), shared by the sidebar, the top bar's page title
 * and its search.
 */

import {
  BarChart3,
  Boxes,
  Cog,
  ClipboardCheck,
  ClipboardList,
  Factory,
  LayoutDashboard,
  Package,
  Receipt,
  Settings,
  ShoppingCart,
  Truck,
  Users,
} from "lucide-react";

/*
 * Simple navigation (D-038): the factory's own flow, in order, from the
 * order sheet to the payment, then stock, purchasing and people. Pages left
 * out of this menu still work by link (and from the Order Profile); they
 * are only hidden to keep the menu short.
 */
export const NAV_GROUPS = [
  {
    title: "Home",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
      // The main entry (D-048): an approved invoice makes the order.
      {
        label: "1. Invoices",
        href: "/finance/invoices",
        icon: Receipt,
        children: [
          { label: "All invoices", href: "/finance/invoices" },
          { label: "New invoice", href: "/finance/invoices/new" },
          { label: "Payments received", href: "/finance/payments" },
          { label: "Customer balances", href: "/finance/receivables" },
          { label: "Customer ledgers", href: "/sales/customers" },
          { label: "Sales tax summary", href: "/finance/sales-tax" },
        ],
      },
    ],
  },
  {
    title: "Order to delivery",
    items: [
      {
        label: "2. Orders",
        href: "/sales/orders",
        icon: ShoppingCart,
        children: [
          { label: "All orders", href: "/sales/orders" },
          { label: "Customers", href: "/sales/customers" },
          { label: "Monthly summary", href: "/sales/monthly-summary" },
          { label: "Quick costing", href: "/sales/quick-costing" },
          { label: "Costing history", href: "/sales/costing-history" },
          { label: "Costing rates", href: "/sales/costing-rates" },
        ],
      },
      {
        label: "3. Production",
        href: "/production",
        icon: Factory,
        children: [
          { label: "Production orders", href: "/production/orders" },
          { label: "Stage board", href: "/production/stage-board" },
          { label: "Issue raw material", href: "/production/material-issue" },
        ],
      },
      { label: "4. Quality check", href: "/quality/inspections", icon: ClipboardCheck },
      { label: "5. Packing", href: "/packing/orders", icon: Package },
      {
        label: "6. Dispatch",
        href: "/dispatch",
        icon: Truck,
        children: [
          { label: "Shipments", href: "/dispatch/shipments" },
          { label: "Gate passes", href: "/dispatch/gate-passes" },
        ],
      },
    ],
  },
  // Injection moulding (D-079): a separate business, not mixed with the zipper flow.
  {
    title: "Injection moulding",
    items: [
      {
        label: "Injection moulding",
        href: "/moulding",
        icon: Cog,
        children: [
          { label: "Moulding orders", href: "/moulding/orders" },
          { label: "New moulding order", href: "/moulding/orders/new" },
          { label: "Moulding products", href: "/moulding/products" },
          { label: "Moulding inventory", href: "/moulding/inventory" },
          { label: "Moulding invoices", href: "/moulding/invoices" },
          { label: "Moulding costing", href: "/moulding/costing" },
          { label: "Moulding cost rates", href: "/moulding/cost-rates" },
        ],
      },
    ],
  },
  {
    title: "Stock & buying",
    items: [
      {
        label: "Inventory",
        href: "/inventory",
        icon: Boxes,
        children: [
          { label: "Stock report", href: "/inventory/stock-report" },
          { label: "Raw material stock", href: "/inventory/raw-material" },
          { label: "Items", href: "/inventory/item-master" },
          { label: "Stock by location", href: "/inventory/stock" },
          { label: "Movement history", href: "/inventory/movements" },
        ],
      },
      {
        label: "Purchasing",
        href: "/procurement",
        icon: ClipboardList,
        children: [
          { label: "Suppliers", href: "/procurement/suppliers" },
          { label: "Purchase orders", href: "/procurement/purchase-orders" },
          { label: "Goods received", href: "/procurement/goods-receipts" },
          { label: "Supplier bills", href: "/finance/payables" },
        ],
      },
    ],
  },
  {
    title: "People & reports",
    items: [
      {
        label: "HR & Payroll",
        href: "/people-payroll",
        icon: Users,
        children: [
          { label: "Employees", href: "/people-payroll/employees" },
          { label: "Attendance", href: "/people-payroll/attendance" },
          { label: "Leave", href: "/people-payroll/leave" },
          { label: "Payroll", href: "/people-payroll/payroll" },
        ],
      },
      { label: "Reports", href: "/reports", icon: BarChart3 },
      {
        label: "Settings",
        href: "/administration",
        icon: Settings,
        children: [
          { label: "Users", href: "/administration/users" },
          { label: "Company & documents", href: "/administration/settings" },
        ],
      },
    ],
  },
];


/* Every menu page as { label, href, group, parent }, numbering removed. */
export const NAV_PAGES = NAV_GROUPS.flatMap((group) => group.items.flatMap((item) => {
  const label = item.label.replace(/^\d+\.\s*/, "");
  const own = { label, href: item.href, group: group.title, parent: null, icon: item.icon };
  const children = (item.children ?? []).map((child) => ({ label: child.label, href: child.href, group: group.title, parent: label, icon: item.icon }));
  return [own, ...children];
}));

/* The menu entry a path belongs to (longest matching prefix). */
export function navEntryFor(pathname) {
  let best = null;
  for (const page of NAV_PAGES) {
    const match = pathname === page.href || (page.href !== "/dashboard" && pathname.startsWith(`${page.href}/`));
    if (match && (!best || page.href.length > best.href.length)) best = page;
  }
  return best;
}
