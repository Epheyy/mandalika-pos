# Inventory reports without cost (slice 1 of the post-Stock-In/Out order): design spec

Status: APPROVED by the owner 2026-12-02 ("Approve the spec"). Approach A + B.
Owner answers are marked **[OWNER 2026-12-02]**; calls Claude made are marked **[CLAUDE]**.

## 1. Why

On 2026-11-30 the owner compared the POS with an auditor's full-ERP mock-up and agreed a POS-side order
(gap report, local branch `docs/auditor-mockup-gap`, `docs/plans/2026-11-30-auditor-mockup-gap.md`).
Item 1 (Stock In/Out) is live. This is item 2: inventory reports **without cost**: in-transit stock, dead
stock, days of inventory, last counted, and the opening + in - out = closing reconciliation, all from the
stock ledger (`stock_movements`), on-hand stock and sales.

Who it serves:
- the **outlet manager** looking at one outlet: what do I have, what is on its way, how long will it last;
- **head office** looking across outlets: which stock is not selling where, so it can be moved before it
  is written off.

Success: from the Backoffice, an outlet's stock table shows what is on the road to it and how many days
its stock lasts; a cross-outlet list shows every outlet+variant with stock that has not sold for the
dead-stock cut-off; Pergerakan shows an outlet total that adds up.

Slice 2 (min/max: max level, low/overstock lists, suggested quantity) reuses the in-transit and average
daily sales figures built here, and its low/overstock lists live in the new list tab built here.

## 2. Decisions

- **[OWNER 2026-11-30]** No cost, stock value, margin or profit anywhere: cost belongs to the upcoming
  ERP accounting module. Light "Kertas & Emas" theme only. No PIN anywhere.
- **[OWNER 2026-12-02]** Dead-stock cut-off: **90 days by default, and adjustable**.
- **[OWNER 2026-12-02]** Approach **A + B** (section 4): a slim addition to the per-outlet stock view
  (A) plus a cross-outlet problem-list tab (B), one calculation behind both.
- Already live, reused, not rebuilt: "Terakhir dihitung" (`GET /inventory/last-counted`, phase 3 of Stock
  In/Out), and Pergerakan's per-SKU Saldo Awal + buckets = Saldo Akhir check.

## 3. Goals, non-goals, anti-goals

Goals
1. **Dalam perjalanan** (in transit) per location+variant: the quantity on `in_transit` transfers whose
   destination is that location.
2. **Average daily sales**, **last sold** and **days of inventory** per outlet+variant.
3. **Dead stock**: outlet+variants with stock on hand and no sale within the cut-off.
4. **Dead-stock cut-off setting** (company-wide, default 90) plus an on-screen picker.
5. **Pergerakan outlet total**: one line summing Saldo Awal, every bucket and Saldo Akhir over all SKUs
   of the location and period, with the same "adds up" check as the rows.

Non-goals
- Cost, value, margin, profit (ERP). Any stock value column.
- Min/max, low/overstock lists, suggested quantity (slice 2).
- "Create a request / transfer" from any list (the logistics app will plan deliveries).
- Warehouse sales figures (warehouses do not sell). Warehouses get the in-transit column only.
- A new chart or dashboard tile. Ikhtisar (the all-locations matrix) is unchanged.
- POS tablet changes. No OTA, no APK.

Anti-goals (would make this a failure even if it works)
- The two screens (A and B) showing different numbers for the same outlet+variant.
- Flagging stock as dead the week it was delivered (a newly listed product or a new outlet).
- Making the outlet table too wide to read on a laptop.
- A slow page: the cross-outlet list must stay fast at the 4.5x load-test volume.

## 4. Approaches considered

- **A. Columns on the per-outlet stock view only.** Least work, where staff already look and set PAR;
  one outlet at a time, no cross-outlet view.
- **B. A new tab of cross-outlet problem lists only.** Good for head office; a second stock screen,
  in-transit and PAR apart from the stock table.
- **C. New tabs under Laporan.** Splits inventory across two menus; the report date filters do not fit
  "as of now" figures. Rejected.
- **Chosen: A + B [OWNER 2026-12-02]**, split by job so they do not repeat each other: A is one outlet's
  full picture (every product, two new columns); B shows only the rows that need action, across outlets
  (dead stock now, low/overstock in slice 2). Both read the same server calculation.

## 5. Definitions (the one calculation behind A and B)

All per location + product + variant size.

- **Dalam perjalanan [CLAUDE]:** sum of `transfer_items.sent_qty` over transfers with `status =
  'in_transit'` and destination = the location (outlet or warehouse). Stock has already left the source
  (`transfer_out` at send) and arrives at receive (`transfer_in`, the received qty), so this is exactly
  the quantity on the road. Requisitions not yet shipped are not in transit (slice 2 may count them as
  "outstanding").
- **Till outflow [CLAUDE, after the builder check]:** units that left through the till on sales that
  were **not voided**: sold lines, reward lines and the per-sale giveaway item (it depletes stock the same
  way), counted at the sale's time and outlet; **minus** units refunded from that outlet's sales, counted
  on the refund day at the outlet that **made the sale**, even when the item was returned at another
  outlet (same rule as the owner's A18 decision for sales reports: the selling outlet's net drops).
  A voided sale drops out entirely, including void lines that put nothing back on the shelf
  (`skip_counted`, `gone`): it was not a sale. Why not simply ledger `sale - refund - void` rows: refund
  and void rows carry the time they happened, not the sale time (`service/ledger_hooks.go:31`,
  `service/void.go:440`); refund rows sit at the outlet that took the item back (A18); and a void writes
  a row only for lines it restocks (`service/void.go:442-462`). The builder picks the source tables
  (orders, refunds, voids, ledger) as long as the tests in section 8 pin these cases.
- **Average daily sales (Rata-rata jual/hari) [CLAUDE]:** till outflow over the last 30 days, divided by
  the number of days the outlet has been selling within those 30 days: from its first sale or its go-live
  count (an `opening` row with `ref_type 'stock_count'`; backfill openings with `ref_type 'backfill'` do
  **not** count), whichever is earlier, capped at 30, at least 1. Days are outlet business days in the
  outlet's timezone (`outlets.timezone`, `bizday.Zone`). So an outlet live for 10 days divides by 10, not
  30. Shown with one decimal ("1,2/hari"). A negative net shows 0.
- **Terakhir terjual (last sold) [CLAUDE]:** the time of the latest non-voided sale at that outlet that
  sold the variant as a sold or reward line (the giveaway item does not count as "sold"). "Belum pernah
  terjual" when none.
- **Hari persediaan (days of inventory) [CLAUDE]:** on hand / average daily sales, rounded down to whole
  days; "-" when the average is 0; "0" when on hand is 0 or below. On hand excludes in transit.
- **Stok mati (dead stock):** on hand > 0 **and** no till outflow (a non-voided sold or reward line, or
  the giveaway item) within the last N days
  **and** the variant has been **in stock** at the outlet for at least N days without a break: the start
  of its current stocked spell (the latest ledger row with `qty_before <= 0 AND qty_after > 0`; or its
  first row when it has always been above 0) is N or more days old **[CLAUDE, after the builder check]**.
  This stops a fresh delivery of a new product, a re-delivery after a stock-out, or a new outlet from
  being flagged; a top-up of stock that never ran out does not restart the clock. Backfill `opening` rows
  at 0 (`ledger/backfill.go:197-203`) do not start a spell. N = the cut-off. The giveaway item counts as
  moving stock: an item given away within N days is not dead.
- **Cut-off N:** `app_settings.dead_stock_days`, default 90 **[OWNER]**, editable by whoever can change
  Pengaturan (`manage_settings`), allowed 7 to 365 **[CLAUDE]**. On screen, a picker 30 / 60 / 90 / 180 /
  365 plus the saved value if it is not one of those; the picker changes the current view only and starts
  at the saved value **[CLAUDE]**.

## 6. What the user sees

### A. Stok Produk > outlet stock table (LocationStockView)

Outlet table today: Produk, Ukuran, SKU, Stok, Terakhir dihitung, PAR, Aksi (7 columns).
After **[CLAUDE]**: Produk, Ukuran, SKU, Stok, **Dalam perjalanan**, **Hari persediaan**, Terakhir
dihitung, PAR, Aksi (9). Average and last sold sit as a small second line under Hari persediaan (no hover,
so it works on touch screens too). A row that is dead stock carries a small "Stok mati" chip after the
product name. Above the table, next to search: a toggle "Hanya stok mati" with the day picker.

```
Stok outlet · 312 varian           [Cari produk / SKU...]  [ ] Hanya stok mati  [90 hari v]
Produk               Ukuran SKU        Stok  Dalam perj.  Hari persediaan        Terakhir dihitung  PAR
Amber Oud            30ml   AO-30        14        6      12 hari                3 hr lalu          5
                                                          1,2/hari · terjual kemarin
Tester Musk [Stok mati] 5ml TM-5         20        -      -                      2 bln lalu         -
                                                          0/hari · terjual 4 bln lalu
```

Warehouse table: gains only the **Dalam perjalanan** column (5 -> 6 columns).

### B. Stok Produk > new sub-tab "Daftar Stok"

Sub-tabs become: Ikhtisar, Pergerakan, Kartu Stok, **Daftar Stok**. Slice 1 has one list, **Stok mati**
(slice 2 adds Stok rendah and Stok berlebih as list choices on the same tab).

```
Daftar Stok
[Stok mati]                    Outlet [Semua outlet v]  Batas [90 hari v]  [Cari...]  [Ekspor CSV]
128 varian · 1.240 unit · 23 outlet
Outlet   Produk        Ukuran SKU    Stok  Dalam perj.  Terakhir terjual          Terakhir dihitung
BSD      Tester Musk   5ml    TM-5     20      -        4 bln lalu (126 hari)     2 bln lalu
LWB      Amber Oud     100ml  AO-100    6      -        Belum pernah terjual      1 bln lalu
```

- Rows: dead-stock outlet+variants, sorted by days since last sale, longest first ("never sold" before
  everything, ordered by how long the variant has been at the outlet), then by stock, highest first
  **[CLAUDE]**. Paged like the other inventory lists.
- Outlet filter **[OWNER 2026-12-02: one outlet at a time for partly-covering Manajer]**: admins and
  "Semua Outlet" Manajer get "Semua outlet" or any one outlet. A Manajer who covers only some outlets picks
  one of their outlets at a time, as on every other screen (no "all my outlets" view, no new
  coverage logic). The list never shows an uncovered outlet. Uses the existing `scope()` rules
  (`handlers/handlers.go:95-117`).
- Clicking a row opens Kartu Stok for that outlet and SKU (existing `kartuStokUrl`).
- Ekspor CSV: the same rows and columns plus days since last sale, all pages, with the same row cap as the
  movement exports **[CLAUDE]**.
- Summary line counts variants, units and outlets of the filtered list (no value).

### Pergerakan total line

A bold last row "Total" under the table: Saldo Awal, each bucket and Saldo Akhir summed over **all** SKUs
of the location, period and search (not just the page), with the same mismatch flag the rows carry. The
CSV export gets the same total row **[CLAUDE]**.

### Pengaturan

In the settings section that holds "Persetujuan stok" (`inventory_approval_required`): a number field
"Batas stok mati (hari)", 7-365, default 90, hint "Stok yang tidak terjual selama ini dianggap stok mati
di Daftar Stok dan di tabel stok outlet."

## 7. Constraints

- Backend Go (read repo `backend/internal/read`, handlers, routes in `server/server.go`); OpenAPI in
  `backend/api/openapi.yaml` with generated Go and TS types (`corepack pnpm gen:check`; codegen gate test
  lists in `scripts/ci/codegen_gate.py` if a new top-level test lands in `internal/api` or
  `internal/codegen`).
- Permission: the reads need `manage_inventory` like the other inventory reads; the setting needs
  `manage_settings`. Outlet scope follows the caller's coverage (`X-Outlet-Id` / scope helpers).
- One migration: `app_settings.dead_stock_days integer NOT NULL DEFAULT 90 CHECK (between 7 and 365)`.
  Number assigned at build time; check the latest number on origin right before merge (0108 is the latest
  today).
- Read-only feature: no stock write, no ledger write, no ERP relay change, no POS change.
- Indexes available: `stock_movements (location_type, location_id, product_id, variant_size, seq)`,
  `(location_type, location_id, recorded_at, seq)`, `(occurred_at)`; `transfers(status)`.
- Volume: ~40 outlets, ~375 variants, ~600 sales/day today; the load test is ~4.5x. The cross-outlet list
  must be paged and its query checked with `EXPLAIN ANALYZE` on load-test-sized data.
- UI: match the live Backoffice Kertas & Emas inventory screens and compare side by side before review
  (design-fidelity rule).

## 8. Left to the builder

- Endpoint shapes and names (one per-location "stock health" read merged into the table like
  last-counted; one cross-outlet dead-stock list + export; a `totals` object on the Pergerakan summary
  response). The two screens must use one shared server function for the definitions in section 5.
- Whether a new index is needed, after measuring.
- Exact copy of hints and empty states, in the existing Backoffice voice.
- Not fully "reused as is" (builder check): `GET /inventory/last-counted` reads only the active outlet
  (`handlers/last_counted.go:10-21`), so list B needs a per-outlet or multi-outlet variant; and Kartu Stok
  only allows the active outlet (`handlers/inventory_movements.go:44-53`) while `StockCard.tsx:105` sends
  no `X-Outlet-Id`, so the click-through from list B must send that row's outlet id the way
  `stockio/outletOpts.ts` does.
- Tests: backend unit + PostgreSQL integration (the definitions in section 5 each need a case: refund and
  void netting, a voided sale with a `skip_counted` line drops out entirely, a cross-outlet return lowers
  the selling outlet and not the returning one, giveaway counted in outflow and as movement for dead
  stock but not in last sold, new-outlet day divisor, a backfill opening does not set the divisor, newly
  listed variant not dead, re-delivery after a stock-out not dead, a top-up of never-empty stock still
  dead, coverage limits the list, in-transit sums only `in_transit` to that destination),
  Backoffice unit tests for formatting, and a Chromium scenario if an existing inventory scenario touches
  the changed table.

### What was chosen (built 2026-12-03)

- Endpoints:
  - `GET /api/v1/inventory/stock-health`: per location, merged into the outlet table like last-counted, with optional `deadDays`.
  - `GET /api/v1/inventory/dead-stock` and `GET /api/v1/inventory/dead-stock/export` (`stok-mati.csv`), cross-outlet, with `outletId` (one outlet, or `all` for admins and "Semua Outlet" managers), `deadDays`, paging and search.
  - A `totals` object on the Pergerakan summary response, plus a Total row in its CSV.
  - Both screens share one server function, `read.StockHealth`.
- Setting: `app_settings.dead_stock_days`, migration 0110, default 90, range 7–365. Pengaturan card "Stok mati". The on-screen picker offers 30/60/90/180/365.
- Index: none added. The partial index on sales was measured and did not help; see `docs/qa/2026-12-02-inventory-reports-explain.md`. Speed instead comes from:
  - skipping the sales/refunds aggregation on dead-stock-only reads (that list does not show sold-30);
  - a 31-day bound on the refund lookup;
  - forcing custom query plans (the same prelude as order search), because pgx's cached generic plan took 1.2 s.
  Measured on the load DB: list about 0.3–0.7 s (target 1 s), stock-health about 0.11 s (target 0.3 s).
- Kartu Stok click-through from Daftar Stok sends that row's outlet id (`X-Outlet-Id`) the way `stockio/outletOpts.ts` does.
- Layout at 1366 px:
  - SKU and the "Hari persediaan" sub-lines never wrap.
  - The "Stok mati" chip moves whole below the name when it does not fit.
  - The PAR input keeps 80 px.
  - The row "Stok masuk/keluar" action is icon-only (with an aria-label and title) below 1440 px, with its text label at 1440 px and wider.
  - "Hanya stok mati" uses the shared `ui/Switch`.
- Local proof: `docs/qa/2026-12-02-inventory-reports-local.md` (8 fixture variants at N=30 and N=90, screenshots side by side with the existing screens).

## 9. Release shape

Backend first (migration + new read endpoints; the old Backoffice ignores them), then Backoffice. No POS,
no OTA. Rollback: the previous backend revision (the migration only adds a defaulted column).
