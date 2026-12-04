# Auditor mock-up gap check (2026-11-30)

Comparison of the auditor's mock-up (a sign-in demo site hosted by the auditor, walked read-only in the built-in
browser on 2026-11-30, owner signed in) with what Mandalika POS and the company ERP (`erp-flamboyan`)
have today. Input for the Stock In/Out design session. Sizes are rough estimates: S = one small slice,
M = one normal slice, L = several slices.

## What the mock-up is

- A working app with its own backend and live data, not a picture: 20 modules (Dashboard, Products,
  Sell, Shift, Report, Contacts, Order, Payment, Inventory, Warehouse, Adjustment, Buy, Distribusi,
  Logistic, Fulfillment, Promotion, User, Outlets, Setup, Setting).
- In scope it is a full retail ERP: cashier + warehouse management (request, pick, pack, ship, receive)
  + purchasing + payables/receivables + omnichannel customer orders. Dark/gold theme.
- Walk method: navigation, tabs and filters only; create forms opened to read their fields and
  cancelled. Nothing was saved. One helper agent added one item to the mock-up's cashier cart and
  emptied it again (no sale).

## Headline

1. **Core stock control is already ours, and stricter.** Stock per location, all-location matrix, stock
   card with running balance, transfers with delivery note and discrepancy reason, requisitions,
   adjustments and counts with approval, ERP relay per movement. The mock-up posts adjustments directly
   with no approval.
2. **Purchasing and the product master belong to the ERP.** Suppliers, purchase orders (two-stage
   approval, landed cost, payment terms), receiving against a PO: the ERP already has them
   (`schema.prisma` `Supplier`, `PurchaseOrder`, `PurchaseReceipt`). Building them again in the POS would
   create two places to enter the same supplier stock-in, against the owner's "never enter it in both".
3. **Cost (HPP) exists in neither system.** The mock-up's moving-average cost drives stock value,
   margin, COGS and gross profit. The ERP has prices and landed cost on PO lines only; the POS has a
   unit cost on goods-in lines only. Owner decision needed on which system owns cost.
4. **The POS-side gaps are mostly reports and two document upgrades:** in-transit column, dead stock,
   days of inventory, last-counted report, inventory dashboard, min/max with order suggestions, and
   store-to-warehouse returns with a quarantine balance.
5. **Several mock-up behaviours contradict decisions the owner already made** (list below). Treat those
   as questions, not gaps.

## Inventory, capability by capability

| Capability | Mock-up | Ours today | Verdict | Size |
|---|---|---|---|---|
| Stock per location | On hand, reserved, available, in transit, quarantine, avg cost, value; Excel/CSV | Stok Produk per outlet/warehouse; CSV | Partial: no in-transit, quarantine or value | In-transit S; value needs cost |
| All-location matrix | Warehouse > Stok semua outlet | Inventori overview matrix | Have | – |
| Stock card per SKU | Opening, in, out, closing, running balance, doc no., user, export; backdate-aware | Kartu stok with opening/closing, running balance, document link, ERP send status per line | Have (ours adds ERP status) | – |
| Min/max reorder | Min (ROP) + max per location, low and over lists, suggested qty, create PO or transfer from list, shelf location | One PAR per outlet+product, red when stock <= PAR. ERP safety stock is company-level (production), RM-only `min_stock` | Partial, POS-side | M |
| Inventory analytics | Traffic reconciliation (opening + sales + buys + transfers + adjustments = closing), dead stock (30-365 d), days of inventory, incoming from draft POs, stock per brand | Movement summary by bucket | Partial | Dead stock, DOI, traffic: S-M each; incoming needs ERP PO read |
| Inventory dashboard | 8 KPI tiles, 8 charts, top/bottom 10 stock, movement breakdown | Sales dashboard plus an out-of-stock list | Gap | M |
| Transfers + delivery note | Draft / in transit / received / cancelled, SJ number, per-line received vs sent, value, SJ PDF, Excel line import | Transfers with SJ, discrepancy reason, receive PIN/step-up, cancel, ERP relay | Have | Excel import S |
| Store-to-warehouse returns | Own document: reason list (damaged, wrong shipment, wrong variant, overstock, unsellable, defect, near expiry, other), photo, warehouse approval, ship, receive split sellable / quarantine / lost, investigation note, prints | Plain store-to-warehouse transfer, no reason, approval or quarantine. ERP has stock condition GOOD/HOLD/REJECT (FG: GOOD+REJECT) | Partial | M-L, must map to ERP condition |
| Adjustments | Direct posting (no approval), IN/OUT/OPNAME lines, cost on IN lines, standard reasons + free text, barcode scan, Excel import, backdate permission, printable count sheet | Adjustment requests with approval queue, reason codes, write-off, opening stock | Have (stricter) | Count sheet print S; backdate = decision |
| Stock count (opname) | Opname lines inside adjustments; "last count" report with days since | Separate count document: submit/approve/reject, CSV import/export, delta counting | Have | Last-counted report S |
| Purchasing | PO, supplier, invoice no., due date, line/invoice discounts, shipping cost spread into HPP, receive, payables | Barang Masuk with free-text supplier and unit cost; no PO | ERP owns (suppliers, PO, receipts, landed cost, terms exist) | Don't build; read ERP later |
| Store request to warehouse | Request, approve/partial approve with versions, pick, pack, delivery order, goods issue, store receipt, revision history, 4 printouts | Requisitions: submit/approve/fulfil into a transfer, then send/receive. ERP has none | Partial | Pick/pack/DO: L (decision) |
| Logistics tracking | Courier, tracking no., waiting pickup / in transit / arrived / failed / returned / delivered | None | Gap | M (low priority) |
| Store receiving queue | Confirm, partial, discrepancy, reject, complete with remainder as discrepancy | Receive in POS and Backoffice with discrepancy reason | Have (reject: partial) | S |
| Cost (HPP) | Moving average per SKU, stock value, COGS, gross profit | None | Decision: which system owns cost | M-L |
| Movement types | Sale, transfer, adjustment, purchase, spin-wheel prize, distribution, returns | Sale, refund, transfers, receipt, adjust, count, void, giveaway. `opening` and `write_off` exist as kinds only: opening is written by the developer backfill tool, write-off by nothing, and neither has a screen (corrected 2026-11-30) | Mostly have; opening and write-off screens are part of Stock In/Out | – |
| ERP sync per movement | None (standalone) | Yes | Ours only | – |

## Other modules (short)

| Area | Mock-up | Ours | Verdict |
|---|---|---|---|
| Product master | Create/edit, variant matrix, photos, HPP, margin, min price floor, default supplier, tags, pricebooks, per-outlet prices, Excel import with log | Products pulled from the ERP; categories, bundles, bundle price groups | ERP owns master; min price and per-outlet prices = decision |
| Cashier | Grid, quick buttons (max 24), member quick-register, promo dialog with stated order, hold, line price override and line discount | Offline-first cashier: split tender, held orders, bundles, promos, customer picker, sales staff picker, manual discount, per-line refunds, cross-outlet returns, voids | Have; quick buttons S; price override = decision |
| Shift | Per cashier or per register, cash expenses during shift, expected vs actual | One shared outlet shift, counted cash per method | Partial: shift expenses S-M; registers = decision |
| Reports | 20 types incl. COGS/profit, peak-hour heatmap, period compare, yearly, by brand/tag/price, 10 audit counters | 10 tabs incl. sales performance, refunds, voids, negative stock, promo grants, codes, bundles, shifts | Partial: profit needs cost; peak/compare S each; audit counters M |
| Customers and loyalty | Members, loyalty with expiry and rewards, customer groups with auto discount, birthday list | Full CRM (duplicates, reminders, segments); loyalty built, off by decision | Mostly have; group auto-discount = gap/decision |
| Sales staff | Sales person with commission %, commission report | Tim Sales per outlet, cashier picker, Performa Sales, customer ratings | Partial: commission S-M (rules needed) |
| Customer orders | Omnichannel orders (WA, IG, TikTok, Shopee, Tokopedia, web), deposit, pickup/delivery, fulfilment board, replenishment generator | None | Gap, L, new product area |
| Payments | Receivables (tempo/bon) with write-off, payables, aging, MDR estimate, payment method master | Tenders at checkout | Receivables gap L; payables = ERP; MDR S |
| Promotions | 10 types incl. spin wheel, free vial, vial distribution, member-only | Full promo engine (BXGY, tiered, bundle, stacking, reward fulfilment, codes with caps), per-outlet giveaway item | Mostly have; spin wheel M |
| Users and access | 8 roles incl. warehouse, logistics, auditor; 26 x 8 permission matrix + special flags; login hours and IP limits; OTP delete approval; login history; 2FA | Roles with permissions, multi-outlet coverage, instant revocation | Partial: login history S, IP/hour limits S-M, 2FA M; OTP/PIN = decision |
| Outlets | Store / warehouse / head office, outlet group, cash registers | Outlets synced with the ERP, warehouses, price groups for bundles | Have; registers = decision |
| Setup checklist | 8-step onboarding | None | Gap S (useful for the 3-brand template) |
| Settings | Profile/logo, negative-stock toggle, rounding, WA Cloud API, SMTP email receipts, receipt designer | Receipt designer, brand logo, WA click-to-chat (Cloud API is phase 2) | Mostly have; email receipts S-M |

## Mock-up behaviours that contradict owner decisions

- Minimum price floor and a "manual discount at the till" permission vs "no discount gate" (the mock-up's
  discount-of-20%-or-more counter is an audit report, not a gate, so it is not a conflict).
- Shift per register vs one shared outlet shift.
- Per-outlet prices and pricebooks for all products vs "only bundles" differ per outlet group.
- OTP / owner PIN to approve deletions vs "no PIN on manual discount or refunds" (2026-11-05): ask whether
  that also covers deletions. (The mock-up refunds by cancelling a sale but also has item returns and
  exchanges, so refunds are not a conflict.)
- Dark/gold theme vs light "Kertas & Emas", no dark theme.
- Adjustments post directly and can be backdated vs approval queue and late-recorded flag.

## Questions for the owner (they decide the Stock In/Out design)

1. Supplier stock-in: in the ERP (PO receipt) or in the POS (Barang Masuk)? Only one of them.
2. Who owns cost (HPP): the ERP from PO prices and landed cost, or the POS from goods-in costs?
3. Warehouse operations (requests, picking, packing, shipping): run in the POS Backoffice or in the ERP?
4. Store-to-warehouse returns with a quarantine balance: wanted? It must match the ERP stock condition.
5. Keep approval on adjustments (ours) or post directly (mock-up)? Allow backdating?
6. Do the earlier decisions above still stand where the mock-up differs?
7. New areas in the mock-up (customer orders, receivables, logistics tracking, spin wheel): wanted, and in what order?

## Owner answers (2026-11-30)

1. **Supplier stock-in comes from the ERP purchase-order flow.** POS Stock In keeps only non-supplier
   sources (opening stock, warranty); the POS `supply` source on goods receipt has to go or be hidden.
   Follow-up (owner, confirmed in the ERP code): ERP purchase orders buy raw materials only
   (`PurchaseOrderItem.rm_id` is required; receipts land in an ERP warehouse). Finished goods come from
   production, so the POS has no supplier stock-in at all. Edge case: ready-made items bought in (bags,
   merchandise) have no PO path in the ERP today.
2. **Cost (HPP) belongs to an upcoming ERP accounting module.** The POS builds no cost layer and Stock
   In/Out adds no cost fields. Stock value, margin and profit reports wait for that module. (This replaces
   the earlier "no accounting module planned soon".)
3. **Warehouse operations (requests, picking, packing, shipping) will run in a separate logistics app.**
   Follow-up: it **replaces** our requisitions, transfers and warehouse receiving, because it pre-calculates
   delivery orders warehouse-to-warehouse and warehouse-to-outlet. How the POS, the ERP and that app talk
   is decided later (its V1). Until it exists, our current requisitions and transfers stay live.
4. **Store-to-warehouse returns with a quarantine balance: build it.**
5. **Keep approval on adjustments, and allow backdating.** Backdating touches the stock ledger and the ERP
   relay, so the design needs a backdate window, no backdating before the last approved count, recomputed
   stock-card balances, and a rule for movements already sent to the ERP. Opus review.
6. **Earlier decisions stand:** no discount gate, one shared outlet shift, only bundles differ per price
   group, no PIN on manual discount or refunds, light theme. Follow-up: no PIN for approving deletions
   either.
7. New areas (follow-up): take the suggested order. The spin wheel is a promotion, not a feature: a
   label the cashier uses to record the prize product given, plus a report. Receivables are dropped
   (stores do not sell on credit). Logistics tracking belongs to the logistics app. Customer orders come
   last, after the three-app plan.

### The new areas in plain words (question 7)

- **Customer orders:** orders that are not finished at the till. Staff record an order from WhatsApp,
  Instagram, TikTok Shop, Shopee, Tokopedia, the website or a walk-in, take a deposit or full payment, pick
  "collect in store" or "deliver", and move it through New, Processing, Packed, Shipped, Done. The mock-up
  only records the channel by hand; it does not connect to the marketplaces. Needs a "reserved" stock
  figure we do not have, and its packing and delivery overlap the warehouse app. Large, new product area.
- **Receivables (Tempo / Bon):** sell now, get paid later. A Tempo/Bon payment method, a credit limit per
  customer, a list of who owes what, overdue aging (1-30 / 31-60 / 61-90 / 90+ days), repayments and
  write-offs. After answer 2 the debt ledger belongs in the ERP accounting module; the POS part would be
  the tender and a limit check (an offline tablet cannot check a live limit).
- **Logistics tracking:** courier, tracking number and shipment status (waiting for pickup, in transit,
  arrived, failed, returned, delivered). After answer 3 it belongs to the warehouse app.
- **Spin wheel:** a promo type. After a minimum spend the cashier presses Spin and the wheel picks a
  weighted prize (free item, free vial, Rp or % off, voucher) with a quota per prize and a spins-per-day
  limit. Prize items leave stock. Medium; the quota can be over-given when tablets are offline, and the
  prize needs to reach the ERP as stock out.
- The mock-up's "Generate order stok" sits under Orders but is a restock suggestion: it belongs to the
  min/max item below, not to customer orders.

### Decided: store screens stay on the tablet (owner, 2026-11-30)

The tablet's Permintaan Barang (store requests), Terima Transfer (receiving with supervisor approval and
Tanda Terima) and Riwayat Transfer stay on the POS tablet. Once the logistics app is live, requests go to
it and Terima Transfer receives its delivery orders (count, confirm, POS outlet stock goes up,
differences reported back). The Backoffice warehouse screens (approve request, fulfil, ship, warehouse
receiving) retire. Store-side returns follow the same pattern. Until then nothing changes.

### Still open (for the three-app plan, not blocking Stock In/Out)

- The message format between the logistics app and the POS: delivery orders in, requests, receive
  results and store returns out.
- What happens to the POS warehouse locations, requisitions and transfers once the logistics app is live.
- Whether outlet min/max levels in the POS feed the logistics app's delivery calculation.

## Suggested POS-side order (final, 2026-11-30)

1. Stock In/Out at outlets: merge Barang Masuk and Barang Keluar for non-supplier sources (opening stock,
   warranty) and adjustments; keep approvals, no PIN; allow backdating with the guards in answer 5; take
   the mock-up's standard reason list, Excel line import, barcode scan and printable sheet; no cost fields.
2. Inventory reports without cost: in-transit column, dead stock, days of inventory, last counted, traffic
   reconciliation (all from `stock_movements` + on-hand + sales).
3. Min/max upgrade: add max, low/over lists and a suggested quantity using the mock-up's formula (average
   daily sales x (lead time + cover days) + safety stock, held within min/max, minus on hand, in transit
   and outstanding orders). No "create a request or transfer" button: the logistics app plans deliveries.
4. Store-to-warehouse returns, POS side: reasons, approval, stock leaves the outlet. Pickup, receiving and
   the quarantine split (ERP good/hold/reject) belong to the logistics app and the ERP.
5. Spin wheel promotion: minimum-spend trigger, the cashier picks the prize product won, labelled in the
   stock card and the promo grants report. Reuses the buy-X-get-Y reward picker and reward grants.

Later: customer orders, after the three-app plan. Dropped: receivables. Elsewhere: purchasing and cost
(ERP); requests, transfers, warehouse receiving, delivery orders and logistics tracking (logistics app).

## Not checked

The mock-up's payment panel on the cashier screen, salesperson selection and receipt options at
checkout; Pricebook, Harga per outlet and Kategori tabs; Stok per merek; Laporan distribusi and Laporan
pembelian; the write-off dialog; whether exports and imports work. ERP: a stock-card endpoint, transfer
service and count workflow were checked in schema and docs only, not in service code.

## Evidence

- Ours: `apps/backoffice/src/screens/inventory/` (StockCard, LocationStockView PAR, OverviewMatrix,
  MovementSummary), `screens/transfers/ReceiveModal.tsx` (discrepancy reason), `screens/requisitions/`,
  `screens/approvals/`, `screens/warehouses/AdjustSlideOver.tsx` (reason codes),
  migrations `0015` (goods receipt, free-text supplier, unit cost), `0064` (stock_movements),
  `0071` (outlet giveaway), `0074` (requisitions); ERP relay kinds in
  `backend/internal/integration/erp/payload.go`.
- ERP: `apps/api/prisma/schema.prisma` models `Supplier`, `PurchaseOrder`, `PurchaseReceipt`, `FGStock`
  (per location and `StockCondition` GOOD/HOLD/REJECT), `FGSafetyStock` (company-level, no outlet),
  `RawMaterial.min_stock`, `IntegrationStockDocument`; no average-cost field.
