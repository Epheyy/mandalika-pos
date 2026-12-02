# Inventory reports without cost (slice 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An outlet's stock table shows what is on the road to it and how long its stock lasts. A new cross-outlet
"Daftar Stok" tab lists dead stock. Pergerakan gets a Total row that adds up. Nothing shows cost.

**Architecture:**
- **One read function.** `read.StockHealth` derives every per outlet+variant figure in spec §5 from
  `outlet_variant_stock`, `transfers`, `stock_movements`, `order_refunds` and `order_voids`.
  - A: `GET /inventory/stock-health` calls it for one outlet. Warehouses go through the shared in-transit query only.
  - B: `GET /inventory/dead-stock` and its CSV export call it across outlets, dead rows only, paged.
- **Pergerakan.** A `totals` object on the summary response and a Total row in its CSV, both from one
  `MovementLedgerTotals` function.
- **Setting.** Migration 0109 adds `app_settings.dead_stock_days`.
- **Scope.** Read-only. No ledger, ERP, POS or OTA change.

**Tech Stack:** Go (chi, pgx), OpenAPI-first codegen (`go run ./cmd/codegen`, `openapi-typescript` → `packages/api`),
PostgreSQL 18, React + Tailwind Backoffice, Vitest, Playwright (Chromium gate).

**Spec:** `docs/plans/2026-12-02-inventory-reports-spec.md` (approved 2026-12-02).

## Open points for Claude

None block the build. The spec's choices that needed a reading are rulings R1–R13 below. They're kept out of
this section because each one has a buildable answer.

## Global Constraints

- No cost, stock value, margin or profit field anywhere: API, screen or CSV (spec §2).
- Light "Kertas & Emas" theme only, no dark variant. No PIN anywhere.
- Dead-stock cut-off `app_settings.dead_stock_days`: default **90**, allowed **7–365**, write gate `manage_settings`.
  - Absent on update leaves the stored value untouched (the present-only pattern of `voidWindowDays`).
  - Bounds message (verbatim): `Batas stok mati harus 7–365 hari.`
- On-screen picker: **30 / 60 / 90 / 180 / 365**, plus the saved value when it isn't one of those. It starts at
  the saved value and changes the current view only.
- Average window: **30** outlet days (today and the 29 days before it). Divisor: `LEAST(30, GREATEST(1, today − startDay + 1))`.
- Days are calendar days in the outlet zone: `COALESCE(outlets.timezone,'Asia/Jakarta')` in SQL, the same rule as
  `business_date_at` (0059) and `bizday.Zone`. Every read takes `now time.Time` as a parameter and never calls `time.Now()` itself.
- Reads need `manage_inventory`, in the same route group as `/inventory/last-counted` (`server/server.go:372`).
- Scope:
  - A (per location): `h.movementLocation` (`handlers/inventory_movements.go:76`). Admin reaches any location.
    Others reach only their active outlet (`X-Outlet-Id`) and any warehouse.
  - B (list): `scope(r)` (`handlers/handlers.go:95-117`). `?outletId=all` or a covered id. A restricted manager is
    clamped to the active outlet. A non-uuid `outletId` other than `all` → 400 `outletId tidak valid`.
- Read-only: no stock, ledger, outbox, ERP relay or POS change. No read cache for the new endpoints (like `LedgerMovementSummary`).
- Migration: `0109_dead_stock_days.sql`. 0109 is the next number today. Re-check the latest on `origin/prod-hardening`
  right before merge and renumber if needed. Start it with `SET LOCAL lock_timeout = '5s';`.
- OpenAPI first, then `go run ./cmd/codegen` and `corepack pnpm gen:check`. Optional fields are omitted, never
  `nullable: true` (codegen drops `nullable` on `$ref`).
- New Postgres checks go in a new gate `("IR", "TestInventoryReportsPostgres", 26491, "ir")` in
  `scripts/ci/postgres_gate.py` (`GATES`, after SIO), plus `gatePool(t, "IR", 26491)`. Pergerakan totals go in the existing MV gate.
  - Run with: `python scripts/ci/postgres_gate.py --go-runner docker --only IR --output artifacts/postgres/ir.json`
- A new top-level Go test in `internal/api` or `internal/codegen` must also be listed in `scripts/ci/codegen_gate.py`.
  This plan adds none there.
- Any `package.json` change ships with an updated `pnpm-lock.yaml`. This plan expects none.
- CSV caps reuse the movement-export constants: `movementExportMaxRows` = 100000 (413 above) and `movementExportTimeout`.

## Review Focus

1. **Outlet-zone day boundaries.** A variant whose stocked spell started exactly N outlet-days ago is dead; one at N−1
   days is not. An outlet live 10 days (go-live today−9) divides by 10. A WITA outlet near midnight uses its own day.
   Task 2 tests `dead_boundary_day_n`, `divisor_new_outlet_ten_days`, `divisor_wita_midnight`.
2. **Void and refund netting at the wrong outlet.** A voided sale with a `skip_counted` line keeps its sale row in the
   ledger but must drop out of the outflow, last sold and dead-stock movement. A cross-outlet return (A18) lowers
   the selling outlet, not the returning one. Task 2 tests `net_void_skip_counted_drops_out`, `net_cross_outlet_return_lowers_seller`.
3. **A fresh or re-delivered variant flagged dead.** A new variant delivered 10 days ago with N=90 is not dead. A
   re-delivery after a stock-out restarts the clock. A top-up of never-empty stock doesn't. A 0→0 backfill opening
   followed by a delivery starts the spell at the delivery. Task 2 tests `dead_new_variant_not_dead`,
   `dead_redelivery_after_stockout_not_dead`, `dead_topup_still_dead`, `dead_backfill_zero_then_delivery`.
4. **Pergerakan Total summing only the visible page** or ignoring the search. Task 4 test `totals_cover_all_pages_and_search`.
5. **A restricted manager reaching an uncovered outlet** through `?outletId=all`, another outlet's id or a junk id. Task 3 test `list_scope`.

## Rulings (Claude, 2026-12-02; owner can overrule)

| # | Ruling | Cost if wrong |
|---|---|---|
| R1 | **Sale side** = ledger rows `kind='sale' AND ref_type='order' AND location_type='outlet'`. This covers sold lines, reward lines (plain `order_items`, `service/order.go:62-67`) and the `giveaway:<orderId>` row. Lines that never moved stock are absent. Voided = `EXISTS order_voids v WHERE v.order_id = m.ref_id`. | A source switch inside one function. |
| R2 | **Refund side** = `order_refund_items ri JOIN order_refunds r JOIN stock_movements sm ON sm.dedupe_key = 'sale:'||ri.order_item_id`, at `sm.location_id` (the selling outlet), dated `r.refunded_at`. All refunded units count, whatever `restocked` says (0077:108: legacy rows misuse it). Voided orders are excluded here too (void needs `status='completed'`, `service/void.go:244`, so this is defensive). | — |
| R3 | Windows use instants: `occurred_at` for ledger rows and `refunded_at` for refunds, against the outlet-zone start of day. There is no upper bound, so a future-skewed row counts as recent. | A row on a day edge in a skewed tablet clock. |
| R4 | **Selling-days start** = the earlier of the outlet's first sale row (lowest `seq`, voided or not) and its first `opening` row with `ref_type='stock_count'`. No start (no sale, no go-live) → divisor 1. Outflow is 0 then anyway. | — |
| R5 | **Days of inventory** = `onHand*sellingDays/soldLast30` in integer division, never computed from the rounded average. No net sales → absent, shown `-`, even when on hand ≤ 0. Otherwise on hand ≤ 0 → 0. | One label. |
| R6 | **Spell start** uses `occurred_at`, so a backdated Stok Masuk counts from its transaction day. A variant with no ledger row at the outlet is never dead. | A backdated delivery dead up to 7 days early. |
| R7 | A 0→+ backfill opening (`ledger/backfill.go:194-203`, `qty_before` = 0, `qty_after` = live) counts as a spell start. So the list stays empty until N days after each outlet's ledger start. | The live test DB started fresh on 2026-11-20. Daftar Stok and the "Stok mati" chip will be empty at release: about 2026-12-20 is the first date anything can show at 30 days, about 2027-02-18 at the default 90. Tell the owner before the walkthrough. |
| R8 | "Semua outlet" = active outlets (`outlets.is_active`), as Ikhtisar does. A named inactive outlet still answers. | One filter. |
| R9 | Never-sold rows sort by `stockedSince` (the spell start), oldest first. Then rows with a sale by `daysSinceSale` desc, then `stock` desc, then outlet name, product name, size (stable paging). | Sort order. |
| R10 | B's "Terakhir dihitung" uses the live A label (`lastCountedLabel`, `DD/MM/YYYY · N hari`), not the spec mock's "2 bln lalu", so A and B read the same. | One label. |
| R11 | The new setting is its own card "Stok mati" right after "Persetujuan stok" in the same settings section (card id `deadstock`). | Moving one card. |
| R12 | A row click in B opens Kartu Stok for that outlet and SKU. The range runs from the outlet-zone day of `lastSoldAt` (or of `stockedSince` when never sold) to today, so the last sale is in view. | Range defaults. |
| R13 | The "latest" sale, 0→+ row and first row are picked by ledger `seq` (insert order), not by the largest `occurred_at`, so each is one index probe. An offline sale synced late can therefore be "last sold" over a slightly later-timed one. | A few minutes on "Terakhir terjual". |

---

### Task 1: Dead-stock setting (migration 0109, settings read/write, Pengaturan field)

**Files:**
- Create: `backend/internal/db/migrations/0109_dead_stock_days.sql`
- Modify: `backend/api/openapi.yaml` (`AppSettings.deadStockDays`, next to `voidWindowDays` at ~2545). Regenerate `backend/internal/api/api.gen.go` and `packages/api`.
- Modify: `backend/internal/write/settings.go` (field ~74, bounds ~94, update ~158), `backend/internal/read/settings.go:13-31`
- Create: `backend/internal/write/settings_dead_stock_test.go`
- Modify: `apps/backoffice/src/lib/inputRules.ts` (+ `inputRules.test.ts`), `apps/backoffice/src/screens/settings/settingsDiff.ts` (+ test), `useSettingsDraft.ts:69`, `apps/backoffice/src/screens/SettingsScreen.tsx` (after the "Persetujuan stok" card, ~128-133)
- Test (PG): `backend/internal/handlers/inventory_reports_integration_test.go` (new, `TestInventoryReportsPostgres`) and `scripts/ci/postgres_gate.py` (IR line)

**Interfaces:**
- Produces (SQL): `ALTER TABLE app_settings ADD COLUMN dead_stock_days integer NOT NULL DEFAULT 90 CHECK (dead_stock_days BETWEEN 7 AND 365);`
- Produces (API): `AppSettings.deadStockDays` integer, minimum 7, maximum 365, description "Dead-stock cut-off in days. Absent on update = untouched."
- Produces (Go): `UpdateAppSettings` input `DeadStockDays *int \`json:"deadStockDays"\``. Bounds are checked before the transaction.
- Produces (TS): `MIN_DEAD_STOCK_DAYS = 7`, `MAX_DEAD_STOCK_DAYS = 365`, `deadStockDaysError(v: number): string | null`. `'deadStockDays'` goes in `PRESENT_ONLY_KEYS`. Field row `{ path: 'deadStockDays', card: 'deadstock', label: 'Batas stok mati', kind: 'num', unit: ' hari', fallback: 90 }`. `CardId` gains `'deadstock'`.

- [ ] **Step 1: Failing tests.**
  - `TestUpdateAppSettingsDeadStockDaysBounds` (write package, nil repo, like `TestSettingsVoidWindowBounds` at `handlers/orders_void_test.go:65`): 6, 366, 0 and -1 → error containing `Batas stok mati harus 7–365 hari.`
  - New gate file `TestInventoryReportsPostgres` with subtest `setting_dead_stock_days`:
    - a fresh row reads 90;
    - an update with 120 stores it;
    - an update without the key leaves 120;
    - 400 is refused and the value stays 120;
    - a direct `UPDATE app_settings SET dead_stock_days=6` fails with SQLSTATE 23514.
  - Vitest:
    - `deadStockDaysError(90) === null`, `deadStockDaysError(6)` and `(366)` and `(NaN)` and `(12.5)` → the message;
    - `settingsDiff` reports a `deadStockDays` change and `buildSaveBody` sends it only when touched (mirror `settingsDiff.test.ts:94`).
- [ ] **Step 2: Run, expect FAIL.**
  - `cd backend && go test ./internal/write/ -run DeadStockDays`
  - `python scripts/ci/postgres_gate.py --go-runner docker --only IR --output artifacts/postgres/ir.json`
  - `corepack pnpm --filter @mandalika/backoffice test -- inputRules settingsDiff`
- [ ] **Step 3: Implement.**
  - The IR line in `GATES` (`scripts/ci/postgres_gate.py`, after SIO). The new test file starts with
    `gatePool(t, "IR", 26491)` and this subtest only. Task 2 adds the sale, refund and void fixture.
  - Migration and OpenAPI, then codegen.
  - Add `'deadStockDays',dead_stock_days` to the `AppSettings` JSON. Add the present-only write.
  - Backoffice: a `SettingsCard` "Stok mati" (R11) with `<Input label="Batas stok mati (hari)" type="number" min={7} max={365} step={1}>`.
    - Hint (verbatim): `Stok yang tidak terjual selama ini dianggap stok mati di Daftar Stok dan di tabel stok outlet.`
    - The error comes from `deadStockDaysError`, and the "Sebelumnya" line copies `voidWindowDays`.
    - `useSettingsDraft` blocks saving on the error, like `voidWindowError`.
  - Present-only is what keeps the value when the OLD Backoffice saves Pengaturan during the backend-first window.
    Say so in the code comment.
- [ ] **Step 4: Run, expect PASS.** The same commands, plus `go vet ./...`, `go run ./cmd/codegen -check` and `corepack pnpm gen:check`.
- [ ] **Step 5: Commit** `feat(inventory): dead-stock cut-off setting (migration 0109)`.

### Task 2: Shared stock-health calculation + per-location endpoint (backend)

**Files:**
- Create: `backend/internal/read/stock_health.go` (`StockHealth`, `InTransit`, SQL), `backend/internal/read/stock_health_calc.go` + `stock_health_calc_test.go` (pure Go)
- Create: `backend/internal/handlers/stock_health.go` (`GetStockHealth`, `parseDeadDays`)
- Modify: `backend/internal/server/server.go` (route after `/inventory/last-counted`, line 372)
- Modify: `backend/api/openapi.yaml` (path + schemas), regenerate. `packages/api/src/client.ts` (`getStockHealth`).
- Test: `backend/internal/handlers/inventory_reports_integration_test.go`

**Interfaces:**
- Produces (Go):
  - `type HealthQuery struct { OutletID string; AllOutlets bool /* explicit; "" with false is an error, never "every outlet" */; DeadDays int; Now time.Time; DeadOnly bool; Search string; Offset int; Limit *int /* nil = all */ }`
  - `type HealthRow struct { OutletID, OutletName, ProductID, ProductName, VariantSize, Sku string; Barcode *string; Stock, InTransit, SoldLast30, SellingDays int; LastSoldAt *time.Time; DaysSinceSale *int; StockedSince *time.Time; Dead bool; LastCountedAt *time.Time }`
  - `type HealthSummary struct { Variants, Units, Outlets int }`
  - `func (r *Repo) StockHealth(ctx context.Context, q HealthQuery) (rows []HealthRow, total int, sum HealthSummary, err error)`: the only implementation of spec §5. `StockedSince` and `LastCountedAt` are filled only when `DeadOnly`.
  - `func (r *Repo) InTransit(ctx context.Context, locType, locID string) (map[[2]string]int, error)`: keyed by {productId, variantSize}. `StockHealth` uses the same SQL fragment `inTransitSQL`.
  - `func DaysOfInventory(stock, soldLast30, sellingDays int) *int` (R5).
  - `func (h *Handlers) GetStockHealth(w http.ResponseWriter, r *http.Request)`; `func (h *Handlers) parseDeadDays(w http.ResponseWriter, r *http.Request) (days, saved int, ok bool)`. An absent `deadDays` means the saved value. Bad input → 400 with the bounds message.
- Produces (HTTP): `GET /api/v1/inventory/stock-health?locationType=outlet|warehouse&locationId=<uuid>&deadDays=<7..365>`, operationId `getStockHealth`.
  - Response: `StockHealthResponse { data: StockHealthRow[], deadDays: int, savedDeadDays: int, windowDays: int }`.
  - `StockHealthRow`:
    - required: `productId` (uuid), `variantSize`, `inTransit` (int);
    - outlet only, always present for an outlet: `soldLast30` (int ≥ 0), `sellingDays` (int 1..30), `dead` (boolean);
    - optional: `daysOfInventory` (int), `lastSoldAt` (date-time), `daysSinceSale` (int).
  - Rows: an outlet returns every `outlet_variant_stock` key plus in-transit keys. A warehouse returns in-transit keys only (`inTransit` only).
- Produces (TS): `export type StockHealthParams = Query<'getStockHealth'>`;
  `getStockHealth: (params: StockHealthParams, opts?: RequestOptions) => Promise<StockHealthResponse>`.
  Task 3 adds `DeadStockParams = Query<'listDeadStock'>` and `DeadStockExportParams = Query<'exportDeadStock'>` the same way.
- Handler mapping: `daysOfInventory = DaysOfInventory(row.Stock, row.SoldLast30, row.SellingDays)`, omitted when nil.

**SQL shape** (the algorithm the tests pin; `$now`, `$days`):
```
o    : outlets in scope; z = COALESCE(timezone,'Asia/Jakarta'); today = ($now AT TIME ZONE z)::date;
       w30 = ((today-29)::timestamp AT TIME ZONE z); wN = ((today-$days+1)::timestamp AT TIME ZONE z)
sale : stock_movements m WHERE kind='sale' AND ref_type='order' AND location_type='outlet'
       AND NOT EXISTS (order_voids v WHERE v.order_id = m.ref_id)                      -- R1
window sums (one GROUP BY per outlet over its window rows, bounded via stock_movements_loc_recorded
             (recorded_at >= w30 - 7 days) and re-filtered on occurred_at >= w30; never a per-key LATERAL):
  out30        = Σ -m.qty (sale)  −  Σ ri.quantity (R2, order_refunds filtered on refunded_at >= w30 first)
  soldLast30   = GREATEST(out30, 0)
  sellingDays  = LEAST(30, GREATEST(1, today - (start AT TIME ZONE z)::date + 1)), start per R4 (else 1)
point probes per key (outlet, product, size) from outlet_variant_stock (∪ in-transit keys), each one
             ORDER BY seq DESC|ASC LIMIT 1 on stock_movements_loc_variant, then compare that row's occurred_at:
  lastSale     = latest non-voided sale row, giveaway included        → moved = lastSale.occurred_at >= wN
  lastSold     = latest non-voided sale row, dedupe_key NOT LIKE 'giveaway:%' → lastSoldAt (R13), daysSinceSale
                 = today - (lastSoldAt AT TIME ZONE z)::date
  lastCross    = latest row with qty_before <= 0 AND qty_after > 0
  firstRow     = earliest row
  dead         = stock > 0 AND NOT moved                       -- checked first: fails fast for selling keys
                 AND (lastCross IS NULL OR lastCross.occurred_at < wN)
                 AND firstRow.occurred_at < wN                  -- ⇔ spell start ≥ N days old
  stockedSince = COALESCE(lastCross, firstRow).occurred_at     (DeadOnly only)
inTransitSQL : Σ ti.sent_qty FROM transfers t JOIN transfer_items ti ON ti.transfer_id=t.id
               WHERE t.status='in_transit' AND (t.dest_outlet_id = loc OR t.dest_warehouse_id = loc)
```
The first-sale probe (R4) uses `stock_movements_loc_seq`. No probe reads the whole history of a key: the `seq`
index can't range on `occurred_at`, so every time test is made on the one row a probe returns.

- [ ] **Step 1: Failing tests.**
  - `TestDaysOfInventory` (pure):
    - `(14,35,30)` → 12; `(5,3,1)` → 1; `(7,3,10)` → 23;
    - `(0,5,30)` → 0; `(-2,5,30)` → 0;
    - `(10,0,30)` → nil; `(0,0,30)` → nil.
  - IR subtests. Fixtures:
    - The world, `sell`, the A18 cross-outlet `cross` and the void helpers are copied from `TestCrossOutletRefundPostgres`
      and `TestVoidPostgres` (`void_counted_after_skip`, `void_integration_test.go:538`). The giveaway setting comes from `TestGiveawayPostgres`.
    - Rows are aged with direct test-setup UPDATEs on `stock_movements.occurred_at` and `order_refunds.refunded_at`.
      `TestStockMovementsIsAppendOnly` scans non-test sources only (`ledger/ledger_guard_test.go:41`).
    - Ledger rows that need a chosen `qty_before`/`qty_after` are inserted with `ledger.Record` in a test transaction.
      Insert them in chronological order: the probes go by `seq` (R13), and aging with `UPDATE occurred_at` doesn't reorder them.
    - Each case calls `rd.StockHealth` with a fixed `now`, and one case also goes over HTTP.

    Subtests:
    - `net_refund_and_void`: sell 5 then refund 2 → `soldLast30` 3. A second sale of 4, voided with restock → still 3.
    - `net_void_skip_counted_drops_out`: stock delivered at today−200. A sale of 6, a count completed after it, then a
      void choosing `skip_counted`; the sale row is aged to today−10. Result: `soldLast30` 0, `lastSoldAt` absent,
      and with N=90 the variant is dead (the voided sale is not movement).
    - `net_cross_outlet_return_lowers_seller`: sell 3 at X, return 1 at Y (A18) → X `soldLast30` 2, Y 0.
    - `giveaway_moves_but_never_sold`: stock delivered at today−200, and the only outflow is giveaway rows within N →
      `soldLast30` counts them, `dead` false, `lastSoldAt` absent.
    - `divisor_new_outlet_ten_days`: go-live opening at today−9 (outlet zone), 20 units sold → `sellingDays` 10.
    - `divisor_backfill_does_not_count`: only a `ref_type='backfill'` opening at today−20 plus one sale at today−4 → `sellingDays` 5.
    - `divisor_wita_midnight`: an `Asia/Makassar` outlet, `now` = D 15:30Z (D 23:30 WITA), go-live opening at
      D−1 16:10Z (D 00:10 WITA, still D−1 in WIB) → `sellingDays` 1.
    - `dead_boundary_day_n`: N=90, stock 5, last 0→+ row at today−90 (start of that day), no sale → dead. The same at today−89 → not dead.
    - `dead_new_variant_not_dead`: delivered (0→10) at today−10, N=90 → not dead.
    - `dead_redelivery_after_stockout_not_dead`: 0→8 at today−200, sold to 0 at today−150, 0→6 at today−5 → not dead.
    - `dead_topup_still_dead`: 0→8 at today−200, top-up 8→12 at today−5, no sale for 200 days → dead.
    - `dead_backfill_zero_then_delivery`: a backfill opening 0→0 at today−300, then 0→4 at today−20 → not dead.
      Move the delivery to today−95 → dead.
    - `dead_no_ledger_rows_never_dead`: stock 3 with no ledger row → not dead.
    - `in_transit_only_in_transit_to_dest`: transfers to outlet A (in_transit 4, draft 9, completed 7, cancelled 5) → A in transit 4.
      One in_transit to warehouse W with 6 → W 6, A unaffected.
    - `http_stock_health`:
      - admin outlet A → 200 with `deadDays` 90 and `savedDeadDays` 90; `deadDays=6` → 400 bounds message;
      - a manager of A with `X-Outlet-Id` A, asking for outlet B → 403;
      - a warehouse → rows carry only `inTransit`;
      - without `manage_inventory` → 403.
- [ ] **Step 2: Run, expect FAIL.**
  - `go test ./internal/read/ -run DaysOfInventory`
  - The IR gate command (Global Constraints).
- [ ] **Step 3: Implement.** OpenAPI and codegen first, then `stock_health_calc.go`, `StockHealth`, the handler and
  the route. The handler uses `h.movementLocation` for scope and zone, then `parseDeadDays`, then
  `StockHealth{OutletID: locID, Now: time.Now(), Limit: nil}` for an outlet, or `InTransit` for a warehouse.
- [ ] **Step 4: Run, expect PASS**, plus `go vet ./...` and `corepack pnpm gen:check`.
- [ ] **Step 5: Commit** `feat(inventory): stock health read (in transit, 30-day sales, days of inventory, dead stock)`.

### Task 3: Cross-outlet dead-stock list + CSV (backend)

**Files:**
- Modify: `backend/internal/handlers/stock_health.go` (`ListDeadStock`, `ExportDeadStock`, `deadStockCSVRow`)
- Modify: `backend/internal/read/last_counted.go` (extract `lastCountedSQL` for one or many outlets; `LastCounted` keeps its contract)
- Modify: `backend/internal/server/server.go`, `backend/api/openapi.yaml`, `packages/api/src/client.ts`
- Test: IR gate

**Interfaces:**
- Produces (HTTP):
  - `GET /api/v1/inventory/dead-stock?outletId=<uuid|all>&deadDays=&q=&page=&limit=`, operationId `listDeadStock`.
    - Response: `DeadStockResponse { data: DeadStockRow[], meta: Meta, summary: DeadStockSummary, deadDays: int, savedDeadDays: int }`.
    - `DeadStockRow`:
      - required: `outletId`, `outletName`, `productId`, `productName`, `variantSize`, `sku`, `stock`, `inTransit`, `stockedSince` (date-time);
      - optional: `barcode`, `lastSoldAt`, `daysSinceSale`, `lastCountedAt`.
    - `DeadStockSummary { variants: int, units: int, outlets: int }`, counted over the filtered list across all pages.
  - `GET /api/v1/inventory/dead-stock/export` (same filters, no page), operationId `exportDeadStock`, `text/csv`, file `stok-mati.csv`.
    - Header: `outlet,produk,ukuran,sku,barcode,stok,dalam_perjalanan,terakhir_terjual,hari_sejak_terjual,terakhir_dihitung`.
    - Dates are `YYYY-MM-DD` in the outlet zone; empty when absent. Cells go through `csvimport.GuardCell`.
    - Over 100000 rows → 413 `ekspor melebihi 100000 baris; persempit filter`.
- Produces (Go): `func (h *Handlers) ListDeadStock(w, r)`, `func (h *Handlers) ExportDeadStock(w, r)`. Both call `StockHealth{DeadOnly: true, …}` with the R9 order.
- Produces (TS): `listDeadStock(params: DeadStockParams): Promise<DeadStockResponse>`, `exportDeadStock(params: DeadStockExportParams): Promise<string>`.

- [ ] **Step 1: Failing IR subtests.**
  - `list_sort_and_summary`: dead rows at X and Y, including a never-sold one. The order follows R9. `summary` equals
    {rows, Σ stock, distinct outlets} across two pages (`limit=1`), and `meta.total` is the same.
  - `list_matches_stock_health`: for one outlet+variant, `stock`, `inTransit`, `lastSoldAt` and `daysSinceSale` are
    equal in `/dead-stock` and `/stock-health` (anti-goal 1).
  - `list_last_counted_per_outlet`: completed counts at X (T1) and Y (T2) → each row carries its own outlet's time.
    An outlet with only an open count → absent.
  - `list_scope`:
    - admin `?outletId=all` → X and Y;
    - restricted manager covering X: `?outletId=all` → only X; `?outletId=<Y>` → only X (clamped);
    - `?outletId=junk` → 400 `outletId tidak valid`;
    - all-outlets manager `?outletId=<Y>` → only Y;
    - a `manage_inventory` cashier-role token with no outlet → 403, never every outlet.
  - `list_search_and_days`: `q` matches name, SKU or barcode. `deadDays=30` returns more rows than 90.
  - `export_equals_list`: the CSV data rows equal the JSON rows in order, plus `hari_sejak_terjual`. The 413 branch
    is the cap check copied from the movement export and gets no test of its own.
- [ ] **Step 2: Run** the IR gate → FAIL.
- [ ] **Step 3: Implement.**
  - OpenAPI and codegen.
  - The list resolves `sc := scope(r)`. `noActiveOutlet(sc)` → the existing 403 before any read. `sc.CrossAll` →
    `AllOutlets: true`; else validate the uuid into `OutletID`. Then `parseDeadDays`, `pageLimit`, `StockHealth`, `meta`.
    The export does the same.
  - The export reads every row before the first byte, as `ExportMovementLedgerSummary` does (`inventory_movements_summary_export.go:33-71`).
  - `LastCountedAt` comes from `lastCountedSQL` joined on the page's outlet+variant rows only.
- [ ] **Step 4: Run, expect PASS**, plus `go vet ./...` and `corepack pnpm gen:check`.
- [ ] **Step 5: Commit** `feat(inventory): cross-outlet dead-stock list and CSV`.

### Task 4: Pergerakan totals (backend + Backoffice Total row)

**Files:**
- Modify: `backend/internal/read/movements.go:276-359` (extract the CTE into `movementSummaryCTE(...)`; add `MovementLedgerTotals`)
- Modify: `backend/internal/handlers/inventory_movements.go:312-326`, `backend/internal/handlers/inventory_movements_summary_export.go`
- Modify: `backend/api/openapi.yaml` (`MovementLedgerSummaryResponse.totals`, schema `MovementLedgerTotals`), regenerate
- Modify: `apps/backoffice/src/screens/inventory/MovementSummary.tsx`; Create: `MovementSummary.test.tsx` (render test)
- Test: `backend/internal/handlers/stock_movements_read_integration_test.go` (MV gate)

**Interfaces:**
- Produces (API): `MovementLedgerTotals { opening: int, buckets: MovementBuckets, masukGaransi: int, closing: int }`, all
  required. `MovementLedgerSummaryResponse.totals` is required.
- Produces (Go): `func (r *Repo) MovementLedgerTotals(ctx context.Context, w SeqWindow, locType, locID, q string) (api.MovementLedgerTotals, error)`.
  - It runs the same CTE as the rows, filtered by the same `q`.
  - It sums `opening` and `closing` over the matching SKUs, and sums the `grp` groups across SKUs by (kind, giveaway, warranty, src_wh).
  - It folds once with `foldGroups`, so the bucket mapping stays in `ledger.BucketOf` only.
- CSV: one last row `Total` in `produk`. `ukuran`, `sku` and `barcode` are empty, the numbers are the totals.
- Produces (TS): `bucketsDiff(totals)` is reused unchanged: the totals have the row's `opening`/`closing`/`buckets` shape.

- [ ] **Step 1: Failing tests.**
  - MV subtest `totals_cover_all_pages_and_search`:
    - three SKUs; `limit=1` pages 1–3 → `totals` equals the sum of the three rows field by field, including `masukGaransi`;
    - `q` matching one SKU → `totals` equals that row;
    - `opening + Σ buckets = closing` on totals;
    - the CSV's last line is `Total,,,,<opening>,…,<closing>,<garansi>`.
  - Vitest: a summary with `totals` renders a `Total` row whose cells equal `formatSigned` of each bucket.
    `bucketsDiff(totals) !== 0` shows the same mismatch marker the rows use.
- [ ] **Step 2: Run** `python scripts/ci/postgres_gate.py --go-runner docker --only MV` and the Vitest file → FAIL.
- [ ] **Step 3: Implement.**
  - Backend as above. `LedgerMovementSummary` sets `Totals`; the export appends the row.
  - Backoffice: a bold `<tfoot>` row `Total` under the table, with the same cell classes and mismatch flag as a data row.
  - It is hidden while the response has no `totals` (an older backend).
- [ ] **Step 4: Run, expect PASS**, plus `corepack pnpm gen:check` and the backoffice tests.
- [ ] **Step 5: Commit** `feat(inventory): Pergerakan total row over all SKUs`.

### Task 5: Outlet stock table additions (Backoffice A)

**Files:**
- Create: `apps/backoffice/src/screens/inventory/stockHealth.ts` + `stockHealth.test.ts`
- Create: `apps/backoffice/src/screens/inventory/StockHealthCells.tsx` (in-transit cell, days-of-inventory cell with its second line, the chip), so `LocationStockView.tsx` (273 lines) stays readable
- Modify: `apps/backoffice/src/screens/inventory/LocationStockView.tsx`

**Interfaces:**
- Consumes: `api.getStockHealth` (Task 2), `outletOpts` (`screens/stockio/outletOpts.ts`), `encodeSku`.
- Produces (TS):
  - `DEAD_DAY_CHOICES = [30, 60, 90, 180, 365] as const`; `deadDayOptions(saved: number): number[]` (sorted, saved included once).
  - `stockHealthIndex(rows: readonly StockHealthRow[]): Map<string, StockHealthRow>` keyed by `encodeSku`.
  - `inTransitLabel(n: number | undefined): string`: `'-'` for 0 or absent, else the number.
  - `avgDailyLabel(sold: number, days: number): string`. Values: `(35,30)` → `'1,2/hari'`, `(0,30)` → `'0/hari'`,
    `(30,10)` → `'3/hari'`, `(1,30)` → `'<0,1/hari'` (above 0 but rounds to 0).
  - `daysOfInventoryLabel(d: number | undefined): string`: `'-'`, `'0 hari'`, `'12 hari'`.
  - `relativeDaysLabel(n: number): string`: 0 `'hari ini'`, 1 `'kemarin'`, 2–29 `'N hari lalu'`, 30–364 `'⌊N/30⌋ bln lalu'`, ≥365 `'⌊N/365⌋ thn lalu'`.
  - `lastSoldLine(daysSinceSale: number | undefined): string`: `'terjual ' + relativeDaysLabel(n)` (`'terjual kemarin'`),
    or `'belum pernah terjual'`.
- Copy (exact):
  - outlet headers `['Produk','Ukuran','SKU','Stok','Dalam perjalanan','Hari persediaan','Terakhir dihitung','PAR','Aksi']`;
  - warehouse headers `['Produk','Ukuran','SKU','Stok','Dalam perjalanan','Aksi']`;
  - chip `Stok mati`; toggle `Hanya stok mati`; picker option `N hari`;
  - second line `<avg> · <lastSoldLine>`.

- [ ] **Step 1: Failing tests** for every function above, with the listed values, including `deadDayOptions(90)` →
  `[30,60,90,180,365]` and `deadDayOptions(45)` → `[30,45,60,90,180,365]`.
- [ ] **Step 2: Run** `corepack pnpm --filter @mandalika/backoffice test -- stockHealth` → FAIL.
- [ ] **Step 3: Implement.**
  - `usePolledQuery` of `getStockHealth({locationType, locationId, deadDays})`. An outlet passes `outletOpts(location.id)` (like `getLastCounted`, `LocationStockView.tsx:51-55`).
  - The picker starts at `savedDeadDays` from the first response. Changing it refetches with `deadDays`.
  - "Hanya stok mati" filters the already-searched rows on `dead`. Toggle and picker sit next to the search box, outlet only.
  - A failed or loading health read shows `—` in the new cells, never an error page (the `lastIdx` rule).
  - Rows missing from the index read as in transit 0, avg 0, never sold, not dead.
  - Warehouse: only the in-transit column.
  - Check the width at 1366 px: the table must not scroll sideways because of the new columns (anti-goal 3).
- [ ] **Step 4: Run** the backoffice tests and `corepack pnpm quality:ci` → PASS.
- [ ] **Step 5: Commit** `feat(backoffice): in-transit, days of inventory and dead-stock chip on the stock table`.

### Task 6: "Daftar Stok" tab + Kartu Stok click-through (Backoffice B)

**Files:**
- Create: `apps/backoffice/src/screens/inventory/DaftarStok.tsx`, `apps/backoffice/src/screens/inventory/daftarStok.ts` + `daftarStok.test.ts`
- Modify: `apps/backoffice/src/screens/inventory/StokProduk.tsx` (fourth tab `{ id: 'daftar', label: 'Daftar Stok' }`, slug `daftar-stok`)
- Modify: `packages/api/src/client.ts:581-588,1198-1208` (`listStockMovements`, `exportStockMovements`, `listMovementSkus` take `opts?: RequestOptions`)
- Modify: `apps/backoffice/src/screens/inventory/StockCard.tsx` (~105, ~126, the SKU picker call)

**Interfaces:**
- Consumes: `api.listDeadStock`, `api.exportDeadStock` (Task 3); `useOutlet()` (`outlet.tsx`: `outlets` is the covered list, `allowCombined`); `kartuStokHash` (`kartuStokUrl.ts`); `lastCountedLabel`, `resolveOutletZone`, `relativeDaysLabel`, `deadDayOptions`.
- Produces (TS):
  - `DAFTAR_SCHEMA: ListSchema<{ outlet: string; batas: string; q: string; hal: number; per: number }>`. The URL is
    `#/inventori/stok/daftar-stok?outlet=&batas=&q=&hal=&per=`. `batas` '' means the saved cut-off. Defaults stay out of the URL.
  - `deadStockQuery(state, allowCombined: boolean, activeOutletId: string | null): DeadStockParams`:
    - combined allowed and no outlet chosen → `outletId: 'all'`;
    - else the chosen outlet or the active one;
    - a user with no switch → no `outletId`.
  - `lastSoldListLabel(daysSinceSale?: number): string`: `'4 bln lalu (126 hari)'` or `'Belum pernah terjual'`.
  - `summaryLine(s: DeadStockSummary): string`: `'128 varian · 1.240 unit · 23 outlet'` (id-ID grouping).
  - `cardLinkFor(row: DeadStockRow, zone: string, nowIso: string): string`: the `kartuStokHash` with `lokasi=outlet:<id>`
    and the R12 range.
- StockCard: when the location is an outlet, every movements, export and SKU call passes `outletOpts(locationId)`.
- Copy (exact):
  - list chip `Stok mati`; filters `Outlet`, `Batas`, `Cari...`; outlet option `Semua outlet`; button `Ekspor CSV`;
  - columns `Outlet | Produk | Ukuran | SKU | Stok | Dalam perjalanan | Terakhir terjual | Terakhir dihitung`;
  - empty state `Tidak ada stok mati untuk filter ini.`

- [ ] **Step 1: Failing tests:**
  - `deadStockQuery` for admin (all), a restricted manager (own outlet, never `all`) and a single-outlet user (no `outletId`);
  - `lastSoldListLabel(126)` and `(undefined)`;
  - `summaryLine({variants:128,units:1240,outlets:23})`;
  - `cardLinkFor` carries `lokasi=outlet%3A<id>` and `dari` = the day of `lastSoldAt` in the zone;
  - a `client.ts` test (or a StockCard render test with a stubbed `fetch`): `listStockMovements(p, outletOpts(X))` sends `X-Outlet-Id: X`.
- [ ] **Step 2: Run** the backoffice and packages/api tests → FAIL.
- [ ] **Step 3: Implement** the tab, modelled on `MovementSummary.tsx`:
  - `usePolledQuery` + `Pagination`, the outlet `<select>` (hidden for a user with no switch), the picker, search and `Ekspor CSV` (`downloadCsvText`, file `stok-mati.csv`);
  - the summary line, then the table; a row click → `navigate(cardLinkFor(row, …))`;
  - zones from `api.listOutlets()` (as `LocationStockView` does).
  - StockCard sends the outlet header.
- [ ] **Step 4: Run** `corepack pnpm quality:ci` → PASS.
- [ ] **Step 5: Commit** `feat(backoffice): Daftar Stok tab with the dead-stock list`.

### Task 7: Chromium, visual check, EXPLAIN on load-test data

**Files:**
- Modify: `tests/browser/backoffice-stockcard-scenarios.ts`. Its summary mock at :52-60 gains `totals`. Add a Daftar Stok step.
- Modify: `tests/browser/required-scenarios.json` (BO-STOCK-CARD description, ~239)
- Create: `loadtest/sql/02_stock_ledger.sql`
- Create: `docs/qa/2026-12-02-inventory-reports-explain.md`

- [ ] **Step 1: Chromium.** In BO-STOCK-CARD:
  - Pergerakan shows a `Total` row with the mocked totals.
  - Open `#/inventori/stok/daftar-stok`, with `/inventory/dead-stock` mocked to one row at outlet `OUTLET`.
    - Assert the summary line and `Belum pernah terjual`.
    - Click the row → the hash is the Kartu Stok with `lokasi=outlet%3A<OUTLET>`.
    - The next `/inventory/movements` request carries `x-outlet-id: <OUTLET>`.
  - Update the scenario description. Run `corepack pnpm browser:ci` → green.
  - No existing scenario opens `LocationStockView` or Pengaturan's inventory card for these fields (checked: only
    `/inventory/overview` with no locations). So no other scenario changes; don't add one.
- [ ] **Step 2: Visual check** (design-fidelity rule) on the local stack (`.claude/launch.json`, local test accounts only).
  - Screenshot the outlet stock table, Daftar Stok, the Pergerakan Total row and the Pengaturan card at 1366 and 1440 wide.
  - Put each side by side with the live Kertas & Emas inventory screens (Ikhtisar, Pergerakan): fonts, header style,
    badge tones, spacing.
  - Fix any drift before review.
- [ ] **Step 3: Ledger seed for the load DB.**
  - `02_stock_ledger.sql` runs after `01_seed.sql` on `mandalika_load` only (see `loadtest/README.md`). It adds:
    - a 0→stock `backfill` opening per `outlet_variant_stock` row, 400 days back;
    - one `sale:<order_item_id>` row per seeded order item (occurred_at = order `created_at`, at the order's outlet);
    - 295 extra variants (to 375) stocked at every outlet with only an opening row, so most of them are dead;
    - 200 `in_transit` transfers of 5 lines;
    - 2% of orders voided (`order_voids` rows).
  - Then `ANALYZE`.
- [ ] **Step 4: EXPLAIN ANALYZE** (`node loadtest/explain.mjs`, `max_parallel_workers_per_gather=0`, JIT on and off):
  - the list for `Semua outlet`, N=90 and N=365, page 1 at 50;
  - the export;
  - `stock-health` for the busiest outlet;
  - `MovementLedgerTotals` over 93 days.

  Targets:
  - list ≤ 1,000 ms, `stock-health` ≤ 300 ms, totals ≤ 2× the existing summary query.
  - Over target: try a partial index such as
    `stock_movements (location_id, product_id, variant_size, occurred_at) WHERE kind='sale' AND location_type='outlet'`
    inside `BEGIN; CREATE INDEX …; EXPLAIN …; ROLLBACK;`.
    - If it meets the target, add it as the next migration (0110 today) in this branch, with `SET LOCAL lock_timeout`.

  Record plans and timings in the QA doc.
- [ ] **Step 5: Commit** `test(inventory): Chromium Total row and Daftar Stok, load-test EXPLAIN` (and the index migration, if any, as its own commit).

### Task 8: Docs and handover

**Files:**
- Modify: `HANDOFF.md` (progress board entry: built, gates, release order)
- Modify: the spec (§8 "Left to the builder" → what was chosen: endpoint names, index yes/no)

- [ ] Write both. Commit `[CF-Pages-Skip] [skip ci] docs: inventory reports slice 1 built`.

## Review routing

- Tasks 1–4: implementer Sonnet 5.5 (medium), Opus 5.5 (high) review after each. They touch stock reads, generated
  types and outlet scope.
- Tasks 5–6: Sonnet, Opus review. Task 6 changes the shared API client and the Kartu Stok scope header.
- Task 7: Sonnet. Opus reads the EXPLAIN results. Task 8: chore.
- Then a whole-branch Opus review and one fix wave.

## Release

- **Gates:** push the branch head to `gate/inventory-reports`. All five must be green: dependency-security, JS/TS,
  backend, PostgreSQL (including the new IR gate), Chromium. Then open the PR into `prod-hardening`. Pushes, deploys
  and the merge need the owner's go-ahead.
- **Backend first:** migration 0109 (and 0110 if Task 7 adds an index), then the new revision.
  - The old Backoffice ignores `deadStockDays`, `totals` and the new endpoints.
  - Its Pengaturan save omits `deadStockDays` (present-only), so the value survives.
- **Then the Backoffice:** the Cloudflare publish on push to `prod-hardening`.
- **No POS change, no OTA, no APK.**
- **Rollback:** the previous backend revision. The migration only adds a defaulted column (and maybe an index), which an
  older backend ignores. The Backoffice rolls back by redeploying the previous Pages build. It also tolerates a
  backend without `totals`: the Total row is hidden.
