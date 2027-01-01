# ERP Decisions

## D-001: Do not build schema-dependent modules on the GitHub baseline (open)

- **Context:** The owner's local copy has unpushed contract and migration work
  (MRP Phase 1, procurement, inventory). GitHub has only migration
  `20261008T1419`.
- **Decision:** Pause phases 2–8 until the local work is pushed or explicitly
  abandoned. Building a parallel contract would produce two migration graphs
  that cannot be merged mechanically, and a second inventory implementation.
- **Status:** Awaiting owner.

## D-002: Schema-mismatch errors are surfaced, not suppressed

PostgreSQL `42P01`/`42703` (missing table or column, i.e. an unapplied migration)
map to HTTP 503 `DATABASE_SCHEMA_OUTDATED` with an actionable message. The
table and column are logged server-side, not returned to the client.
(`server/core/errors/database-errors.ts`, commit `e1241ae`.)

## D-003: Login rate limiting

- Per-email limit: 5 failures per 15-minute window. Per-IP limit: 20 failures
  per window. The store is capped at 10,000 entries, evicting oldest first.
- A successful login clears only the account counter, not the IP counter.
- The window now runs from the first failure. Previously the 5-minute lockout
  ran from the last attempt.
- Per-instance memory remains a known limitation until a shared store exists
  (Phase 8, needs a table).

## D-004: Scrap/yield convention for BOM (implemented, Phase 4)

Component scrap is a percentage on the component line:
`gross = net × (1 + scrap%)`. It is applied exactly once, at explosion of that
line. A parent yield, if modelled, divides the parent requirement before
explosion, and is never combined with component scrap on the same quantity.

## D-005: Stage quantity rule (superseded by D-021)

Per stage run: `input = accepted + rejected + wastage` (all ≥ 0, decimal).
Stage remaining = total stage input − Σ(run inputs). This is derived, never
client-supplied, and never negative. The next stage's available input is the
accepted output of the previous stage. QC rejection routes to rework or hold;
it never advances to packing.

## D-006: Unavailable features are disabled with a stated reason

When a backend does not exist, pages show a notice and disable mutating actions,
with a tooltip giving the reason. They never keep records client-side or show a
success message. (Inventory: commit `e1241ae`. Other modules: Phase 1.)

## D-007: Removed `app/test-route`

A development page that rendered "Route is working", with no links to it. It
was flagged by the audit and is recoverable from git history.

## D-008: One availability map for areas without a backend

`config/moduleAvailability.js` lists the route prefixes with no API or tables.
`components/layout/ModuleAvailabilityBanner.jsx` (rendered by `AppShell`)
shows a warning on those routes, so ~100 pages are covered without per-page
edits. The banner is hidden in print. Remove an entry when its backend lands.
Inventory keeps its own per-page notice (commit `e1241ae`).

## D-009: Client stores refuse mutations

`lib/useQualityStore.js`, `useFulfillmentStore.js`, `useOrderStore.js` and
`usePeoplePayrollStore.js` keep their read shape (empty lists, derived
helpers), but every mutation is `unavailableAction(...)` from
`lib/backendUnavailable.js` and throws `BackendUnavailableError`. Entry-point
buttons are disabled with the reason as their tooltip. Page forms are kept for
reuse when APIs exist. `lib/useInventoryStore.js` was unused and deleted.

## D-010: Login remembered-email without setState in an effect

`app/login/page.jsx` reads the remembered email with `useSyncExternalStore`
(server snapshot `""`), and the user's own edits take precedence. Storage access
is wrapped in try/catch so blocked storage cannot turn a successful login into
an error. Verified in Chromium: no hydration warnings, restore after reload,
typing overrides, and unchecking works.

## D-011: Exact decimal money arithmetic

`server/core/utils/decimal.ts` converts each number through its shortest
decimal string to a scaled BigInt, so `quantity × unit price`, discounts and
tax are exact and round half up to the cent. This replaced floating-point
maths that produced wrong cents. For example, 3 × 1.005 gave 3.01 instead of
3.02, and 1 × 1.005 gave 1.00 instead of 1.01. The order editor preview uses
the same module, so the preview matches the saved totals.

Lines or orders beyond `Number.MAX_SAFE_INTEGER` cents are rejected by
validation (400) instead of overflowing. Existing orders keep their stored
totals; an order is recalculated only when it is next saved.

## D-012: Unit price precision (please confirm)

Previously the editor allowed only whole cents, while the API stored prices
rounded to 2 decimals but computed line totals from the unrounded price. The
stored order could therefore disagree with itself.

The decision now in place: unit prices are stored exactly as entered, up to
6 decimal places (validated server-side). The editor accepts sub-cent prices,
which are common for per-piece fastener components. **Owner to confirm**
whether sub-cent prices should be allowed. If not, the rule changes to a
2-decimal limit enforced in both the editor and the server, never silent
rounding.

The same rule applies to product unit prices (`server/products`). These were
also silently stored rounded to 2 decimals. Unit prices display with 2–6
decimals everywhere (`lib/formatters/formatters.js`): product detail,
editor product picker, order profile and printed sheet.

## D-013: Printable documents

Documents live under `/print/...`, outside the ERP shell, behind the same
session check, and load data through the normal permission-checked API. A4
print CSS repeats table headers, keeps rows whole and numbers pages. The
document title follows the record status, so a draft never prints as a
confirmation. `config/company.js` holds only the trading name. The legal
name, address and tax registration are deliberately empty until the owner
provides them.

## D-014: Test resolver for TypeScript imports

`tests/support/ts-resolve.mjs` (loaded by `npm test`) retries relative
imports with `.ts`, so tests can import server modules that use
extensionless imports, as Next.js does. Test-only; application resolution
is unchanged.

## D-015: Data exports

Exports are generated server-side (`GET /api/sales/orders/export`) with the
same permission and filter validation as the list, and every export writes
a `SALES_ORDERS_EXPORTED` audit event with its filters and row count. Above
10,000 rows the export is refused (422) with a request to narrow the
filters; it never silently truncates. CSV follows RFC 4180, starts with a
UTF-8 BOM for Excel, and neutralises spreadsheet formulas in text fields
(`server/core/utils/csv.ts`). CSV was chosen over a native .xlsx library to
avoid a new dependency; Excel opens it directly.

## D-016: Product is the single item master

Inventory items are `Product` rows extended with size, material, type,
finish, colour, logo, barcode and minimum stock. There is no second item
table, and sales order lines already reference products. Every distinct
combination is its own SKU. `lib/inventory/sku.js` suggests a deterministic
SKU from the specification; the unique constraint guarantees no collisions.
The required catalogue (`lib/inventory/catalog.js`, from `config/items.js`)
expands to 72 distinct items. The previous generator collapsed "Antique
Silver/Brass/Copper" into one SKU and dropped slider variants; it now yields
72 unique SKUs (tested).

## D-017: Stock ledger design

- Balances (`erp_stock_balances`) per product + location with buckets on
  hand / reserved / quality hold. CHECK constraints: all buckets >= 0, and
  reserved + hold <= on hand.
- All changes go through stock documents posted in one transaction. Each
  bucket change is an atomic conditional `UPDATE ... RETURNING` that refuses
  to take available stock below zero, and writes an append-only movement
  with the resulting balance. The audit event is written in the same
  transaction. Balance updates are applied in a fixed (product, location)
  order to avoid deadlocks.
- Idempotency: unique `idempotencyKey` per document. The UI creates one key
  per opened form, so retries return the original document.
- Document numbers come from `erp_document_sequences` via atomic upsert
  (`GRN-2026-000001`).
- Unit precision: Pcs, Sets, Boxes and Gross are whole numbers; Meters and
  Kgs allow 3 decimals.
- Finished goods and WIP views are balances in warehouses typed
  `FINISHED_GOODS` / `WIP`. Stage-level WIP arrives with production.

## D-018: Prisma 8 ORM filtered update is not atomic

Verified with PostgreSQL statement logging: `where(filter).update(...)` runs
`SELECT id ... WHERE filter LIMIT 1` and then `UPDATE ... WHERE id = <id>`.
It updates at most one row and does not re-check the filter, so it cannot
serve as compare-and-set. Concurrency-sensitive transitions (stock buckets,
reservations, sales status) use raw conditional `UPDATE ... RETURNING` via
`db.raw.sql\`...\`.returnsRow(...).build()` (`.build()` is required). Multi-row
deletes use `deleteAll()`.

## D-019: BOM and MRP permissions (please confirm)

No new permissions were seeded. Mapping: `production:view` to see BOMs and
MRP runs; `production:create` to create or edit draft BOMs, create
revisions, and run MRP; `production:update` to approve, activate or obsolete
BOMs and to confirm or cancel planned orders. Admin roles have all of these.
Production managers can therefore approve their own BOMs. If approval must
be separated from authoring, a dedicated `bom:approve` permission can be
added to the seed.

## D-020: MRP scope and assumptions

Each run stores its assumptions with its results:
- Demand is approved-order catalogue lines within an optional horizon.
- Delivered quantities are not subtracted, because there is no dispatch
  module yet.
- Supply is unreserved, non-held stock plus stock reserved for the
  demanded orders. There are no scheduled receipts yet (no procurement).
- Planned MAKE/BUY orders are suggestions. Confirming one records the
  decision only (compare-and-set, audited). Converting confirmed orders
  into production or purchase orders comes with those modules.
- Runs are serialised by an advisory lock.

## D-021: Production quantity rule and workflow (implements D-005)

Rework is added to the D-005 rule. Per stage run, in the order's unit:
`input = accepted + rejected + wastage + rework`, all >= 0 and input > 0.
Database CHECK constraints enforce this as well as the service.

- **Received.** Stage 1 receives the order quantity. Every later stage
  receives the accepted output of the previous stage.
- **Waiting.** `received + rework - processed`. Rework units go back into
  the same stage's queue. This value is derived on the server and never
  supplied by the client. A run cannot exceed it.
- **Partial runs.** A stage can start as soon as its predecessor has
  accepted output; it does not wait for the predecessor to complete.
- **Completing a stage.** Only when the previous stage is complete and
  nothing is waiting. Completion then moves the order's current stage on.
- **Completing the order.** Completing the ninth stage (Delivered) completes
  the order.
- **Order status.**
  - PLANNED → RELEASED (release).
  - RELEASED → IN_PROGRESS when the first run is recorded.
  - RELEASED or IN_PROGRESS → ON_HOLD, and resume returns to the held status.
  - PLANNED or RELEASED → CANCELLED. An order with recorded work cannot be
    cancelled; put it on hold instead.
  - Runs and stage completion are refused unless the order is RELEASED or
    IN_PROGRESS.
- **Concurrency.** Every write locks the order row (`FOR UPDATE`). Concurrent
  runs on one order are therefore serialised and can never over-consume
  the waiting quantity (tested with 5 parallel runs).
- **Idempotency.** Each run carries an idempotency key, unique in the
  database. A replay returns the order without recording the run again.
- **History.** Runs and `ProductionEvent` rows are append-only. Every change
  also writes an audit row in the same transaction.
- **Planned orders.** A production order can be created from a CONFIRMED
  MAKE planned order for the same item. A unique `plannedOrderId` makes
  that conversion happen at most once (409 on the second attempt).
- **Sales orders.** A linked sales order must be APPROVED.
- **Material.** The order records the item's active BOM revision when it is
  created. The material requirement is
  `quantity × per-unit × (1 + scrap%)`, computed exactly.
- **Material issues.**
  - Material issues and returns are stock documents with
    `sourceType = "ProductionOrder"`.
  - The inventory service accepts them only for RELEASED or IN_PROGRESS
    orders. It takes `FOR SHARE` on the order, so a status change cannot
    interleave.
  - No other document type can carry that source.
- **Permissions.**
  - `production:view` to see orders.
  - `production:create` to create orders.
  - `production:update` for release, hold, resume, cancel and recording
    runs.
  - `production:complete` for completing stages.
  - Please confirm this mapping together with D-019.

Not implemented:
- Capacity or machine scheduling. The schedule page lists open orders by due
  date.
- Automatic finished-goods receipt on completion. Post an FG receipt in
  inventory; this is linked in Phase 6 with QC and packing.
- Production orders are not yet MRP supply: open orders do not reduce MRP
  net requirements. This is recorded as a known gap for the next MRP change.

## D-022: Quality, packing and dispatch drive stages 7–9

**Ownership of the last three production stages.** Each is driven by the
module that owns it, not by hand. The production order screen links to that
module, and the API refuses manual runs with `STAGE_MANAGED_ELSEWHERE`.
- **Quality Check.** Approving a **final inspection**
  (`inspected = passed + rework + rejected`) records the stage run:
  - passed units go on to packing;
  - rework units return to the Quality Check queue;
  - rejected units are lost.
- **Packing.** Confirming a **packing list** records the stage run
  (accepted = packed quantity). In the same transaction it posts an
  `FG_RECEIPT` of that quantity into the chosen finished-goods location.
  Packing more than passed Quality Check is refused.
- **Delivered.** For a production order linked to a sales order, confirming
  delivery of the shipment that carried its packing list records this stage.
  For make-to-stock orders it is still recorded by hand (handover to stock).

**Incoming inspections.** These cover stock already on quality hold at a
location. On approval:
- passed quantity is released to available stock (`QC_RELEASE`);
- rejected quantity is scrapped (`QC_REJECT`);
- rework quantity stays on hold.

**In-process inspections.** These are sampling records for stages 1–6 and
change no quantities.

**Recording and approving inspections.**
- An inspection is recorded with its results (OPEN), then approved or
  cancelled exactly once (compare-and-set).
- Recording needs `quality:create`; approving needs `quality:approve`.

**Shipments.** A shipment covers one APPROVED sales order. Its lines are
confirmed packing lists, or loose finished-goods stock.
- **Dispatching.** One transaction that:
  - locks the sales order row;
  - re-checks that no item ships past its ordered quantity (dispatched plus
    delivered, catalogue lines only);
  - claims each packing list (CONFIRMED → SHIPPED, compare-and-set);
  - posts one `FG_DISPATCH` from the ship-from location, consuming the
    order's open reservations there first (oldest first).
- **Partial deliveries** are multiple shipments.
- **Cancelling.** Only drafts can be cancelled.
- **Effect on the sales order.** Cancelling the sales order takes the same
  row lock. It is refused once anything has been dispatched, and it cancels
  draft shipments.

**Atomic stock postings.** Module stock postings run inside the module's
transaction (`postStockDocumentInTransaction`). Sources `QualityInspection`,
`PackingList`, `Shipment` and `StockReservation` cannot be posted through
the public stock API.

**Permissions** (please confirm):
- **Quality:** `quality:view` / `quality:create` / `quality:approve`.
- **Packing:** uses `production:view` / `production:update`. The seed has no
  `packing:*` permissions; `config/roles.js` lists them for the UI only.
- **Dispatch:**
  - `dispatch:view` and `dispatch:create`;
  - `dispatch:ship` to dispatch;
  - `dispatch:update` to deliver or cancel.

**Not implemented:**
- NCR and CAPA records.
- Packing instructions.
- Shipping custom (non-catalogue) sales order lines.
- Proof-of-delivery attachments.
- A sales order "delivered" status. Sales orders stay APPROVED; fulfilment
  is shown per item (ordered / shipped / delivered / remaining).

MRP still counts the full ordered quantity as demand (D-020). Subtracting
shipped quantities is a follow-up.

## D-023: Invoicing and receivables (not a general ledger)

**Scope.** Finance covers customer invoicing and receivables only. There
are no accounts, journals, payables, expenses or financial statements yet.
- **Invoices bill shipped goods.** One active invoice per DISPATCHED or
  DELIVERED shipment, enforced by a partial unique index.
- **Pricing.** Each line takes the quantity shipped and the unit price,
  discount % and tax % of its approved sales order line. No tax rate is
  invented or configured here.
- **Ambiguous pricing.** If an order has the same item at more than one
  price or tax, the invoice is refused (`INVOICE_PRICE_UNRESOLVED`). In
  support of this, dispatch now links a shipment line to a sales order line
  only when the item is on exactly one catalogue line.
- **Arithmetic.** Amounts are exact cents (BigInt), rounded half up at each
  step: gross = quantity × price; discount on gross; tax on
  gross − discount. This is the same rule as sales orders (D-011).
- **Due date.** Invoice date + payment terms (0–365 days), in calendar days.

**Invoice lifecycle.**
- DRAFT → ISSUED, or DRAFT → CANCELLED (with a reason). Each is a
  compare-and-set.
- Issued invoices are never edited, cancelled or deleted. They are
  corrected with credit notes.

**Credit notes.**
- They credit quantities of invoiced lines at the invoiced terms.
- Credits per line never exceed the invoiced quantity. The credit that
  reaches the full quantity takes the exact remaining amounts, so rounding
  can never credit more than was invoiced.
- A credit may not exceed the invoice's outstanding balance. Refunds are
  not supported yet, so void receipts first.
- Credit notes are final.
- Returned goods are received into stock separately (Inventory → Stock In,
  with a reason).

**Receipts.**
- A receipt is posted against one ISSUED invoice and may not exceed the
  outstanding balance.
- Credits and receipts lock the invoice row (`FOR UPDATE`), so concurrent
  postings cannot overpay or over-credit (tested).
- A wrong receipt is voided with a reason, never deleted.

**Balances.**
- Outstanding = total − credit notes − posted receipts.
- Payment status: UNPAID, PARTIALLY_PAID or PAID.
- Receivables are aged by days past the due date: current, 1–30, 31–60,
  61–90, 90+.

**Permissions** (please confirm):
- `finance:view` to see.
- `finance:create` to draft invoices and record receipts.
- `finance:approve` to issue or cancel invoices, issue credit notes and
  void receipts.

**Printing.** Invoice, credit note and receipt print with the company
fields from `config/company.js`. The legal name, address and tax
registration are still empty (D-013) and must be filled in before invoices
are sent to customers.

## D-024: User and role administration

Administration works over the existing RBAC tables, with no schema change:
users, roles, role permissions and the audit log.

**Users**
- Create, edit name and phone, and replace the role set.
- Enable or disable (`users:disable`). Disabling revokes the user's
  sessions.
- An administrator can reset another user's password (`users:update`).
  This revokes that user's sessions.
- Users cannot disable themselves or reset their own password here. Their
  own password is changed from the profile, which requires the current
  one.

**Roles**
- Seeded system roles (`isSystem`) are read-only.
- Custom roles can be created, edited and disabled (`roles:create`,
  `roles:update`) with any seeded permissions.
- Fix: a DISABLED role now grants nothing. Before this change, permission
  resolution ignored role status. Disabled roles cannot be assigned.

**Lockout protection**
- Every access-control change runs under one advisory transaction lock.
- A change is rolled back if it would leave no ACTIVE user holding
  `users:update` through an ACTIVE role.
- This was tested with two administrators removing each other
  concurrently; exactly one change wins.

**Audit log**
- Read-only, filterable by action, entity, actor, date range and text
  (`audit:view`).

**System settings**
- Still a read-only reference page. There are no editable system settings
  yet.

## D-025: Login rate limiting shared across instances

Failed logins are counted per email (5 per 15 minutes) and per client IP
(20 per 15 minutes) in `erp_login_attempt_counters`.
- **Shared and durable.** Each failure is one atomic upsert, so every
  server instance shares the counters and they survive restarts. This
  closes the per-instance gap noted in Phase 0.
- **Privacy.** Keys are SHA-256 hashes of `email:<address>` or
  `ip:<address>`, so raw emails and IPs are not stored.
- **Housekeeping.** Expired rows are deleted on each failure.
- **Success.** A successful login clears the account counter but not the IP
  counter.
- **Proxy caveat.** The client IP still comes from `x-forwarded-for`. That
  is correct behind the hosting proxy, but spoofable if the app is exposed
  directly (Phase 0 risk 4).
- **Memory limiter.** The in-memory limiter now only defines the policy
  defaults and keeps its unit tests.

## D-026: Gate passes

A gate pass authorises goods through the factory gate. It records the
movement, not stock; inventory and dispatch documents post stock.

**Types**
- INWARD.
- OUTWARD_NON_RETURNABLE.
- OUTWARD_RETURNABLE: for example job work or repair. It needs an expected
  return date.

**Lifecycle**
- DRAFT → APPROVED → gate movement, which records the time and the guard.
- After the gate movement the pass is COMPLETED, or OUT for returnable
  passes.
- An OUT pass completes when every line has come back. Partial returns are
  allowed; returning more than went out is refused.
- DRAFT and APPROVED passes can be cancelled with a reason.
- Transitions are compare-and-set, and returns lock the pass row (both
  tested concurrently).
- A pass that is OUT past its return date is shown as overdue.

**Shipments**
- An outward pass may be linked to a dispatched shipment; its lines are
  then copied from that shipment.

**Permissions** (please confirm)
- Uses the inventory permissions, because the seed has no gate permissions.
- `inventory:view` to see passes.
- `inventory:create` to create passes and record gate movements and
  returns.
- `inventory:adjust` to approve or cancel.

**Screens**
- Under Dispatch & Logistics → Gate Passes, with a printable pass.

## D-027: HR and payroll (please confirm the pay rules)

**Permissions (new, in the seed)**
- `hr:view` and `hr:manage` cover employees, departments and attendance,
  without pay.
- `payroll:view` is needed to see pay rates, bank accounts, advances, runs
  and payslips.
- `payroll:process` sets pay, issues advances, and prepares and adjusts
  runs.
- `payroll:approve` approves runs and marks them paid.
- New roles: HR_MANAGER and PAYROLL_OFFICER. The officer cannot approve.
  Admin roles receive everything.
- **Owner action:** run `seedSystemAccessControl()` on the live system to
  add these permissions.
- Pay fields are removed from API responses for users without
  `payroll:view` (tested in Chromium).

**Attendance**
- One record per employee per day, only between the joining and leaving
  dates.
- Statuses: PRESENT, ABSENT, HALF_DAY, PAID_LEAVE, UNPAID_LEAVE, HOLIDAY,
  WEEKLY_OFF. Overtime hours are recorded per day.
- A month's attendance is locked once its payroll is approved. Saving
  attendance and approving payroll share a per-month advisory lock.

**Pay rules** (exact cents, each component rounded half up)
- **Month length.** The month has its calendar days (28–31). Employed days
  are the month's days within the employment dates.
- **Monthly staff**
  - Paid days = employed − absent − unpaid leave − ½ × half days.
  - Days with no record are paid and shown as "unrecorded" on the run and
    payslip.
  - Basic and allowances are each prorated as amount × paid ÷ days in
    month.
- **Daily wage**
  - Paid days = present + paid leave + ½ × half days.
  - Holidays and unrecorded days are unpaid.
  - Pay = rate × paid days, plus prorated monthly allowances.
- **Overtime.** Hours × the employee's hourly rate.
- **Deductions**
  - The fixed monthly deduction is entered per employee. No tax or
    statutory rate (income tax, EOBI, social security) is built in;
    configure these per employee as advised.
  - Advance instalments are then recovered, oldest first.
  - Each deduction is limited so net pay is never negative.
- **Manual adjustment.** A draft line can take one "other earning" and one
  "other deduction" with a note.

**Payroll runs**
- One active run per month (partial unique index).
- DRAFT → APPROVED → PAID. Only drafts can be recalculated, adjusted or
  cancelled.
- Approval recalculates and refuses if attendance, pay rates or advances
  changed since the draft (`PAYROLL_STALE`). It then applies each advance
  recovery once with a conditional update; fully recovered advances close.

**Advances**
- Issued with an instalment and idempotent (unique key).
- Cancellable only before anything is recovered.
- Interest-bearing loans are not supported.

**Prints:** the payroll register and payslips.

**Not implemented:** shifts, leave balances or requests (leave is recorded
on attendance), and HR reports. These pages show a banner. The salary
structure and deductions pages redirect to Employees, where pay is set.

**Please confirm:**
- calendar-day proration, against a fixed 26- or 30-day basis;
- paying monthly staff for unrecorded days;
- daily wagers being unpaid on holidays.

## D-028: Reports, dashboard operations and regression

**Reports**
- 16 reports, each one read-only SQL query over the live tables.
  - Order fulfilment, deliveries, dispatches, packing.
  - Production orders, stage-wise production, completion, wastage, and
    rejections & rework.
  - Quality inspections.
  - Stock position, stock movements, WIP stock, finished-goods stock.
  - Receivables by invoice.
  - Payroll summary.
- Quantities and money stay exact. Totals are summed exactly on the server.
  Percentages are rounded for display only.
- **No stock valuation.** Item costs are not recorded, so no value is
  invented.
- **Export.** `GET /api/reports/[report]?from&to[&format=csv]`. The CSV
  writer is the formula-safe one, and each export is audited. The screen's
  export uses the range of the rows shown.

**Report permissions**
- A report opens with its module's view permission or `reports:view`.
- The payroll summary needs `payroll:view` only.

**Dashboard**
- Production, quality, dispatch and finance are now reported as
  connected.
- An operations panel shows live counts: production in progress and
  overdue, inspections awaiting approval, packed / in transit / delivered,
  and receivables. Each section appears only for users with that module's
  view permission.

**UI polish**
- Procurement placeholder KPIs show "—", not "0".
- Redirect pages opt out of instant validation.
- The top bar no longer logs fetches aborted by navigation.

**Not implemented:** NCR/CAPA reports and financial statements; those
pages keep the banner.

**Regression**
- Every static route (115) was opened in Chromium as an administrator and
  as a view-only user.
- Result: no 5xx responses, no page errors and no console errors.
- The pages that still show a banner are exactly the unimplemented areas
  listed in ERP_MODULE_STATUS.md.

## D-029 Procurement and accounts payable (2026-10-15)

**Scope.** Suppliers, purchase requisitions, RFQs with quote comparison,
purchase orders, goods receipts against POs, supplier bills, supplier
payments, payables ageing and supplier performance. Migration
`20261015T1758_procurement` is additive (new tables only).

**Lifecycles** (every status change is compare-and-set or under a row lock)
- Requisition: DRAFT → SUBMITTED → APPROVED or REJECTED; APPROVED →
  ORDERED when a PO is raised (directly or by awarding an RFQ). Drafts and
  submitted requisitions can be cancelled.
- RFQ: OPEN → AWARDED or CANCELLED. One quote per supplier; recording it
  again replaces it while the RFQ is open. Awarding creates a DRAFT PO at
  the quoted prices and tax; the expected date is today + lead time.
- PO: DRAFT → APPROVED → PARTIALLY_RECEIVED → RECEIVED. Only POs with
  nothing received can be CANCELLED; a partly received PO is CLOSED short
  with a reason.
- Supplier bill: DRAFT → APPROVED; DRAFT, or APPROVED with no posted
  payments, → CANCELLED.
- Supplier payment: POSTED → VOIDED, with a reason.

**MRP link.** Only CONFIRMED BUY planned orders can become requisition
lines. A unique index on `plannedOrderId` stops the same planned order
being requisitioned twice, including under concurrency.

**Goods receipt**
- Locks the PO row (`FOR UPDATE`) and refuses any line that would exceed
  its ordered quantity. Unit precision rules apply (whole pieces for Pcs).
- In the same transaction it posts a GOODS_RECEIPT stock document. If
  "hold for inspection" is ticked, it also posts a QC_HOLD; the existing
  incoming-inspection flow (D-022) releases or scraps the held stock.
- `PurchaseReceipt` is a module-owned stock source and cannot be posted
  directly.
- Idempotent by key.

**Three-way match**
- A bill line against a PO line may not exceed received − billed.
- Approval moves `billedQuantity` by compare-and-set
  (`billedQuantity + q <= receivedQuantity`). Two drafts for the same
  received goods can never both be approved; a check constraint backs this
  up.
- A billed unit price above the PO price is refused at approval. A lower
  price is allowed.
- Cancelling an approved bill returns its billed quantity.
- Bills without a PO (services, expenses) take free-text lines.
- The supplier invoice number is unique per supplier among bills that are
  not cancelled (partial unique index).
- The due date defaults to the bill date plus the supplier's payment
  terms.

**Payments.** A payment locks the bill and may not exceed total − posted
payments. All amounts are exact cents (D-011 rules).

**Payables.** Approved bills less posted payments, aged into the same
buckets as receivables. "Received, not billed" is shown separately as an
estimate at PO prices and is never added to the payable total.

**Supplier performance**
- On-time % = receipts dated on or before the PO's expected date ÷
  receipts on POs that have an expected date.
- Fill rate = received ÷ ordered, on RECEIVED or CLOSED POs only.
- Both are blank until there is history; no figure is invented.

**Permissions** (existing codes; confirm with the owner)
- `purchasing:view`: procurement screens. Finance can also read
  suppliers, POs and bills.
- `purchasing:create`: suppliers, requisitions, RFQs, quotes, POs.
- `purchasing:approve`: approve or reject requisitions, award RFQs,
  approve, cancel or close POs.
- Requisitions can also be raised with `production:update` (planners
  converting MRP suggestions).
- Goods receipts need `purchasing:create` or `inventory:create` (stores).
- Bills: `finance:create` to record; `finance:approve` to approve or
  cancel.
- Payments: `finance:create` to record; `finance:approve` to void.

**Prints.** `/print/purchase-orders/[id]`; drafts and cancelled POs carry
a notice.

**Not included.** Bills and payments do not yet post to a general ledger
(there is none).

## D-030 General ledger (2026-10-15)

**Scope.** Chart of accounts, double-entry journals, automatic postings
from every money document, expenses, other income, cash and bank
transfers, account statements, trial balance, profit and loss and balance
sheet. Migration `20261015T1829_general_ledger` is additive.

**Integrity**
- Every journal line has exactly one positive side, in whole cents (check
  constraints).
- An entry's debits equal its credits. The service enforces this and the
  test suite checks every entry in the database.
- Entries are never edited or deleted. A correction is a reversing entry:
  one per entry (unique `reversesEntryId`), never dated before the
  original.
- Automatic entries carry (sourceType, sourceId, sourceEvent). A partial
  unique index and an advisory lock make each document event post once,
  even when the same request arrives concurrently.

**System accounts.** These are created on first use and used by the
automatic postings:

| Code | Account |
| --- | --- |
| 1000 | Cash in hand |
| 1010 | Bank |
| 1100 | Accounts receivable |
| 1200 | Staff advances |
| 1300 | Input tax recoverable |
| 2000 | Accounts payable |
| 2100 | Output tax payable |
| 2200 | Salaries payable |
| 2210 | Payroll deductions payable |
| 3000 | Owner's equity and opening balances |
| 3100 | Retained earnings |
| 4000 | Sales |
| 4900 | Other income |
| 5000 | Purchases |
| 6000 | Salaries and wages |
| 6900 | General expenses |

- They can be renamed but not deactivated. Other accounts are added
  freely and deactivated, never deleted.
- These are configuration, not business records; no balances are seeded.
  Opening balances are entered as a manual journal against 3000.

**Automatic postings.** Each one is made inside the document's own
transaction, so the document and its entry commit or fail together.

| Document | Entry |
| --- | --- |
| Invoice issued | Dr AR (total) / Cr Sales (net of discount), Cr Output tax |
| Credit note | The reverse of an invoice, for the credited amounts |
| Customer receipt | Dr Cash if the method is CASH, otherwise Bank / Cr AR. A void reverses it. |
| Supplier bill approved | Dr Purchases (PO lines) or General expenses (other lines), Dr Input tax / Cr AP. Cancelling an approved bill reverses it. |
| Supplier payment | Dr AP / Cr Cash or Bank (by method). A void reverses it. |
| Salary advance | Dr Staff advances / Cr Cash. Cancellation reverses it. |
| Payroll approved | Dated the last day of the period. Dr Salaries (gross) / Cr Staff advances (recovered), Cr Payroll deductions payable, Cr Salaries payable (net) |
| Payroll paid | Dr Salaries payable / Cr Bank |
| Expense, income, transfer | The chosen accounts. A void reverses it. |

**Earlier documents.** "Post earlier documents" posts every document
recorded before the ledger existed, with that document's own dates. It is
idempotent and audited, and needs `finance:approve`.

**Not modelled; owner to confirm**
- Stock is not valued in the ledger. Purchases are expensed when billed,
  and there is no inventory asset or cost of goods sold.
- There is no period close or lock. Current earnings show on the balance
  sheet until a closing journal moves them to 3100.
- There is a single currency.
- Advances are paid from Cash in hand. Receipts and payments by any
  method other than CASH go to the one system Bank account; reclassify
  with a manual journal if you use several banks.

**Permissions**
- `finance:view` reads accounts, journals and statements.
- `finance:create` records expenses, income and transfers.
- `finance:approve` creates or edits accounts, posts or reverses manual
  journals, voids cash transactions, and runs the backfill.

## D-031 Non-conformance reports and CAPA (2026-10-15)

**NCR lifecycle.** OPEN → INVESTIGATING → CLOSED. An open or
investigating NCR can also be CANCELLED, with a reason.
- An NCR closes only when:
  - it has a root cause and a disposition (rework, scrap, use as is,
    return to supplier, regrade); and
  - every action on it is VERIFIED or CANCELLED.
- It can be cancelled only when every action on it is cancelled.
- Investigation fields are frozen once it is closed.

**NCR links.** An NCR can link to an item, a production order, an
inspection, a supplier and a customer. Each link is checked when the NCR
is raised.

**CAPA lifecycle.** OPEN → IN_PROGRESS → DONE → VERIFIED.
- "Not effective" sends a DONE action back to IN_PROGRESS.
- OPEN and IN_PROGRESS actions can be cancelled.
- An action is overdue when it is open or in progress past its due date.
- Actions cannot be added to a closed NCR.

**Reports.** `quality-ncr` and `quality-capa` were added to the report
registry, so they have date filters and CSV export.

**Permissions**
- `quality:create` raises, edits and starts or completes actions.
- `quality:approve` closes or cancels NCRs, and verifies, sends back or
  cancels actions.

## D-032 Shifts and leave (2026-10-15)

**Shifts**
- A shift has a start, an end and a break. An end time earlier than the
  start is an overnight shift.
- Paid minutes are shown for each shift.
- Each employee can be assigned one shift (nullable `shiftId`).
- Attendance and overtime are still recorded per day.

**Leave types.** Each type is paid or unpaid, with annual days.
0 annual days means the type is not limited and no balance is tracked.

**Leave requests**
- A request counts the dates in its range that are not company holidays
  or shutdowns on the planning calendar.
- Weekly off days are counted. Confirm this with the owner.

**Approval.** Approval runs in one transaction under the employee's lock
and the payroll-period locks. It refuses:
- an overlapping pending or approved request;
- going over the year's entitlement;
- a payroll period that is already approved;
- dates already marked present or half day.

It then writes PAID_LEAVE or UNPAID_LEAVE attendance, so payroll picks
the leave up.

**Cancelling an approved request** removes only the attendance it wrote
(remark `Leave <number>`), and only while the period is still open.

**Permissions.** `hr:manage` manages shifts and leave; `hr:view` reads
them.

## D-033 Product catalogue extras (2026-10-15)

**Categories**
- The category is still text on each product, so the item form is
  unchanged.
- The category register adds a description and a status, and lists
  categories that are used but not registered.
- Renaming a registered category renames it on every product in the same
  transaction.

**Variants.** There is no separate variant table: every specification
combination is its own SKU (fastener categories are never merged). The
variants page groups SKUs by category, item type and name, and shows the
attributes that differ.

**Pricing**
- Every change records the previous price, the new price, the effective
  date, the reason and who made it.
- This includes edits on the item form.
- Bulk percentage changes by category preview first and round half up to
  6 decimals.
- Existing sales orders keep their prices.

**Documents**
- Files are stored in the database (`bytea`), 5 MB each.
- Allowed types are PDF, PNG, JPEG, WebP, text and CSV. The file's bytes
  must match the declared type.
- A SHA-256 checksum is recorded and file names are sanitised.
- Downloads use `nosniff`, a sandboxing CSP and `attachment` by default.
- Documents are archived, never deleted.

**Permissions.** `products:update` changes categories, prices and
documents; `products:view` reads them.

## D-034 Planning, packing instructions and batches (2026-10-15)

**Work centres**
- There is one work centre per production stage, with capacity per shift
  in one unit and 1–3 shifts per day.
- Load is the quantity still to pass each stage of open production
  orders.
- Load is compared only in the capacity's unit. Other units are listed,
  never converted or added.
- Utilisation = days of work ÷ working days in the horizon.

**Calendar**
- Weekly off days come from the D-035 setting.
- Dated overrides are holiday, shutdown or extra working day.
- The month view shows production orders due, customer deliveries due and
  supplier deliveries expected.

**Production plans**
- DRAFT plans are editable. A plan then goes to APPROVED, and on to
  CLOSED, which cancels lines not yet released. Draft plans can be
  cancelled.
- Line due dates must fall inside the plan period, and quantities follow
  the unit precision rules.
- Releasing a line creates the production order, with its nine stages,
  in the same transaction that marks the line released. It happens at
  most once per line, even concurrently.
- `insertProductionOrderInTransaction` was extracted from
  `createProductionOrder` for this; its behaviour is unchanged.
- Each plan shows a capacity check for that plan alone.

**Packing instructions**
- An instruction gives the pack type, units per pack, packs per carton,
  carton and labelling, as a default or for one customer.
- Partial unique indexes allow one active instruction per item and
  customer, and one active default per item.
- A customer's instruction wins over the item's default.

**Batch register**
- A batch is a quantity of one item from one source: a production order,
  a goods receipt (with the supplier lot) or opening stock.
- Batches never exceed the source quantity. The source is locked, and
  rejected batches do not count.
- Status moves only forward: ACTIVE, ON_HOLD, RELEASED, REJECTED,
  CONSUMED.
- The batch view traces to the production order, the receipt, PO and
  supplier, the inspections and related NCRs.
- **Limitation:** stock balances are not split by batch, and shipments
  do not record batches.

**Permissions**
- Planning and packing instructions: `production:view` to read,
  `production:create` or `production:update` to change.
- Batches: `inventory:create` or `quality:create` to register;
  `quality:approve` to hold, release or reject.

## D-035 Settings (2026-10-15)

**Storage.** Settings are stored in `erp_app_settings` as validated JSON
per key. Every change is audited.

**`company.profile`**
- Every print now reads this through `useCompany()`, falling back to
  `config/company.js`.
- No company details are invented: until the owner fills them in, only
  the trading name prints.

**`planning.weeklyOff`.** The default is Sunday, flagged as "Default"
until saved.

**Permissions.** `roles:update` edits settings and `roles:view` reads the
list. The company profile is readable by any signed-in user.

**Banner list.** The module-availability list is now empty: every area
in the navigation has its API and tables.

## D-036 AI entry assistant (2026-10-16)

**What it does.** A panel on every ERP page ("AI entry") where staff
type what happened (it replies in English; Urdu and Roman Urdu input is understood). Claude
(`claude-opus-5-5`, server-side fallback `"default"`) prepares the
matching entry. It can prepare six kinds:
- customers
- suppliers
- draft sales orders
- draft purchase requisitions
- expenses, income and cash/bank transfers
- leave requests

**Claude never writes.**
- Read-only lookup tools find customers, items, suppliers, employees,
  leave types and accounts. Each lookup checks the user's own view
  permission.
- Propose tools build the exact JSON body of the existing API route. The
  body is validated with that route's own zod schema, and the ids are
  checked to exist.
- The user reviews each proposal on a card and presses **Confirm**. The
  browser then posts the body to the normal route with the user's
  session, so permissions, validation, idempotency and audit apply
  unchanged.
- Entries that create money or stock movements carry an idempotency key,
  so a double confirm saves once.

**Who sees it.** Only users whose role allows at least one of the six
entries. Tools are filtered per user, and the server re-checks
permissions on every tool call.

**Conversation storage.** The conversation lives in the browser
(sessionStorage) and is sent back each turn. It is capped at 200 messages
and 600 KB.

**Setup.** Without `ANTHROPIC_API_KEY` in the server environment, the
panel says the assistant is not set up. It never answers with made-up
data.

**Not covered.** Approvals, stock posting, invoices and payroll stay on
their screens. The assistant names the screen to use.

**Tests.** `tests/server/assistant.db.test.mjs` covers:
- permission filtering
- real lookups
- every proposal body accepted by the real service
- invalid input refused
- cash-entry idempotency
- the not-configured error

A browser run on the isolated test database confirmed that Confirm saves
through the normal route.

## D-037 Assistant on Grok, with report tables and multi-step work (2026-10-16)

**Provider.** The owner chose Grok, so the assistant now calls xAI's
OpenAI-compatible Chat Completions API (`server/assistant/grok.ts`) with
plain `fetch`. The Anthropic SDK was removed. This replaces the
Claude/`ANTHROPIC_API_KEY` setup in D-036.

**Settings**
- `XAI_API_KEY` (required)
- `XAI_MODEL` (optional, default `grok-4.3`)
- `XAI_BASE_URL` (optional, default `https://api.x.ai/v1`)

**Errors.** Every failure from Grok is turned into a message that says
what to fix:
- bad key
- usage limit
- unreachable service or timeout
- unknown model (the message lists the models the account has)

**Tables.** `show_report` runs any of the ERP reports the user may open:
orders, deliveries, dispatches, packing, production, wastage, quality,
NCR/CAPA, stock, movements, receivables and payroll.
- The result is shown as a table with totals and a CSV link, straight
  from the database. Grok never types a figure into it.
- An optional search keeps only matching rows, and the totals are
  recomputed exactly (decimal strings) for those rows.
- Up to 200 rows are shown. When more exist, the footer says the total
  covers all rows.
- Grok receives only a summary and the first 40 rows to answer from.

**More work per request**
- New entry kinds:
  - items (duplicate SKUs refused)
  - draft purchase orders
  - requisitions built from open MRP buy suggestions (`list_buy_suggestions`)
- Up to 16 tool rounds per turn, so one request can prepare several
  entries.
- **Confirm all** saves each card in turn through its normal route.
- A report viewer now sees the panel too, for reports only.
- The assistant cannot create or change database tables or settings.

**Tests.** `tests/server/assistant.db.test.mjs` (11 tests) adds:
- product and purchase-order bodies accepted by the real services
- report permissions and exact filtered totals
- a full scripted Grok turn against a local stand-in server (test only):
  lookup, proposal and report returned, nothing written
- clear errors for 401, unknown model and 429

A browser run against that local stand-in rendered the report table and
its CSV link.

**Not tested here.** Real Grok was not called from this environment,
because no key is available.

**Switched off by default (2026-10-16).** The owner turned the assistant
off until a proper xAI key is in place. It runs only when the server
environment has `AI_ASSISTANT_ENABLED=true` (and `XAI_API_KEY`).

While it is off:
- `GET /api/assistant` lists no tools, so the panel and its button are
  hidden on every page.
- Every turn is refused with `ASSISTANT_DISABLED` before any AI service
  is called.

To turn it on, add `AI_ASSISTANT_ENABLED=true` and redeploy.

## D-038 Simple ERP on requirements 1.2 and the AF7 documents (2026-10-18)

The owner found the ERP confusing and asked for it to follow the
company's own forms and the requirements document (version 1.2), without
rebuilding it and without deleting anything.

**Navigation.** The menu follows one order from placement to payment:
1. Orders
2. Production
3. Quality check
4. Packing
5. Dispatch
6. Invoice & payment

After those come Inventory, Purchasing, HR & Payroll, Reports and
Settings. Other pages still exist and still open by address; their data
is kept.

**Orders.** The order form uses the requirements' sequence:
- Customer, Customer PO number and Order no. (automatic when left empty).
- Then per line: Product, Variant, Finish, Type (Plain Teeth / Y-Cut),
  Tape color and Slider, followed by Size, Unit and Quantity.
- A rate is optional. Production copies never show prices.
- Each line is tied to the finished-good item for exactly that
  specification. The item is found by SKU, or created once. A different
  specification is never merged into an existing item.

**Order Profile.**
- Shows the requirement status names, judged by the slowest production
  order.
- Sends each line to production once.
- Each stage has simple Start / Complete buttons. Completing records the
  quantity still available as accepted. Tape Dyeing asks for its total kg.
- QC, packing and dispatch remain with their own modules.
- Also lists raw material issued, QC, packing lists, shipments, gate
  passes, invoices and payments.

**Tape in kg.** Tape Dyeing and Tape Press count kilograms. Teeth Making
switches to the order's pieces.

**AF7 documents.** The Order Sheet (no prices), Sales Tax Invoice, Gate
Pass and Packing List print in the layout of the company's templates.
- The company profile defaults to the address and website on those
  templates.
- Bank details and commercial terms are Settings fields. They print blank
  until an administrator fills them; nothing is invented.
- The invoice prints these totals:
  - before GST (goods after discount)
  - the invoice's own GST
  - including GST
  - without GST
- A gate pass line has optional no. of bags and net / gross kg. The pass
  has a reference no.
  - A pass made from a shipment takes the bags and weights from the
    packing lists it ships.
  - Migration `20261018T1704_gate_pass_bags_weights` adds only nullable
    columns and a non-negative check.

**Locations.** Locations are Shelf / Row / Column places, code
`S1-R2-C3`. A whole shelf can be laid out at once, and existing codes
are skipped. No schema change.

**Removed by 1.2, hidden in the UI (data and server rules kept):**
- Stock transfer.
- Damage / QC-reject write-offs.
- Batch / lot.
- Reserved quantity, which shows only where something is still reserved.

**Go-live.** These migrations must be applied to the live database before
this code reaches main:
- `af7_documents`
- `sales_order_line_numbers`
- `order_line_type_slider`
- `gate_pass_bags_weights`

All four are additive. Apply them with `npm run go-live`, which takes a
backup and asks for confirmation.

## D-039 Assistant on Groq (2026-10-18)

The owner's key is for Groq (groq.com), not Grok, so the assistant now
also supports Groq, which offers the same OpenAI-style API.

**Settings.** `GROQ_API_KEY` selects Groq, with the endpoint
`https://api.groq.com/openai/v1`. `GROQ_MODEL` is optional; the default
is `openai/gpt-oss-120b` (the owner's account did not have
`llama-3.3-70b-versatile`). When `GROQ_MODEL` is not set and the default
is not on the account, the first available tool-calling model from a
short list is used and remembered; an explicit `GROQ_MODEL` is never
swapped. If both keys
are set, Groq is used. `AI_ASSISTANT_ENABLED=true` is still the on
switch.

**Errors.** Error messages name the provider and the setting to fix.

**Not tested here.** This environment's network blocks api.groq.com, so
the real service was checked only on the owner's machine.

## D-040 AF7 branding, production check points (2026-10-18)

**Branding.**
- The app and its documents carry the owner's AF7 logo:
  - `public/af7-logo.png` on white paper.
  - A white version on the dark sidebar and login screens.
  - The browser tab icon.
- The company's display name is "AF7". The legal name stays in Settings.
- The font is Montserrat, served from the app itself
  (`@fontsource/montserrat`, pinned at 5.2.8), so it does not depend on
  Google at runtime.

**Check points.**
- Each of stages 1–6 has a checklist of check points, which the owner
  edits in Settings → Production check points.
- Each check point has a label, a type (pass/fail or a measured value), a
  unit, a limit and whether it is required.
- The defaults follow common zipper practice, for example:
  - shade against the approved sample
  - colour fastness
  - shrinkage
  - teeth size and gap
  - plating adhesion
  - stops
  - length
  - slider pull-off
- No limit values are invented; they come from the buyers'
  specifications.

**Recording checks.**
- While a stage is in progress, each check is recorded as Pass, Fail or
  N/A (N/A only on optional check points).
- A measurement needs its value, and a failure needs a note.
- Results go to `erp_production_stage_checks`, one row per check point;
  re-checking replaces the row, and every change is in the audit log.

**Blocking.**
- The server refuses to complete a stage while a required check is
  missing or any check has failed. This applies through every path: the
  Order Profile, the production order page and the API.
- Quality Check, Packing and Delivered are checked by their own documents
  (inspection, packing list, shipment), so they have no checklist.

**Completion note.** A note can be left when a stage is completed
(`erp_production_stages.completionNote`). It shows under the stage.

## D-041 Process bar, blockers and step notes (2026-10-18)

**Process bar.** Every order-process page shows the seven steps:
1. Order
2. Production
3. Quality check
4. Packing
5. Dispatch
6. Invoice
7. Payment

**On a detail page.**
- The bar finds the page's order, going through its production order or
  shipment where needed.
- It shows each step as done, current or waiting, with the next action
  and a link to it.
- When something stops the order, it shows the blocker instead, for
  example: a failed check, on hold, waiting for QC, or waiting for a
  dispatched shipment.
- The rules live in `lib/process/processSteps.js` and are unit tested.
- The bar refreshes whenever the page saves something: `apiRequest`
  signals `erp:data-changed`.

**Step notes.**
- Every step of the Order Profile has a notes log (`erp_sales_order_notes`).
  A note records the step, the text, who wrote it and when.
- Notes are never edited or deleted.

**Migrations.** These two migrations are additive and must be applied
live, with `npm run go-live`, before this code reaches main:
- `20261018T1803_stage_checks`
- `20261018T1812_order_process_notes`

**Switch (2026-10-18).** At the owner's request, the assistant is now on
as soon as `GROQ_API_KEY` (or `XAI_API_KEY`) is set; no separate flag is
needed. `AI_ASSISTANT_ENABLED=false` still switches it off, and without
a key it stays off.

## D-042 Top bar (2026-10-18)

The top bar was mostly decoration: Sign out had no action, and the
profile, settings, search and bell buttons did nothing. It now works end
to end.

**Page title.** The title comes from the menu. The menu now lives in
`config/navigation.js`, which the sidebar uses too, so the two always
agree.

**Search** (Ctrl+K).
- Menu pages match by name.
- Records match through the list APIs the user may read:
  - orders
  - customers
  - production orders
  - invoices
  - shipments
  - items
- The search fires 250 ms after typing stops. Use ↑ / ↓ to move and Enter
  to open.

**New.** The New menu lists only the actions the user's permissions
allow.

**Bell: "needs attention".**
- `GET /api/attention` returns real counts of waiting work, only for the
  areas the user may see:
  - orders to confirm
  - production orders on hold
  - stages blocked by a failed check
  - orders waiting for QC
  - packing lists, shipments, gate passes and invoices still in draft
- Only counts above zero are listed.
- The counts refresh every two minutes and after anything is saved.
- Nothing is stored and no figure is invented.

**Settings and profile.** The settings button and the profile menu link
to Company settings and to My profile & password.

**Sign out.**
- Sign out calls `/api/auth/logout`, which revokes the session and clears
  the cookie, then does a full page load to `/login`, dropping all
  signed-in state.
- If the request fails, the error shows and the user stays signed in
  rather than being shown a false sign-out.

**Closing menus.** Menus close on Escape, on a click outside and on
navigation.

## D-043 Non sales tax invoice (2026-10-19)

- Every invoice has a type: `SALES_TAX` (the default, unchanged) or
  `NON_TAX`. The user picks it in the new-invoice dialog. Migration
  `20261019T1054_invoice_type` adds the column with default `SALES_TAX`
  and a check constraint, so existing invoices stay sales tax invoices.
- A `NON_TAX` invoice bills every line at 0% tax whatever rate the sales
  order carried, so its tax total is zero and its total is goods less
  discount. The type is saved, audited and shown in the list and detail.
- Its print follows AF7's own invoice sheet (INV_ZIP-26-472): title
  "NON SALES TAX INVOICE", INV # and date, consignee, item table (description,
  tape colour, finish, size, unit, quantity, unit price, total) with a
  quantity / amount total row, bank detail with the company NTN, terms
  with HS code, and "Thank you for your business". No GST lines.
- Bank details, NTN and HS code come from Settings (HS code is a new
  company profile field); none are hardcoded.
- The documents' website default is now www.afgroup.com.hk/AF7. A website
  already saved in Settings still takes precedence.

## D-044 Raw material stock (2026-10-20)

- AF7 runs one warehouse. "Add AF7 raw materials" on Inventory → Raw
  material stock adds the owner's list (7 teeth, 15 top stops, 14 bottoms,
  7 pin boxes, 3 two pins, 27 sliders) to the item master as active raw
  materials with zero stock. It matches existing items by specification,
  so running it again never duplicates. Inactive list items become active;
  archived ones are left alone. If no warehouse exists it creates one
  (MAIN) with one location; it never touches existing warehouses. No stock
  is created: stock only comes from posted receipts.
- #4.5 teeth are always Y-Cut. The list carries #4.5 Brass and #4.5
  Aluminium as Y-Cut, the setup corrects a #4.5 teeth item saved as Plain
  (SKU kept), and the order sheet sets Y-Cut for any #4.5 zipper line and
  the server rejects a #4.5 line saved with another type.
- The list also had #5 Bottom Shiny Silver missing; it is added.
- Teeth are kept in kg, every component in pieces. Items get an optional
  unit weight (grams per piece, migration `20261020T0459_product_unit_weight`);
  with it the stock shows in both pieces and kg.
- The Raw material stock page is the inventory table: item no, size,
  type, finish, variant, unit, unit weight, received, issued, current
  stock, pieces, kg, location and status, by category. Received = goods
  receipts + stock in; issued = material issued to production; returns
  are shown separately; current stock is the ledger's on-hand balance
  (10 000 received − 5 000 issued = 5 000). Finished products are left
  out unless "Show finished products" is ticked.
- Each item has a stock card: opening balance, every in / out with
  document, reference, location and user, running balance and closing
  balance for any dates, on screen and printed. The stock list prints too.

## D-045 Table text (2026-10-20)

- In every table, on screen and in print, a word is never cut in the
  middle: text wraps only between words (or after a dash in a code), and
  printed document columns grow to their longest word instead of
  breaking it. All table text is regular weight (500), headers and
  totals included. One rule in `app/globals.css` covers every table.

## D-046 Item categories and typed locations (2026-10-20)

- Items (item master) has category buttons, each with its item count,
  from the categories in use. The item form suggests existing categories
  and product types; a new one can still be typed.
- Receiving, issuing and returning take a typed location ("Shelf 3 Row
  2") instead of a pick list of pre-made locations. Existing locations
  are suggested; any other text becomes a location in AF7's warehouse
  (MAIN, else the first active one), matched by name or code, so the same
  name never makes two. An inactive location typed again is made active.
  The whole transaction is checked before a location is created, so a
  rejected transaction leaves nothing behind. Transfers still pick from
  existing locations.
- The stock list and stock card show the location's name as typed.

## D-047 Passing every step on the order page; AF7 packing details (2026-10-20)

- The order page no longer sends the user to other pages to carry on.
  At each step the action is right there:
  - QC: "Record QC" opens the inspection; it is approved in the Quality
    check list; "Complete Quality Check" closes the stage.
  - Packing: the packing list form (below); a draft can be passed or
    cancelled in the Packing list; "Complete Packing" closes the stage.
  - Dispatch: the shipment is made, then "Dispatch & make gate pass"
    dispatches it and makes its outward gate pass from it; "Mark
    delivered" records who received it; "Complete Delivered" closes it.
  - Invoice and payment: "Make invoice" (this order's shipments only),
    "Issue invoice" and "Record payment".
  The process bar's next-step links go to these sections of the order
  page. Stage rows offer "Complete <stage>" once nothing is left waiting.
- The packing form follows the AF7 packing list: date, PO #, order no.,
  then rows of description, size, pcs / meters / rolls, no. of bags /
  cartons, packed in, net and gross weight, with totals. Description and
  size come from the order line and can be changed. Migration
  `20261020T1047_packing_rows` adds description, size and bags to each
  packing row; a list's package count is its total bags / cartons.
- "Pass packing" saves and confirms in one transaction: the packing stage
  is recorded and the packed goods go into finished-goods stock at the
  typed location. "Save as draft" keeps it to pass later.
- Each packing list shows its history (made, passed, shipped, delivered,
  with who and when) on the Packing lists page, where it is printed.
- The documents keep the owner's website (www.afgroup.com.hk/AF7), not
  the one printed on the paper forms.

## D-048 Invoice first, one order number, no blockers (2026-10-20)

- The invoice is made first, by hand, and is the main entry (Invoices sits
  right under Dashboard). It is the order sheet with a rate on every line,
  sales tax 18% or a non sales tax invoice, and payment terms. Saving it
  makes the draft order and its draft invoice under one number. Approving
  the invoice confirms the order, which then shows in Orders, ready for
  production; cancelling the draft cancels the order. A draft is edited
  with its order sheet. The production copy of the order sheet prints
  without rates. Invoices are no longer made from shipments.
- Order numbers are AF7-<two-digit year>-<serial>: AF7-26-0001, 0002 ...
  One running serial that never restarts; only the year part follows the
  order date (AF7-26-0154 is followed in 2027 by AF7-27-0155). The invoice
  has the same number. Production for an order line is numbered after it
  (AF7-26-0001-1, -2). A number already taken is skipped, never reused.
- No blockers: any production stage can be started or completed at any
  time and in any order; each stage can take the whole order (never more).
  Check points are recorded with the stage and shown, but do not stop it.
  The tape weight is optional. Packing does not wait for QC. The process
  bar shows the next action, not a blocker; only a cancelled order is
  stopped. Kept safety rules: stock never goes below zero, a stage never
  processes more than the order, an order never ships more than ordered.
- Warehouses and shelves are gone from the screens (the page redirects to
  Raw material stock). Every location is typed by hand: receiving,
  issuing, packing, shipping, goods received and incoming QC.
- One packing list per order: all its products in one document under the
  order number (the order sheet, invoice and gate pass already are).
- `npm run clear-transactions` empties all transactions (orders, invoices,
  payments, production, QC, packing, dispatch, gate passes, stock,
  planning, purchasing, cash book and their accounting entries) after a
  verified backup and a typed CLEAR, in one transaction. Logins, roles,
  customers, items, suppliers, locations, settings, HR and payroll (with
  its accounting entries), the chart of accounts and the audit log stay.
  Number counters restart, so the first order is AF7-YY-0001.

## D-050 Part dispatch and shortfalls (2026-10-24)

- A confirmed packing list can be shipped in parts across shipments. A
  shipment line may take less than the list's packed quantity, never more
  than is left; open draft shipments hold their quantity so two drafts
  cannot promise the same units. The list becomes SHIPPED when fully taken.
- A shortfall (erp_shortfalls) records a quantity of an order that is left
  for later, with a reason. It is noted by hand, never created by itself,
  and blocks nothing.

## D-051 Gate pass is the delivery; part deliveries (2026-10-26)

- Passing an outward gate pass made for a dispatched shipment marks that
  shipment delivered (received by the party on the pass, with the guard's
  name in the delivery note). Marking delivered by hand still works.
- An order's delivery status comes from quantities: Dispatched, Part
  delivered (with what is left) and Delivered only when every ordered
  quantity is delivered. Orders list, order page and customer page show it.
- The order page lists per item ordered, dispatched, delivered and left
  (the shortfall). A reason can be noted; a later delivery of the same item
  settles open shortfalls oldest first. Nothing waits on a shortfall.

## D-052 Customer account and ledger (2026-10-26)

- Each customer has a page with their orders (with delivery), invoices,
  payments and ledger (khata), and a printable AF7 customer ledger for any
  period (earlier entries are brought forward).
- Old balance: what the customer owed before the ERP, with its date; the
  first ledger line. Changing it posts the difference to the general ledger
  (Accounts receivable against Owner's equity and opening balances). The
  clean-up script keeps it and its entries.
- Payments come in installments of any amount: for one invoice (never more
  than it owes) or on account (no invoice), against the old balance or the
  account as a whole. The ledger balance counts them all; receivables
  settle payments on account against the oldest dues first, so both agree.

## D-053 Location never required; no stock-by-location or completed-stage blockers (2026-10-26)

- A location is optional on every form (receive, issue, stock out, packing,
  shipment, goods received, incoming QC, reservation). Left blank, stock
  coming in goes to "General"; stock going out comes from where the item's
  stock is; an incoming inspection uses where the item is on quality hold.
  Inspections of a production order need no location at all.
- Taking stock out (stock out, material issue, dispatch, damage) tops up a
  short location from the item's other locations, the fullest first. Stock
  still cannot go below zero in all: when all locations together are short,
  nothing moves and the refusal says how much there is in all. Transfers
  still name both locations.
- A packed list ships from wherever it is kept; the shipment's own location
  is only for loose items. "Stored at another location" is gone.
- Pressing Complete on a stage, or the production order completing, no
  longer stops later work: the rest of a part delivery is still checked,
  packed, dispatched and delivered. Only a planned, held or cancelled order
  refuses work. The order page keeps Record QC / Make packing list /
  Dispatch while anything waits.

## D-054 Database on Neon (2026-10-29)

- Prisma Postgres's free plan blocked the database at its operations limit,
  so the data moved to Neon (free plan, no operations limit) with
  `npm run db:move`: backup first, empty target only, one transaction,
  every table's row count compared (86 tables, 2493 rows matched).
- The app uses `neon_DATABASE_URL` (set by Vercel's Neon store, connected
  with the prefix "neon_") before `DATABASE_URL`, so no password is copied
  between settings. Disconnecting the Neon store falls back to DATABASE_URL.
  The old Prisma database is kept, unchanged, as a fallback.

## D-055 Order costing report (2026-10-29)

- Each order has a costing report (order page → "Costing report"), laid
  out like the master costing sheet: per zipper gauge and end, the chain
  roll (tape) consumption, brass, wastage, recoverable brass scrap and every
  material's consumption and expense, then the total material cost, cost
  per piece, profit against the order value before GST, and the stock-out
  receipt. It is worked out from the order lines each time it is opened.
- Formulas follow the master sheet with the owner's answers: tape 90 m/kg
  (#4.5) and 75 m/kg (#5); wastage 0.04 kg under 1,000 m, 0.2 kg to
  2,000 m, then 0.1 kg per 1,000 m; dyeing and plating charged per meter
  (plating only on plated finishes); open end uses a pin box set, close end
  a bottom stop; brass scrap (wastage + open-end gap) recovered at 65%.
- Rates are a costing rate list (Orders → Costing rates), prefilled from the
  sheet's "just material" prices until saved; kept apart from the general
  settings. While being tried out the report is open to sales:view and the
  rates to sales:update; a confidential permission comes later.

## D-056 Glass theme (2026-10-29)

- The ERP uses a glassmorphism theme (app/glass-theme.css): frosted,
  see-through cards, top bar, process bar and dialogs over a soft AF7
  navy, sky, gold and violet gradient; the sidebar is navy glass.
- It is one stylesheet layered over the existing styles and scoped to the
  ERP shell, so the welcome page, login and every printed document stay as
  they were. Browsers without blur, and users who ask for less
  transparency, get solid white panels.

## D-057 Customers from the old Excel khata (2026-10-30)

- The real customers replace the dummy ones. Each customer's old khata
  (Customer_Ledger_Local-2026-AF-PAK.xlsx, one sheet per customer) is kept
  line by line in erp_customer_ledger_entries: date, P/I no., PO, DC,
  description, debit and credit. The customer's ledger shows these lines
  after the old balance and before ERP documents; a sheet row with no date
  takes the row above's date and says "date not in the sheet".
- Receivables count old debits as dues and old credits as payments on
  account (oldest first). The general ledger gets one CustomerOpening entry
  per customer for what the khata leaves owing (Dr AR / Cr Owner's equity;
  the reverse for an advance), so AR matches the khatas.
- npm run db:replace-customers -- --file=<import.json>: checks every
  customer's lines add up to the sheet's closing balance, backs up, asks
  for REPLACE, then in one transaction clears every transaction, removes
  every customer and their accounting entries, and adds the file's
  customers (codes CUS-001…). Users, items, suppliers, settings, HR and the
  chart of accounts are kept. A khata not in PKR (Hassan Sb, USD) is added
  as a customer without its lines.
- clear-transactions keeps the old khata, like the old balance.

## D-058 Stock from the inventory sheet (2026-11-06)

- The stock is replaced with the current balances in AF7's inventory
  workbook (Google Sheet, 29 tabs). Only each item's latest month counts;
  the month-by-month history stays in the sheet. Reference tabs (rates,
  per-piece weights, colours and chemicals bought, dyeing gas) carry no
  stock and are left out.
- Each item keeps its location (a new location is made for each place the
  sheet names; a blank place is General), unit weight and rate. Teeth use
  the raw material list's SKUs; stops, bottoms and sliders use the listed
  item when exactly one matches size, finish, model and logo. Pins and
  boxes, counted apart in the sheet, stay their own items. Units: pieces,
  kg, or metres for chain rolls.
- npm run db:import-inventory -- --file=<import.json>: backs up, asks for
  IMPORT, then in one transaction removes all stock (balances, movements,
  stock documents, reservations, batches), adds or updates the items and
  posts one opening Stock In document; every item's stock is checked
  against the file. Negative or unreadable balances in the sheet are not
  imported; the extraction lists them.

## D-059 Quick costing (2026-11-16)

- Orders → Quick costing: type a customer, reference, date and lines
  (item with gauge, size, finish, quantity, optional rate), press
  Calculate, then Print costing document. It is the same costing
  document as an order's costing report, titled QUICK COSTING.
- It only calculates with the costing rates (D-055): no order, invoice,
  stock movement or accounting entry is made, and nothing is saved. The
  document goes to the print view through this browser tab only.
- 2-way zippers: an item named "2 Way" / "Two Way" (e.g. "#5 Metal Zipper
  2 Way Open End") is costed as a 2-way open end, in its own section: a
  two-way pin box set (Costing rates, default 2.0969 PKR from the
  inventory sheet's "Two Way Pins Set") instead of the pin box set, 2
  sliders/pullers per piece, and the open-end gap brass recovered as
  scrap. Order costing reports use the same rule. Rates saved before
  this get the default 2-way rate until changed.

## D-060 Costing history and invoice costing (2026-11-18)

- Orders → Costing history keeps every saved costing (QC-YYYY-NNNNNN):
  quick costings saved with "Save to history & print", and one costing
  per invoice. Each keeps the costing as calculated, so it prints the
  same later even if the rates change. Search by customer, invoice or
  number, filter by type and dates, with totals of value, material cost
  and profit. Quick costings can be deleted; invoice costings stay, and
  saving an invoice again replaces its costing under the same number.
  Still never an order, invoice, stock or accounting entry.
- Rules for invoice lines: aluminium zippers use ready-made aluminium
  chain at a rate per meter (Costing rates, default 61 PKR from the
  inventory sheet) in place of tape and brass; "with customer slider /
  puller" or "without slider" has no slider cost; the customer's chain
  roll ("Use AF Pin Box and Stopper", "chain roll from customer") has no
  chain cost; chain rolls sold by the meter or roll are chain only; a
  chain roll "for plating" is a plating job (plating per meter only);
  tape, loose sliders and pins are not costed, their value shown apart
  from the profit.

## D-061 No dyeing or plating cost; recalculating costings (2026-11-23)

- Dyeing and plating are not charged: the default rates are 0 and a
  costing leaves both items off while their rate is 0 (a chain roll "for
  plating" then costs nothing). They can be set again in Costing rates.
- Costing history → "Recalculate with current rates" re-costs every saved
  invoice costing from the lines it keeps, with the current Costing
  rates, in batches; numbers, dates and customers stay. Use it after
  changing a rate (e.g. aluminium chain per meter).

## D-062 Server next to the database (2026-12-14)

- The app's server functions run in Vercel's Singapore region (sin1,
  vercel.json), where the Neon database is (ap-southeast-1). Before, they
  ran in the US (iad1) and every database call crossed the world.

## D-063 Passwords and users locked (2026-12-14)

- Nobody changes or resets a password and nobody deletes a user in the
  ERP, not even an administrator (lib/auth/accountPolicy.js,
  ACCOUNTS_LOCKED). The server refuses it (ACCOUNTS_LOCKED); the Profile
  page and Administration → Users no longer offer it.
- Passwords are set only from the owner's PC: npm run db:set-accounts
  with an accounts file kept on that PC. Creating a user, editing names
  and roles, and disabling or enabling a user still work.
- Deleting logins is done only from the owner's PC: npm run
  db:delete-users -- --disabled (every disabled user), --match="text" or
  --emails=a,b; it lists them, backs up, asks for DELETE, and deletes in
  one transaction, never leaving no active administrator.

## D-064 Monthly order summary (2026-12-15)

- Orders → Monthly summary shows, for each month of a chosen year: orders
  (count, customers, pieces, value before GST; cancelled left out),
  approved invoices and their amount, deliveries and pieces delivered,
  payments received, and the costing history's value, material cost,
  profit and margin (costings without prices left out). A total row adds
  up the year.
- Print gives the same on the AF7 document (two sections plus
  signatures). It reads only; nothing is written.
- Months are by the document's own date: order date, invoice date,
  delivery date (Pakistan time), receipt date, costing date.

## D-065 Aluminium chain rolls costed from tape (2026-12-15)

- Owner: the loss lines are chain/tape rolls; cost them with tape rates,
  not the zipper's ready-made chain rate (61/m).
- An aluminium chain roll (by meter, roll or piece) now costs tape kg
  (meters / tape meters per kg x tape price) plus aluminium teeth kg
  (meters x grams per meter / 1000 x teeth price). "Plain" or "common"
  teeth use the plain price (1355/kg); others Y-cut (1580/kg), both from
  the inventory sheet. Aluminium zippers keep the 61/m chain rate.
- Teeth grams per meter defaults (#5 13.24 g, #4.5 8.54 g) are estimates
  from the brass weights scaled by density (aluminium 2.70 / brass 8.50);
  replace them in Costing rates once a meter is weighed.
- Rates saved before this get the defaults. Press "Recalculate with
  current rates" in Costing history to update saved invoice costings.

## D-066 Fewer zero-cost lines (2026-12-15)

- A zipper that names its chain ("with Customer Chain Roll", "(Use AF
  Chain Roll and Stopper)", "Chain Roll From Customer") is a zipper, not
  a chain roll sold: it gets its pin box / bottom stop, top stops,
  sliders and packing.
- A known gauge at the start of the name without "#" ("4.5 YG Auto Gap
  Chain Roll") is read; a length ("5 Mtr Chain Roll") is not a gauge.
- A chain roll counted in pieces with no size is a count of rolls.
- Tape sold alone by KG (or meters) costs tape kg x tape price; pins sold
  alone cost the (two-way) pin box set rate (#5 when no gauge is named).
- Sliders sold alone (SS, logo, DA, man sliders) stay not costed: there
  is no slider buy price. Plating jobs cost 0 while plating is 0.

## D-067 Invoice download as Excel (2026-12-15)

- Finance → Invoices has an "Excel" link in front of each invoice, and
  the invoice page a "Download Excel" button. The .xlsx holds what the
  printed invoice holds: company, invoice/due dates, customer (address,
  NTN, STRN, PO), order and challan numbers, every line (finish, tape
  colour, size, unit, quantity, rate, amount, GST %, GST, total), the
  totals, payments to date and bank details; a "Payments" sheet lists
  posted receipts. Numbers are real numbers, not text.
- Same permission as reading the invoice (finance:view). Uses exceljs.

## D-068 Costing history as Excel (2026-12-15)

- Costing history has "Download Excel" (top): every costing matching the
  page's filters (search, type, from/to; all pages, not only page 1).
  Sheet "Costing history": a row per costing (no., date, type, invoice,
  customer, pieces, value, material cost, profit, margin, not-costed
  value) with a formula total row and filters; sheet "Cost items": every
  cost item of every costing (section, item, unit, required, wastage,
  rate, expense, per piece; brass scrap as a minus line).
- Each costing has an "Excel" link: sheets Costing (summary), Lines
  sold, Consumption (meters, rolls, tape kg, brass kg), Cost items with
  section and total material cost, and Not costed (with the reason).
- Costings without prices leave material cost and profit empty, as on
  the page. Permission sales:view, like the page.

## D-069 Monthly summary as Excel (2026-12-15)

- Orders → Monthly summary has "Download Excel" for the chosen year: a
  row per month (orders, customers, pieces, order value before and with
  GST, invoices, invoiced, deliveries, pieces delivered, received,
  costings, costed value, material cost, profit, margin) and a total row
  with formulas (customers are not added across months). sales:view.

## D-070 Costing Excel as proper tables (2026-12-15)

- Owner: "excel proper tables ban k ayen costing k". Every block in the
  costing workbooks is a real Excel table (filter buttons, banded rows,
  totals row with SUBTOTAL formulas) and is also painted on the cells
  (dark header, borders, stripes, shaded TOTAL) so it looks the same in
  Excel, WPS, LibreOffice and Google Sheets. Losses show red.
- One costing: sheet "Costing" has the Summary table, then one titled
  cost table per section (as on the printed costing) and the total
  material cost; "Lines sold", "Consumption" (a table per section) and
  "Not costed" are tables too. The separate "Cost items" sheet of a
  single costing is folded into "Costing".
- Sheets print landscape A4, one page wide.

## D-071 Costing Excel in the Master Sheet layout (2026-12-15)

- Owner: the costing Excel should look like Master Sheet-Costing.xlsx,
  without its side notes; navy instead of yellow; tables perfectly lined
  up. One costing's Excel ("Costing" sheet) has, per costing: Order
  Details; then per section (gauge and end, navy bar): Just Material Unit
  Price, Chain Roll Consumption (SR#, qty, size, size + margin, CM,
  meters, rolls, tape kg, navy TOTAL row), Brass Calculation Per Piece
  and Complete Order, Wastage, Brass Scrap Recoverable, Material
  Requirement & Consumption (with totals), Total Material Cost Against
  Order and the Stock-Out Receipt; then Order Value & Profit and the
  lines not costed. A "Lines sold" sheet follows.
- Every block spans the same columns A–H (narrow blocks merge cells), so
  all tables line up; totals are SUM formulas with the engine's values.
- Costing history "Download Excel" adds an "All costings" sheet: every
  costing of the filtered list (e.g. a date range) one after another in
  this layout, a page break between costings, after the summary sheet.

## D-072 Monthly summary: "Sale value" (2026-12-15)

- Owner: the "Costed value" column is called "Sale value" on the
  Monthly summary page, its printout and its Excel (the value, before
  GST, of the sales in the costing history). Only the label changes.

## D-073 Delivery date on the order sheet (2026-12-16)

- The order form already had "Required delivery date" (saved on the
  order). The printed ORDER SHEET now shows it under Invoice no. and
  Dated ("Delivery date"; a blank line to write on when none is set),
  and the Sales orders list shows it under the order date.

## D-074 Edit before print (2026-12-16)

- Every printable document (invoice, order sheet, gate pass, packing
  list, delivery challan, costing, receipts, credit notes, purchase
  orders, payroll, stock slips, job cards, monthly summary...) has an
  "✎ Edit before print" button (bottom right, from the print layout).
  It makes the document editable in the browser: any text, number or
  date can be changed for that printout, then "Print".
- Nothing is saved: the record stays as it is (issued invoices are still
  never edited), "Undo changes" or a reload brings the saved document
  back, and totals do not recalculate when a number is changed. The
  button, the note and the dashed edit border never print.

## D-075 Bank code and branch code (2026-12-16)

- Administration → Settings → Company profile → Bank / payment details
  has "Bank code" and "Branch code". When filled in they print with the
  bank details on the invoice (both layouts) and appear in the invoice
  Excel; when empty nothing changes on the documents. Profiles saved
  before this read them as empty.

## D-076 SWIFT code removed (2026-12-16)

- Owner: "swiftcode hata do". The SWIFT code field is gone from the
  company profile (settings form and schema) and from the invoice's
  bank details. A value saved earlier is simply dropped on the next read.

## D-077 Delivery challan removed (2026-12-16)

- Owner: "remove delivery chalan". The printable delivery challan
  (/print/shipments/[id]) and its "Print delivery challan" button on the
  shipment page are gone, and the "Delivery challan" line is no longer on
  the invoice print or the invoice Excel. Shipments themselves (dispatch,
  delivery, gate pass, invoicing) work as before; the gate pass is the
  document that goes with the goods.

## D-078 Mid Nov to Mid Dec invoice costings (2026-12-16)

- 39 invoices / proformas from Mid_Nov_to_Mid_Dec_Invoices.zip (327
  lines) were costed and saved to the live Costing history as
  QC-2026-000288 … QC-2026-000326, through the one-time token route
  (removed again; token disabled). Every invoice's line total matched its
  own Total row.
- Fixes made while reading: AF-26-1183 dated 18-Jun on the file, saved
  as 18-Nov (between AF-26-1182 16-Nov and AF-26-1184 19-Nov);
  AF-26-1196 "12/02/2026" read as 2-Dec (and it is priced in USD, so
  "no prices"); AF-26-1202 (a copy of AF-26-1205) has no item name, taken
  from AF-26-1205, and its 14 unpriced leftover rows (2,304 pcs) are not
  billed and were left out; ALU-26-797's unlabelled total row is not a
  line. Each fix is written as a note on that costing.
- ALU-26-795, 797 and 798 Rev carry Aug/Oct dates on the files and are
  saved with those dates.

## D-079 Injection moulding: a separate section (2026-12-16)

- Owner: injection moulding is a different business with a different
  process; keep it apart from zippers, record it now, adjust it later.
  Menu: Injection moulding → Moulding orders, New moulding order,
  Moulding products, Moulding inventory.
- Own tables (erp_moulding_items, erp_moulding_stock_movements,
  erp_moulding_orders, erp_moulding_order_lines; migration
  20261216T1248_injection_moulding, additive only). Nothing touches the
  zipper products, stock, production, invoices or customer ledger;
  customers are the shared customer list.
- Items: products (tipping, wax tagstring …) and raw material (granules,
  masterbatch, string, wax …): code, name, category, colour, size, unit,
  rate, minimum stock and a small picture.
- Inventory: receive, issue and count per item; every change is kept as a
  movement with the balance after it; stock never goes below zero.
- Orders are numbered INJ-YY-NNNN. Order sheet columns: Sr#, Product,
  Image (the item's picture), Colour, Size, Unit, Quantity; the rate is
  only for the invoice. Draft orders can be edited; confirm and cancel
  (with a reason) need sales:approve.
- Printouts: ORDER SHEET (no rates) and the invoice in the AF7 layout with
  the same columns plus Rate and Amount, GST 18% or non sales tax. The
  invoice is a printout of the moulding order: not posted to receivables
  or the ledger yet.
- Process: MOULDING_STAGES in config/moulding.js is a placeholder (Order
  received, Production, Quality check, Packing, Delivered) until the owner
  confirms the moulding process; an order stores only its stage key.
- Permissions reuse the existing ones: products:* for items, inventory:*
  for stock (counts need inventory:adjust), sales:* for orders.
- Live: run `npm run go-live` on the PC to add the tables; until then the
  moulding pages show an error and the zipper ERP works as before.

## D-080 Costing rates by month; recalculation never stops on one costing (2026-12-17)

- Owner: recalculating in Costing history was breaking; and rates should
  be settable for a month.
- Cause: recalculation re-checked every saved costing with the strict
  import rules, so one costing with data outside them (a note over 300
  characters, a quantity saved as text, an empty line — e.g. the D-078
  costings) failed the whole run with "An unexpected error occurred".
  Saved costings are now read forgivingly (text numbers, long notes and
  empty lines accepted); a costing that still cannot be read is listed as
  skipped and the rest carry on.
- Costing rates: "Rates for" General (all months) or One month (YYYY-MM),
  kept as "costing.rates.YYYY-MM". A costing dated in a month with its
  own rates uses them (quick costing, invoice costing, order costing,
  recalculation); other months use the general rates. A month's own rates
  can be removed again.
- Costing history: a Month filter (sets From/To to that month).
  Recalculate works on the From/To range shown (all dates when empty),
  each costing with its own month's rates.

## D-081 Separate bank account for non sales tax invoices (2026-12-17)

- Owner: the sales tax invoices and the non sales tax invoices are paid
  into different accounts.
- Settings → Company profile has a second group, "Bank / payment details
  (non sales tax invoice)" (bank name, account name, account no., IBAN,
  bank code, branch code, branch / address).
- Non sales tax invoices (printed invoice, moulding invoice, invoice
  Excel) print that account; sales tax invoices keep the first one.
  While the non sales tax group is empty, non sales tax invoices print
  the sales tax account as before. The two are never mixed field by field.

## D-082 Stock-out receipt on the order sheet, with tick boxes (2026-12-17)

- Owner: add the costing's "Stock-out receipt · inventory issued to
  production" table under the order sheet, with a check box at the end of
  every row.
- The printed order sheet (section 2) lists the material the store issues
  for the order (tape, brass, bottom stops, pin boxes, sliders, top stops
  …), worked out from the order's costing with the current rates; item
  code, rack location and remarks are left blank to fill in by hand.
- Each row ends in an "Issued" box: tick it on screen before printing, or
  leave it empty to tick by hand. Ticks are not saved.
- If the costing cannot be worked out (e.g. no gauge in the item names),
  the order sheet prints as before, without the table. The costing
  document keeps its own stock-out receipt without boxes.

## D-083 Costing date editable in Costing history (2026-12-17)

- Owner: the date of a saved costing can be changed.
- Costing history: "Edit" beside each date (sales:update) opens a date
  box; Save or Enter keeps it, Cancel or Esc leaves it. The printout,
  Excel and month filters follow the new date; the change is audited
  with the old date.
- An invoice costing moved into another month is costed again with that
  month's rates (D-080). A quick costing keeps its numbers.

## D-084 Customer PO no. on the order sheet (2026-12-18)

- Owner: show the PO number on the order sheet.
- The printed order sheet's header now reads Invoice no., PO no. (the
  order's customer PO; "—" when none), Dated, Delivery date. It still
  shows no customer name and no prices.

## D-085 Order sheet always prints on one page (2026-12-19)

- Owner: the order sheet must print on a single page, never spill onto a
  second.
- Af7Page takes `onePage`; the order sheet uses it. In print its rows are
  a little tighter, and OnePageFit measures the sheet as printed and, when
  it is taller than an A4 page, scales the whole sheet down (CSS zoom) just
  enough to fit, with a little spare room that grows as the scale shrinks
  (Chrome rounds lines and borders up when printing small). Measured again
  when the costing arrives and right before printing.
- A sheet that fits keeps its full height (band at the foot); a shrunk one
  ends after its signatures. Checked by printing 3 to 80 order lines with
  the full stock-out receipt: always 1 page; very long orders print small.

## D-086 Invoice headers: no repeated NTN / STRN or date (2026-12-19)

- Owner: what the invoice already shows below should not be repeated in
  the header; NTN / STRN is in the invoice details, remove it from the top.
- Sales tax, non sales tax and injection moulding invoices no longer print
  the company's "NTN / STRN" under the address in the header. The sales tax
  invoice keeps it as "NTN #" in Invoice details.
- The sales tax and moulding invoices' header shows only the invoice no.;
  the date is in Invoice details. The non sales tax invoice, which has no
  details block, keeps INV # and Dated in its header.
- Other AF7 documents (gate pass, packing list, order sheet …) keep the
  NTN / STRN line.

### D-085 / D-086 follow-up (2026-12-19)

- Invoices (sales tax, non sales tax, injection moulding) also print on one
  page (`onePage`): a 2-line sales tax invoice had its bank details pushed
  to a second page.
- OnePageFit now lays the page out exactly as print does (the zoom, the
  printed width divided by the zoom), measures 4% narrower than printed so
  a line that only just fits on screen wraps in the measure too, and reads
  the browser's zoom reporting from a probe. Checked by printing order
  sheets of 3–80 lines and invoices of 2–30 lines: always one page, filled
  to about 86–93% of it.
- Invoice details "NTN #" shows the company NTN from Settings when the
  invoice has none of its own (it never had one, so with the header line
  gone it printed blank).

## D-087 Every invoice is PKR; sliders sold alone get a buy price (2026-12-19)

- Owner: "nothing is in dollars, treat them as PKR". The one sheet read as
  dollars (AF-26-1145, Agility) only had "Unit Price (USD)" in its heading
  (Rs 220 a zipper, 18% GST). Invoice costings now always take the amounts
  as PKR; recalculation drops the old "Prices are in US dollars" note, so
  AF-26-1145 gets its Rs 217,360 value back. (AF-26-1196 saved no amounts:
  it stays "no prices".)
- Costing rates, per gauge: "Slider sold alone per pc (buy price)". Loose
  SS / logo / DA / man sliders are costed at it; while it is 0 they stay
  not costed, as before (D-066). Checked against the Aug–Nov invoices:
  ZIP-26-498, 501, 462, 405, 400, 430, AF-26-1147, 1142 are slider-only.
- Plating jobs on the customer's chain stay as the owner set them
  (2026-11-23): plating is not charged until "Plating per meter" is set,
  so they show their full value as profit.

## D-088 New shipment: shortfall instead of loose stock (2026-12-19)

- Owner: take the "Loose stock to ship" concept out of the shipment and put
  the shortfall there instead.
- The New shipment window ships confirmed packing lists only: no loose
  quantities and no "Ship from (loose items)" location (packed lists leave
  from where they are kept). Unpacked goods are packed first.
- Each item shows its Shortfall: Remaining less what the chosen packing
  lists ship now, with what is already noted (open shortfalls). With a
  reason chosen (Production short, Material short, QC rejected, Customer
  request, Other) the shortfall beyond what is noted is recorded on the
  order when the draft is created ("Left after this shipment"); "Don't note"
  only shows it. A later delivery of the item settles it (D-050/D-051).
- Noting needs sales:update; if it fails the shipment still stands and the
  window says which items were not noted. The server still accepts loose
  lines (old drafts, API); only the window no longer offers them.

## D-089 Gate pass: one heading per type, driver details printed; no NTN under the address (2026-12-19)

- **Gate pass print:** an inward pass prints "INWARD GATE PASS", an outward pass "OUTWARD GATE PASS" with returnable / non-returnable underneath. The old "INWARD / OUTWARD" heading with two ticks is gone. Party label reads "Received from" (inward) or "Sent to" (outward). Inward signatures are Prepared by / Received by (store) / Authorized / Delivered by (driver).
- **Driver details:** Document information now shows Vehicle number, Driver / carrier and, for a pass made from a shipment, the shipment's driver phone and transporter. The pass's own entry wins over the shipment's. The form field is now "Driver name & phone" (no new column, so no migration).
- **List:** the type filter adds "Inward only" and "Outward (both)"; each row shows an IN/OUT badge and the driver under the vehicle.
- **NTN / STRN:** no longer printed under the company address on any document (Af7Page default, purchase order, credit note, invoice Excel header). Invoices keep "NTN #" in their details; the Excel puts it in the field list.

## D-090 Invoice archive, Aug–Dec 2026 (2026-12-21)

- Owner: "add all the invoices to the system", August to December, PIs
  marked as PI. The owner did not choose whether they should change
  customer balances; the khata imported from Excel already carries the
  company's sales, so they are recorded as an ARCHIVE: Finance → Invoices
  → Invoice archive (Aug–Dec). A record only: not ERP invoices, never in
  customer balances, the khata, receivables or the ledger.
- Tables erp_invoice_archive and erp_invoice_archive_lines (migration
  20261221T0702_invoice_archive, additive). Each document keeps what is
  written on it: number, type (sales tax invoice, non sales tax,
  proforma, order sheet), date, currency, consignee details, PO, lines
  (description, tape colour, finish, size, unit, quantity, rate, amount)
  and the before-GST, GST and total figures. A customer is linked when
  the name matches one; the name can be set or corrected on the list.
- 183 documents (Aug_to_Nov_Invoices.zip: 144, Mid_Nov_to_Mid_Dec: 39),
  1,021 lines; every document's lines add up to its own Total row.
  Reading fixes, kept as notes on the document: dates 2026-12-08 on
  ZIP-26-412 (12-Aug), 2026-06-18 on AF-26-1183 (18-Nov) and 12/02/2026 on
  AF-26-1196 (2-Dec); item names missing on AF-26-1157 A (from 1157 B) and
  AF-26-1202 (from 1205); size-breakdown rows without a price are not
  billed lines; a charge with no quantity (courier on ZIP-26-400) is one
  lot. Six documents have no customer name on them.
- Printed in the AF7 layout with the document's own title; the archive
  notes show on screen only.


## D-091 Live migrations applied from the server (2026-12-21)

- Owner: "khud migration run ko live karo" (the laptop has no go-live
  set-up yet). A one-time token route applies the two pending migrations
  (20261216T1248_injection_moulding, 20261221T0702_invoice_archive) the
  way `prisma db migrate` does: one transaction under Prisma's marker lock;
  each operation's prechecks, SQL and postchecks from ops.json; then the
  destination contract, a ledger row and the marker moved from "from" to
  "to" only if it still reads "from". Any failure rolls everything back.
- Tested on a copy at the live state (costing_history): afterwards
  `prisma db migrate` finds nothing to apply and `prisma db verify`
  reports the marker and schema match; a failing precheck leaves the
  database untouched. Later go-live runs see these migrations as applied.
- The route and its token are removed / disabled once done.
- Done 2026-12-21: both migrations applied on live (marker now 26a7c610…;
  a second call reported "already up to date"), then the 183 archive
  documents loaded (90 linked to a customer by name). The one-time routes
  were removed and the token disabled. The code stays in git history.


## D-092 Old khata matched to the invoices and linked to the archive (2026-12-21)

- Owner: "ledger ko invoice ke according karo aur archive se nikal kar
  system ka hissa banao" (Customer_Ledger_Local-2026-AF-PAK.xlsx against
  the 183 archived documents of D-090). Answers: where the khata amount
  differs from the document, the document's amount wins; of the documents
  not in the khata only Lazianda's five sales tax invoices are added
  (AF-26-1183, 1184, 1185, 1186, 1190); the documents show under Invoices
  ("Before the ERP") and khata lines link to them. No ERP orders or
  invoices are made for them.
- Kept from the khata: order sheets (AF-26-1165, AF-26-1152, ZIP-26-399)
  and the two lines whose document is another customer's (Blue Stich
  AF-26-1177, Atailor Sons ALU-26-795). Designtex AF-26-1157 is two lines
  (A and B). Lines with no amount take the document's total.
- `syncKhata` (server/finance/khata-sync.ts) runs in one transaction per
  listed customer: opening balance, old khata lines replaced, the
  CustomerOpening journal entry re-made at the new balance (Dr receivable /
  Cr owner's equity, as D-057), archived documents linked to the
  customer. Customers not in the file, ERP invoices, receipts and credit
  notes are not touched. A dry run returns the before/after report and
  rolls back. Applied by a one-time token route, removed afterwards.
- Archive fix: AF-26-1161, 1166, 1145, 1158 and 1196 were loaded with the
  "amount without tax" column as the total; their totals are corrected,
  and every archived document is PKR.
- Customer ledger: an old khata line whose reference is an archived
  document links to its print.
- Done 2026-12-21 on live: 97 customers, 1,640 khata lines, 4 customers
  added, 176 of 183 archived documents linked; receivables in the khata
  2,12,41,631 → 2,89,13,461 (ERP invoices come on top). File names matched
  to the ERP's: "The Uniworth" → Uniworth Apparel (Private) Limited,
  "Lazianda" → Lazienda Denim, "Leather Field" → Leather Fiel Pvt Ltd.
  Khata lines already issued in the ERP were left out so nothing counts
  twice: Uniworth AF7-26-003 (ERP AF7-26-0003) and AR Jadoon INJ-25-043
  (ERP AF7-26-0008, owner confirmed). Dates written as text were read as
  day-month-year; a line with only a month takes the previous line's date
  and is marked "date missing". A second dry run changed nothing. The
  route was removed and the token disabled.


## D-093 Stock in the pattern of AF7's stock report (2026-12-22)

- Owner: "Stock_Report_as_on_30-11-2026.xlsx add this stock in the
  inventory … isi pattern me hona chahiye". The report has sliders (4.5 YG,
  stainless steel, 3 # / 5 # sliders and pullers), 4.5 and 5 top & bottom,
  5 pin boxes, two-way pin boxes, chain rolls (long and auto gap) and the
  4.5 and 5 tape libraries: 1,149 rows, 1,004 with stock.
- Every row is an item with the report's own SKU code (500001, 1051, B-1,
  C-201 …), its section as the item's description, and its logo, colour,
  material, pieces per kg (kept as the piece weight), roll length and
  Roll / CM, book page and specific shade. Units: pieces, metres for chain
  rolls, kg for tape. Rates: per piece; where the report rates a row per kg
  (top stops, bottoms) the rate is turned into a per-piece rate with its
  pieces per kg, so amounts match the report. Placement is the location
  (General when blank).
- The stock of the covered categories (Sliders, Top Stops, Bottom, Pin Box,
  Two Pins, Chain Roll, Tape) becomes the report's closing balance: one
  Stock In for increases, one Stock Adjustment for decreases. Items of
  those categories not in the report (the 06-11 sheet's) are left with no
  stock and archived; they had no orders or BOMs. Teeth, thread, tag string,
  tipping, injection material and finished goods are not touched. Two
  negative closings (500027 −238 pcs, 500087 −29 pcs) are loaded as 0.
- Inventory → Stock report shows the stock section by section in the
  report's columns with a grand total per section; Download Excel gives the
  same layout (one sheet for sliders to chain rolls, one per tape library).
- The raw material page counts an archived AF7 list item as present, as
  adding the list already did, so it does not offer to re-add them.
- Loaded by a one-time token route (dry run first), removed afterwards.
- Done 2026-12-22 on live: 1,149 items added (1,004 with stock: 4,600,496
  pieces, 11,956.23 m chain roll, 1,500.65 kg tape) by SIN-2026-000002;
  the 06-11 sheet's 252 items of these categories archived, their stock
  (229 balances) taken out by ADJ-2026-000001. A second dry run changed
  nothing. The routes were removed and the token disabled.


## D-094 Security upgrade and hardening (2026-12-22)

- Owner: "next js security upgrade karo aur application non hackable
  bnao". Next.js 16.4.0 had critical advisories, among them unauthenticated
  remote code execution (image optimisation with SVG; `use cache`
  functions) and a Server Actions denial of service: upgraded to 16.5.3
  (eslint-config-next with it). zod to 4.6.7 (memory exhaustion).
- Transitive packages with advisories are pinned to fixed releases of the
  same major version (package.json "overrides"): unzipper and uuid (under
  exceljs), lodash, hono, @hono/node-server, valibot, cross-spawn, vite,
  undici, ws, semver, fast-xml-parser. Prisma stays exactly on
  8.0.0-rc.21 / orm-postgres 8.0.0-rc.16: `npm audit fix` would move it to a
  dev build. What npm audit still lists (tar, glob, minimatch,
  @hono/node-server 1.x, @prisma/dev, composer) is inside the Prisma CLI's
  own tooling, used only to plan and run migrations, never by the deployed
  app.
- exceljs is loaded with Node's require (serverExternalPackages): unzipper
  0.12.5 mentions the optional @aws-sdk/client-s3, which must not be bundled.
- Every response carries security headers: a content security policy (only
  the ERP's own scripts, styles, fonts and images; no framing by other
  sites; forms post only to the ERP), HSTS, nosniff, X-Frame-Options DENY,
  Referrer-Policy, Permissions-Policy (no camera, microphone, location,
  payment, USB) and Cross-Origin-Opener-Policy. The X-Powered-By header is
  off. API answers are Cache-Control: no-store.
- proxy.js refuses any API POST / PUT / PATCH / DELETE that a browser sends
  from another site (Origin or Sec-Fetch-Site), with 403, before it reaches
  a route: a page elsewhere cannot act with a signed-in user's session.
- Already in place and checked: every API route needs a session and its
  permission; the session cookie is httpOnly, SameSite=Lax and Secure;
  passwords are scrypt hashes; failed logins are rate-limited per email and
  IP across instances; passwords cannot be changed in the ERP (D-063);
  uploads are type- and content-checked, 5 MB at most, and served with
  nosniff; unexpected errors return a generic message (details only in the
  server log); one-time admin routes are removed and their token disabled.


## D-095 Aluminium zipper rates in their own section (2026-12-22)

- Owner: "costing rates me for allumunium zipper alahida portion bnao".
  Costing rates has an "Aluminium zipper" section: aluminium teeth Y-cut
  and plain per kg (chain rolls), aluminium packing per piece, and per
  gauge: ready-made chain per meter, teeth grams per meter (chain rolls),
  bottom stop, pin box set, 2-way pin box set, top stop (×2), puller /
  slider, and slider sold alone. The brass table is now "Per zipper gauge
  (metal / brass)" and no longer has the aluminium rows.
- A line with "Aluminium" / "Aluminum" in its name is costed with these
  rates: zippers (chain, stops, pin box, puller, packing), aluminium chain
  rolls (teeth grams), and aluminium pins or sliders sold alone. Brass
  zippers are not changed. An aluminium gauge must also be in the brass
  table: the cut margin and roll length come from there.
- Rates saved before this (general and monthly) have no aluminium section:
  it starts from the brass zipper's part prices and packing with the old
  aluminium chain (61/m) and teeth rates, so no costing changes until new
  aluminium rates are saved. Saved costings change only when recalculated.


## D-096 Stock report one section at a time (2026-12-22)

- Owner: "jese raw material stock me categories hain wese har aik me bna
  do page by page, lamba kam hai". The stock report shows one section at a
  time, picked with tabs as on Raw material stock (each tab shows how many
  of its items are in stock); the first section opens first. Rows come 50
  to a page with Previous / Next. Search and "Only items in stock" work
  within the section. The grand total row is still the whole section's;
  Download Excel still gives every section.


## D-097 Costing rates filled from the inventory (2026-12-22)

- Owner: "costing rates agar inventory se liye jayen" → "Button bana do".
  Costing rates has "Fill from inventory": it puts the stock items' prices
  into the form; nothing changes until the owner presses Save (general or
  the month's rates), so saved costings keep their rates until
  recalculated.
- Per gauge (item size) the average price of active items, weighted by
  stock on hand (a plain average when none is in stock): Tape → tape price
  per kg; Top Stops → top stop; Bottom → bottom stop; Sliders → puller /
  slider; Pin Box box + pin → pin box set (and the 2-way set). Items named
  or made of aluminium fill the aluminium zipper's rates (D-095), the rest
  the gauge's metal / brass rates. Unpriced items are left out; a rate
  with no priced item is left as it was. The form lists each rate filled:
  gauge, was, from inventory, items averaged.
- Not in the inventory and so not filled: brass per kg, packing, wastage,
  chain, dyeing, plating; pin boxes, chain rolls and 5 # tape have no
  price in the 30-11-2026 stock report.


## D-098 First in, first out (2026-12-22)

- Owner: "first in first out apply karo is py rule" (on the costing rates
  taken from the inventory, D-097).
- Every stock movement that brings stock in keeps its price per unit
  (erp_stock_movements."unitCost", migration
  20261222T1520_stock_movement_unit_cost): a purchase receipt takes the
  purchase order's price after discount, before tax; Receive material and
  Stock In have a "Rate per unit" field; left empty, and on returns,
  counts and adjustments that add stock, the item's rate of that day is
  kept, so a later change to the item's rate does not reprice stock
  already in. The 30-11-2026 stock report's lines keep the report's rates.
- FIFO (server/inventory/fifo.ts): per item, across locations, the lines
  that bring stock in are layers in the order they came; every line that
  takes stock out (issue, dispatch, stock out, damage, adjustment, count)
  uses up the oldest layers first. Transfers between locations move no
  stock in or out and are left out; reservations and quality holds do not
  change the stock. What is left is the stock by age: the oldest layer's
  price is the FIFO rate (what the next issue costs) and the layers
  together are the FIFO value.
- Costing rates' "Fill from inventory" (D-097) takes each item's FIFO rate
  (its rate when nothing is in stock). The stock report's Unit Price is the
  FIFO rate and its Amount the FIFO value of what is left.
- Applied on live by the one-time migration route (D-091's applier, back
  for this migration), which in the same transaction gives every line that
  brought stock in so far the item's rate; removed afterwards.
- Done 2026-12-23 on live: the migration applied (marker 2d816170…), 728
  lines that brought stock in priced at their item's rate; a second call
  reported "already up to date". The route was removed and the token
  disabled; the applier stays in git history.


## D-099 Costing check: fixes (2026-12-23)

- Owner: "costing me check karo koi error ya improvement". Found and fixed:
  - Order costing ignored the order line's unit: a chain roll ordered in
    Mtr or a zipper in dozens was costed as that many pieces. The line's
    unit is now used; Dozen (×12) and Gross (×144) are counted in pieces;
    a zipper or chain roll in kg is not costed (shown with the reason).
  - Nylon, plastic (Vislon) and invisible zippers were costed as brass
    metal zippers (tape + brass teeth). They are now listed as not costed:
    the rates cover metal (brass) and aluminium zippers only.
  - "Almunium" / "Alumunium" / "Alu" (spellings in AF7's sheets) were
    costed as brass: they count as aluminium now.
  - "O/E", "OE" and "Separating" were costed as close end: they are open
    end now.
  - The order line's teeth type ("Aluminium") and slider ("Customer
    slider", "None", "Without") count as if written in the item name.
  - A line that could not be costed still counted its sale value as
    revenue, so profit and margin came out too high on orders and quick
    costings (invoice costings already left it out). Its value is now left
    out of the revenue the profit is worked on, and the costing document
    says how much was left out.
- Saved costings change only when recalculated (Costing history →
  Recalculate).


## D-100 One invoices list, in sequence (2026-12-23)

- Owner: "invoices before erp ko khatam karo aur sequence k sath rakho no
  matter when erp came". Finance → Invoices lists every invoice in one
  sequence, newest date first (then number): those made in the ERP and
  the Aug–Dec 2026 invoices, proformas and order sheets kept from before
  it (D-090). The "Before the ERP" tab and menu item are gone;
  /finance/invoice-archive opens the invoices list.
- An older invoice opens and prints as its document; it has no due date
  or balance here (its payments are in the customer's khata, D-092), so the
  Balance filters leave it out. Status: Issued (sales tax / non-sales tax),
  Proforma invoice or Order sheet, which the Status filter can pick. The
  top bar's search finds both.
- Lists that pick an invoice to pay or credit (receipts, credit notes) are
  unchanged: they show ERP invoices only.


## D-101 Inventory lists on one page, with search (2026-12-23)

- Owner: "stock by movement ko page page na karo, aik hi page py, next aur
  previous na ho, same for all, easy to scroll, search bhi". Every
  inventory list is one page with no Next / Previous: Stock by location,
  Finished goods, WIP, Movement history, Adjustments, Transfers, Stock
  counts, Reservations, Batches & lots, Items and the Stock report (each
  section whole). The page loads every row (100 a call, shown as they
  arrive; at most 10,000, with a note to search or filter past that),
  says how many rows there are, and the list scrolls inside its card with
  its column headings kept in view (the stock report's grand total too).
  On phones the page itself scrolls.
- Search on every list: Movement history (item SKU or name, location,
  document number or reference) and Reservations (item, location, sales
  order number) have it now; Stock by location also finds a location by
  name or code.
- Fixed: Stock by location could fail with an empty result when nothing
  was searched (it referred to a filter that does not exist).
- Wording (owner: "khata ki jaga customer ledger ya koi professional
  word"): the invoices list says "See customer ledger" (a link to the
  customer) for an invoice from before the ERP; the customer page says
  "previous ledger" for the old ledger's lines.


## D-102 Zero costing rates taken from the inventory; sliders by kind (2026-12-23)

- Owner: "costing me jo zero hai atleast wo to pick kary inventory se
  prices", for the invoice costings with sliders sold alone.
- When a costing is worked out (order costing, quick costing, invoice
  costings, Recalculate), a rate left at 0 in Costing rates is taken from
  the inventory at the stock's FIFO rate (D-098), per gauge, metal and
  aluminium: tape per kg, top stop, bottom stop, puller / slider, slider
  sold alone, pin box set and 2-way pin box set. A rate that is set is
  never changed; dyeing, plating, brass, packing and wastage have no
  inventory price and stay as set. Costing rates itself still shows the
  saved rates ("Fill from inventory", D-097, saves them).
- A slider sold alone is priced as the same kind in stock: the words that
  name its kind (DA, Man, SS / Stainless Steel, Thumb, Wire, CAD, Leone,
  Buraq, Pepe, Zara, Cloth, YG) must all be on the stock item of that
  gauge; the stock-weighted average of those items is its price. A line
  that names no kind ("#5 Sliders") takes the gauge's slider rate. A line
  with no gauge ("Sliders") stays not costed, with the reason.
- With the 30-11-2026 stock: #5 Man Slider 24.12, #5 DA Slider 11.74,
  4.5 SS Slider 3.45 a piece. Saved costings change when recalculated
  (Costing history → Recalculate).


## D-103 AF-26-1165 is the sales tax invoice (2026-12-23)

- Owner: "1165 invoice swap karo is se" (INV_AF-26-1165.xlsx). The archive
  held AF-26-1165 as an order sheet without prices (D-090). It is now the
  sales tax invoice: Designtex, 2026-10-20, PO 740013410, #4.5 Metal
  Zipper closed end with brass logo puller, cotton tape, Antique Silver,
  13 / 14 / 14.5 CM, 323 + 296 + 1,914 = 2,533 pcs at 50: 126,650 + GST
  22,797 = 149,447. Still linked to Designtex.
- Designtex's ledger already carried AF-26-1165 at 149,447 (D-092), so
  the ledger and accounts are unchanged.
- Done on live by a one-time route through the archive import (replaces a
  document by its number, lines and all); the route was removed and the
  token disabled.
- AF-26-1196 (owner: "costing history me value show nai horahi, 1196 ko
  bhi swap karo", PI_AF-26-1196.xlsx): the file matches the archived
  proforma field for field (Agility Textile, 2026-12-02, #5 Aluminum
  Zipper Open End, 20 pcs at 100: 2,000 + 360 = 2,360), so the archive
  needed no change. Its costing (Mid Nov–Mid Dec, D-078) was saved with
  the line's amount missing (the sheet's "Unit Price (USD)" heading), so
  it showed no sale value. Recalculate now fills a line saved without its
  amount from the same invoice in the archive, line for line; December's
  recalculation gives 1196 its 2,000.


## D-104 Invoices go to the customer ledger by a button; confirmed invoices stay editable (2026-12-23)

- Owner: "invoices bnaty sath customer ledger me na jaye balky aik button
  dal do update customer ledger phr jani chahiye aur invoices editable bna
  do beshak se confirm ho jayen".
- Approving (confirming) an invoice no longer posts it. An issued invoice
  goes into the customer ledger and the accounts (Dr receivable / Cr sales,
  Cr output tax) only with **Update customer ledger** on the invoice
  (finance:approve). The invoice page shows "In customer ledger": not yet,
  up to date, or out of date with the amount the ledger carries.
- A confirmed invoice made first can be edited (Edit, the same order-sheet
  form) until its order goes into production, packing or dispatch, and not
  below what was already credited and received. Its order is edited with it
  and stays approved. The customer ledger keeps the amount it was given
  until Update customer ledger is pressed again: then the posting the
  ledger carries is reversed (on its own date) and the current amounts are
  posted. Pressing it with nothing changed does nothing. Invoices for a
  dispatched shipment are corrected with credit notes, as before.
- What is owed follows the ledger: outstanding, payment status, Record
  receipt and Credit note, the invoices list's balance filters, the
  customer page, receivables, the dashboard and the receivables report use
  the amount the ledger carries, and only for invoices in it. Sales figures
  (monthly summary, invoiced) still count every confirmed invoice.
- The accounts' catch-up ("post missing documents") no longer posts
  invoices. Invoices issued before this were posted then, so they are in
  the ledger already. No database change: the ledger amount is read from
  the invoice's journal entries.


## D-105 Customer ledger as Excel (2026-12-23)

- Owner: "excel download customer ledger me dalna hai". The customer page
  (next to Print ledger) and the printed ledger have Download Excel: the
  same rows as the printed ledger (date, ref. no., particulars, debit,
  credit, running balance) for the whole account or the chosen period, the
  customer's name, address and contact on top, a total row and the balance
  due (or in the customer's favour). GET /api/customers/[id]/ledger/excel
  (finance:view).


## D-106 Updated customer ledger file (2026-12-23)

- Owner: "purana ledger hata do aur ye add kardo ye updated hai"
  (Customer_Ledger_Local-2026-AF-PAK.xlsx, 97 customers, 1,656 lines, every
  sheet balancing). Asked which amount stands where the file and the
  invoice differ: "File ki raqam". So the file's own amounts stand
  (e.g. Lazianda AF-26-1189 130,991; IK Enterprises ZIP-26-520 66,938;
  Asif Sb ZIP-26-498 200,000); only a line left blank (0) takes its
  invoice's total (Ijaz AF-26-1164, Blue Stich AF-26-1202 / 1205, Mushtaq
  ZIP-26-443, Noorain ZIP-26-449, Javeed ZIP-26-469); order sheets and the
  two other-customer documents keep the file's amount, as in D-092.
- Invoices made in the ERP are in the ledger from the ERP (D-104), so their
  lines in the file were left out: Lazianda AF-26-0001 / 0002 / 0005 /
  0006, Saleem & Sons ZIP-26-0004, Blue Stich AF-26-0007, Uniworth
  AF7-26-003, and AR Jadoon INJ-25-043 (= AF7-26-0008, owner 2026-12-22).
- Names matched to the ERP's as in D-092 (The Uniworth, Lazianda, Leather
  Field); dates written as text read as day-month-year; the file's typos
  fixed as before (Yarn Craft "20245", J TEX "4//2026", Hassan Sb's
  dates in the reference column, AF-28-1206 read as AF-26-1206).
- Done on live with syncKhata (D-092): 97 customers, 1,648 lines, 21
  balances changed; the old ledger's receivable 28,913,461 → 25,489,224
  (ERP invoices come on top). A second dry run changed nothing. The route
  was removed and the token disabled.
- Owner then: "jesa ledger dia exact wohi ho". Redone exactly as the
  file: lines the file leaves blank stay 0 (no invoice totals filled in),
  and an ERP invoice the file carries at 0 was taken out of the ledger
  (its posting reversed on its own date; Update customer ledger puts it
  back, D-104). Every customer's balance now equals the file's closing
  balance, but for the paisa on ERP invoices (the file rounds them) and
  rounding under one paisa. A second dry run changed nothing; the route
  was removed and the token disabled. The customer ledger hides an
  invoice whose postings net to 0.


## D-107 Injection moulding cost rates; moulding invoices Aug to Dec (2026-12-24)

- Owner: "injection moulding me tagstrings ki costing rates"
  (Tag_String_cost.xlsx) and "ye invoices hain" (INJ_Aug_to_Dec.zip).
- Owner then: "jo cheez injection moulding ki hai wo injection moulding me
  aye". Injection moulding's menu has Moulding invoices (the INJ-…
  archived invoices), Moulding costing (their costings, value, cost,
  profit, Excel) and Moulding cost rates; the zipper Invoices list and
  Costing history no longer show INJ-… documents, and the zipper Costing
  rates page has no moulding rates. The moulding cost rates are one set for
  all months, kept under "moulding.cost-rates", the owner's sheet until saved.
- Moulding cost rates:
  per item its Item ID, name, the names it goes by on invoices and its cost
  per piece, from the owner's sheet: PP tipping china 0.50, TPU tipping
  1.50, ABS tipping natural / black / white 1.00, wax string 2.50, round tag
  string 0.70, regular tag string (and natural) 0.30, special tag string
  0.70. A tipping or tag string line is costed as pieces x the rate whose
  name is in its item name; the longest name found wins. Owner's choices:
  ABS tipping transparent (and ABS tipping with no colour) = ABS natural;
  rubber tipping = TPU; a plain "Tag String" = regular; Uniworth's price /
  black tag string (24 cm) is not costed for now ("Not costed" names). A
  bare "Tipping" has no rate and stays not costed. Rates saved before this
  (general and monthly) take these rates until saved again.
- The 20 files: 18 documents go into the Invoices list (archive, D-090)
  as written and into Costing history at these rates. Left out: the order
  sheet INJ-26-036 (no date, customer or prices; INJ-26-049 is its
  invoice) and INJ-25-043, which is AF7-26-0008 in the ERP (D-106).
  Nothing goes into the customer ledger (archive records only).
- Done on live (2026-12-24): 18 documents archived and 18 costings saved;
  a second dry run found them all in place. The route was removed and the
  token disabled.
- Owner then (2026-12-24): "abs tipping natural transparent 0.40, rubber
  tipping 1.23". ABS tipping natural / transparent (and ABS tipping with
  no colour) 0.40; rubber tipping its own rate, 1.23 (TPU stays 1.50). The
  INJ-… costings are recalculated from Moulding costing (its own
  Recalculate, INJ-… only); Costing history's Recalculate leaves them out.


## D-108 Customer ledger lines editable; invoices can be taken out (2026-12-24)

- Owner: "customer ledger editable bna do date and invoice delete bhi
  karny ka option dalo".
- On the customer page's ledger, with finance:approve, each line of the
  previous customer ledger (the owner's Excel, D-092 / D-106) has Edit
  (date, ref. no., particulars, debit, credit) and Delete. The balance
  follows at once, and so do the books: a change in what the line adds is
  posted to the customer's old balance entry (Dr Accounts receivable / Cr
  Owner's equity, or the reverse), one entry per change; a date change
  alone posts nothing. A corrected line is no longer marked undated.
  Audited (CUSTOMER_LEDGER_LINE_UPDATED / _DELETED).
- An ERP invoice in the ledger has Edit (opens the invoice: date and lines
  are changed there, then Update customer ledger, D-104) and Delete: takes
  it out of the customer ledger, its posting reversed on its own date. The
  invoice stays (confirmed), and Update customer ledger puts it back. Not
  when a payment or credit note is recorded against it (void those first).
  An invoice is "in the ledger" only while the ledger carries an amount
  for it. Payments and credit notes keep their own void actions.
- Owner then sent INJ-25-035 (PDF: FabIndustries, proforma, 6 Aug 2026,
  black tag string 24 cm 17,000 x 1.50) and INJ-26-036 (Uniworth sales tax
  invoice, 12 Aug 2026, price tag string 24 cm 100,000 x 3.20, PO
  101.PO.2608060010, a different order from INJ-26-049). Both added to
  Moulding invoices and Moulding costing the same way (INJ-26-036 not
  costed: Uniworth's price tag string); route removed, token disabled.
- Owner then: Dock race's "Tipping" (INJ-26-037) is TPU tipping. A bare
  "Tipping" (and "tipu tipping") now takes TPU tipping's 1.50; longer
  names (ABS, rubber, PP …) still win. Saved costings change when
  Moulding costing's Recalculate is pressed.
- Owner then: Uniworth's price / black tag string (24 cm) costs 0.169 a
  piece. Its own rate now; nothing is "not costed" by default any more.


## D-109 Whole customer ledger as Excel, in the owner's layout (2026-12-30)

- Owner: "customer ledger ki whole report excel me download option add
  karo" and "har customer ka trial balance alahida sheet py aye jese mene
  tumhen bheja tha vesy" (Customer_Ledger_Local-2026-AF-PAK.xlsx).
- Customers page: Download all ledgers (Excel), finance:view
  (GET /api/finance/customer-ledgers/excel, ?from=&to= for a period).
  First sheet "Customer Summary" as the owner's: company name and address,
  "Customer Outstanding Summary", S.No, Customer Name (a link to its
  sheet), Credit Days, Outstanding Amount in PKR (a formula to the sheet's
  closing balance), Overdue Days, Contact No, Total Outstanding Amount.
  Then one sheet per customer with an entry, in name order.
- Each customer's sheet, and the single customer's Download Excel (D-105)
  too, is in the owner's layout: company name and address, "Customer
  Name:", Opening Balance (the old balance; for a period, the balance
  brought forward), P/I #, Date, PO #, DC #, Description, Debit (Invoice
  Amount), Credit (Received Amount), Balance as the owner's running
  formula (=+H6+F8-G8 …), Total, Closing Balance and the signature block;
  13 pt, the owner's accounting number format. Credit Days and Overdue
  Days are left blank: the ERP keeps payment terms per invoice, not per
  customer.
- Owner then: "also customer balances". Customers page: Download balances
  (Excel), the Customer Summary alone (each customer's outstanding, total),
  without the customer sheets (?balances=true).
- Owner then: "is ko customer balance page py add karo customer ledger me
  nai". Both downloads (balances, all ledgers) moved from the Customers
  page to Customer balances (/finance/receivables, finance:view).
- Owner then: ledger download in the ledger section, balance download on
  balances, and Download Excel in front of each customer. So: Customer
  ledgers (the Customers page) has Download all ledgers (Excel) and, on
  every customer's row, Download Excel (that customer's ledger); Customer
  balances has Download balances (Excel) and Download Excel on every
  customer's row; the customer's own page keeps its Download Excel.


## D-110 Dashboard without the login / audit activity (2026-12-30)

- Owner: "recent activity hata do dashboard se" (the login activity). The
  dashboard's "Recent Activity" (audit trail: logins and other events) is
  gone; the sales figures and panels stay as they were. The audit log is
  still kept.


## D-111 Customer balances Excel with the ageing days (2026-12-30)

- Owner: "customer balances me jis tarha days a rahy excel k andar bhi
  same show ho". Download balances (Excel) on Customer balances is now the
  page's own table: S.No, Customer Name, Invoices, Not yet due, 1–30,
  31–60, 61–90, Over 90 days, Total, Contact No, in the page's order
  (largest first), the overdue amounts in red, and the Total Outstanding
  Amount row; headed as the owner's Customer Summary, with the date it is
  as of. The all-ledgers download (Customer ledgers) is unchanged.


## D-112 Prints: no signatures, the system-generated note instead (2026-12-30)

- Owner: "invoice aur jitny bhi prints hain us k neechy se signature part
  khatam kardo aur footer line bhi aur us ki jaga this document is system
  generated and no need of signature aesi aik perfect line likh do".
- Every print now ends with: "This is a system-generated document and
  does not require a signature." Gone: the signature boxes (prepared /
  checked / authorized by, authorized signatory, customer
  acknowledgement), the company stamp box, the navy "Quality /
  Innovation / Sustainability" footer band, the payroll register's
  signature column, and the sign-off lines of receipts, credit notes,
  payslips, purchase orders, stock slips and job cards. Invoices keep
  "Thank you for your business" and their bank details.
- The website (www.afgroup.com.hk/AF7, a standing rule) moved from the
  footer band to the company block at the top of AF7 documents.


## D-113 Receive payment against the customer's invoices (2026-12-31)

- Owner: "option add karo receive payment me customer invoice k against
  record ho sari invoices khul k a jayen".
- Receive payment (customer page) has two ways: Against invoices (the
  default when any is open) and On account (settles the oldest dues
  first, as before, D-052). Against invoices lists every open invoice of
  the customer, oldest first, with its date, due date and what it owes,
  and a "Receive now" box on each (Full fills what it owes; "Fill oldest
  first" spreads the amount received over the oldest invoices). Each
  invoice gets its own receipt (not above what it owes); what is left of
  the amount received goes on account; more than received is refused.
  One transaction, the same date, method and reference on each receipt;
  the same request twice records nothing new
  (POST /api/finance/receipts/batch, finance:create).
- Owner then: "haan purani ledger ki invoices bhi list mein lao". The
  list also has the previous ledger's invoices (by number, marked
  "previous ledger") with what each still owes. A payment against one is
  a receipt carrying that number (new column
  erp_customer_receipts."ledgerReference", migration
  20261231T0610_receipt_ledger_reference, additive; applied on live with
  the one-time route of D-091 / D-098, then removed and the token
  disabled). It settles that invoice first, never above what it owes;
  payments on account, the old ledger's own credits and any excess settle
  the oldest dues first. Customer balances (ageing), the Receive payment
  list and the customer's ledger ("for AF-26-1189") all follow the same
  rule (openDues). The receipt prints and lists show that invoice number.
  The old balance itself (no number) is paid on account.


## D-114 Customer PO on the injection moulding order sheet (2026-12-31)

- Owner: "add po number in injection moulding order sheet me add kardo".
  The moulding ORDER SHEET print shows "Customer PO #" under the order
  no. (as the moulding invoice already did). The order form, the order
  page and the orders list already had it.


## D-115 Moulding orders on the dashboard; invoices editable in production (2026-12-31)

- Owner: "injection moulding k orders dashboard me show hony chahiye aur
  invoice edit karny py blocker ata this invoice order is already in
  production packing or dispatch wo khatam karo".
- Dashboard (sales:view): an "Injection moulding · Moulding Orders" panel:
  the period's moulding orders, confirmed (and draft) and their value, and
  the latest 8 orders (order, customer, PO #, dates, status and stage,
  quantity, total), linking to each order.
- A confirmed invoice can now be edited also once its order is in
  production, packing or dispatch (INVOICE_ORDER_IN_PROGRESS is gone).
  An order's lines are now edited in place: line 1 stays line 1 with its
  id, so production orders, shipments, reservations and shortfalls stay
  linked; added lines are new. A line can be removed only if it is not in
  production, on a shipment or holding reserved stock
  (SALES_ORDER_LINE_IN_USE); a line holding reserved stock keeps its item
  and at least the reserved quantity (SALES_ORDER_HAS_RESERVATIONS).
  Production orders already made keep their own quantities. Invoices of a
  dispatched shipment still change by credit note.


## D-116 Injection moulding invoices as Excel (2026-12-31)

- Owner: "injection moulding invoices excel me download option ? q nai
  dala".
- Moulding invoices: Download all (Excel) — every moulding invoice in the
  list (or the search), a row per line (invoice, date, type, customer, PO,
  description, colour, size, unit, quantity, rate, amount; the invoice's
  sales tax and total on its first line), with a TOTAL row — and on each
  row Print and Excel (that invoice: company, customer, lines, totals,
  bank details). The archived invoice's print page has Download Excel too,
  and goes back to Moulding invoices for INJ-… documents.
- A moulding order: Invoice Excel on the order page and Download Excel on
  its invoice print. Routes: /api/moulding/invoices/excel,
  /api/finance/invoice-archive/[id]/excel, /api/moulding/orders/[id]/invoice-excel.


## D-117 Moulding invoices editable (2026-12-31)

- Owner: "aur invoice edit option bhi add karo".
- Moulding invoices (INJ-… documents): Edit on each row opens a form: type
  (sales tax / non sales tax / proforma), date, customer and their
  details, PO, notes and the lines (description, colour, size, unit,
  quantity, rate; add or remove lines). Each amount is quantity x rate and
  a sales tax invoice adds 18%. The invoice number stays. Saving
  (PUT /api/finance/invoice-archive/[id], finance:create) also works its
  costing out again at the moulding cost rates, keeping its costing no.
- A moulding order (and so its invoice) can now be edited after it is
  confirmed too ("Edit order / invoice"); only a cancelled one cannot. It
  stays confirmed with its stage.


## D-118 Chain and tape roll consumption on the order sheet; order sheets for old invoices (2026-12-31)

- Owner: "is me chain roll and tape roll ki consumption bhi add karo aur
  purani jitni bhi invoices hain un me bhi yeh add kardo har aik me"
  ("order sheet me chahiye").
- The order sheet's stock-out receipt (D-082) now opens each zipper section
  with its Chain roll (rolls, with the meters and the roll length) and
  Tape roll (rolls, one tape roll per chain roll, with the tape kg), cut
  wastage included, then tape, brass, stops, pin boxes, sliders as before.
  Only for chain made here from tape and brass (not ready-made aluminium
  chain, the customer's chain or a plating job). The costing document's
  stock-out receipt shows the same rows.
- Every invoice from before the ERP (Invoices list, the archive) has an
  Order sheet: invoice no., PO no., date, its lines without prices and the
  same stock-out receipt with tick boxes, worked out from its lines at its
  month's costing rates (GET /api/finance/invoice-archive/[id]/costing,
  calculates only); lines with no costing rates are named under it (not
  printed). "Order sheet" on each archive row of the Invoices list and on
  the archived invoice's print page.


## D-119 Sales tax summary (2027-01-01)

- Owner: "add sales tax summary in the erp" (Sales_Tax_Summary_Nov_26.xlsx);
  asked how: "Khud bane + Trimco add", and the Trimco invoices are AF7's
  own ("Isi company (AF7) ki").
- 1. Invoices → Sales tax summary (finance:view): pick a month; every sales
  tax invoice of it, worked out from the ERP: confirmed ERP sales tax
  invoices, the archive's sales tax invoices (zipper, INJ-… moulding and
  the Trimco AF-5xxx ones) and confirmed sales tax moulding orders.
  Proformas, non sales tax and cancelled ones are left out. Columns as the
  owner's sheet: Sr No, Order No, Company, Date, Description, NTN, Qty,
  Amount without GST, 18% GST, Amount with GST, and the Total. Download
  Excel gives the owner's sheet (one sheet named for the month).
- The 11 Trimco invoices of November 2026 (AF-5077 … AF-5104, tag string and
  ONBD seal, 8,801,429 + GST 1,584,257.22) had no invoice file: they were
  added to the Invoices list (archive) from the sheet, dates read as
  November (the sheet's day-month dates had been read month-day), GST 18%.
  No costing was saved for them. The sheet's AF-26-… invoices were already
  in the ERP; where the sheet's amount differs (AF-26-1173: 29,375 in the
  sheet, 29,610 on the invoice) the ERP shows the invoice's.
- Done on live (2027-01-01): the 11 Trimco invoices archived (Trimco is
  not an ERP customer: name and NTN as in the sheet); a second dry run
  found them all. Route removed, token disabled.


## D-120 Moulding invoices into the customer ledger: Order delivered, Update to ledger (2027-01-01)

- Owner: "injection moulding invoices customer k ledger me bhi update
  karna hai ... deliver hony k bad is py aik option add karo update to
  ledger" and "sirf do buttons add kardo direct order delivered and dosra
  update to ledger aur jab update to ledger click karen to ye automatically
  us ledger me post ho jaye".
- A moulding order has two buttons: Order delivered (sales:approve):
  confirmed, if still a draft, and at the Delivered stage in one step; then
  Update to ledger (finance:approve): its invoice is posted to the customer
  ledger and the accounts at once (Dr Accounts receivable total / Cr Sales
  before tax, Cr Output tax, on the order date; journal source
  MouldingOrder). After an edit the page says the ledger is out of date and
  the button ("Update to ledger (changed)") reverses the old posting and
  posts the new amounts. No database change.
- In the ledger it is a "Moulding sales tax invoice" / "Moulding invoice"
  row (link to the order; Edit and Delete = take it out of the ledger, not
  when payments are recorded against it). It counts in the customer's
  balance, Customer balances (due after its payment terms) and the
  dashboard's receivables, and it is listed in Receive payment (marked
  moulding), paid against by its number like an old ledger invoice (D-113).
  Cancelling an order takes it out of the ledger (not when paid against).
