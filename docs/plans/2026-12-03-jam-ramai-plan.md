# Jam Ramai (peak hours) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new Laporan tab "Jam Ramai" showing sales by weekday x hour (heatmap + per-hour and per-day tables)
for a chosen period and the current outlet scope, with transactions, net sales and average basket.

**Architecture:** One read endpoint `GET /api/v1/reports/peak-hours` aggregates the period's sales in SQL by
(ISO weekday of `business_date`, hour slot of the capture time in the outlet's zone), using the same sale set,
net rule and scope as Ringkasan; it also returns how often each weekday occurs in the period. The Backoffice tab
turns that into the grid, the "average per day" view, the tables and the export with pure, tested helpers.

**Tech Stack:** Go (chi, pgx, PostgreSQL 18), OpenAPI codegen (`go run ./cmd/codegen`, `corepack pnpm --filter @mandalika/api gen`),
React + TypeScript (vitest), Playwright browser gate.

**Spec:** `docs/plans/2026-12-02-reports-login-history-spec.md` §3 (shared report rules) and §4 (Jam Ramai). Read both.

## Global Constraints

- Sale set and money = `ReportSummary.totalSales` / `.totalOrders` (`read/reports.go` `sb`): statuses `completed`,
  `partially_refunded`, `refunded`; each sale's net = `total` minus ALL its `order_refunds.amount` (whenever refunded),
  so a refund comes off the hour the sale was made; transactions = status `completed` or `partially_refunded`.
  Cancelled (voided) sales never count. Period = `business_date` between dateFrom and dateTo. NOTE (plan review
  2026-12-03): this is NOT the Ringkasan dashboard's "Penjualan" nor Laporan Unduh's "Penjualan Bersih" (`netSales`,
  refunds on the refund day); the screen footnote says "Refund dikurangkan dari jam penjualannya." Owner call recorded
  in the spec before build.
- Scope = the existing `scope(r)` / `OrderFilter{Scope}` (one outlet or Semua Outlet per coverage); no new outlet picker.
- Capture time = `client_created_at` when it lies within [`created_at` - 7 days, `created_at` + 5 minutes], else `created_at`
  (the `order_business_date` rule, migration 0059). Hour = that time in the outlet's CURRENT `outlets.timezone`.
- Weekday = ISO weekday of `business_date` (1 = Senin ... 7 = Minggu). Hour slot = local hour 0-23, plus 24 when the
  capture's local calendar date is after `business_date` (a late shift past midnight): slot = h + 24 * min(1, max(0, captureDate - businessDate)).
- Period max 366 days (inclusive); dateFrom <= dateTo.
- Permission `view_reports`; no migration; no POS change; Kertas & Emas light theme, theme tokens only (no new hex
  colours; `gold-*` is legacy, prefer the semantic `brand-*` tokens in `apps/backoffice/src/index.css`); Indonesian copy.
- Copy (exact): tab "Jam Ramai" (slug `jam-ramai`); presets "7 hari terakhir", "4 minggu terakhir" (default), "Bulan ini",
  "Bulan lalu", "Pilih sendiri"; Ukuran "Transaksi" / "Penjualan bersih" / "Rata-rata keranjang"; Tampilan
  "Rata-rata per hari" (default) / "Total"; footnote "24 = lewat tengah malam, masih shift hari itu"; empty state
  "Belum ada penjualan pada periode ini"; tables "Per jam" and "Per hari" with columns Jam/Hari, Transaksi,
  Penjualan bersih, Rata-rata keranjang, % penjualan; busiest line "Tersibuk: <Hari> <HH>:00-<HH+1>:00 - rata-rata
  <n> transaksi, <Rp>" (in the Total view: "total" instead of "rata-rata").
- New top-level Go tests in `internal/api` / `internal/codegen` would need `scripts/ci/codegen_gate.py` (this plan adds none).

## Review Focus

1. A period with no sales (new outlet, future dates): empty state, no NaN/Infinity, average basket blank. Tests in Tasks 1 and 3.
2. An outlet in WITA (Asia/Makassar): its 09:00 local sale lands in hour 9, not 8. Test in Task 1.
3. A late-shift sale at 00:30 the next calendar day lands in slot 24 of the shift's weekday, and the grid columns stay
   continuous from the first to the last slot with sales. Tests in Tasks 1 and 3.
4. A device clock far off (client time 10 days before server time) uses the server time's hour. Test in Task 1.
5. Totals equal Ringkasan for the same period and outlet (net sales and transactions), including a partly refunded,
   a fully refunded and a cancelled sale. Test in Task 1.

---

### Task 1: Read layer and SQL (with Postgres subtests)

**Files:**
- Create: `backend/internal/read/peak_hours.go`, `backend/internal/read/peak_hours_test.go` (pure helper unit test)
- Modify: `backend/api/openapi.yaml` (schemas only: `PeakHoursCell`, `PeakHoursReport`, `PeakHoursResponse`), regenerate
- Test: new subtest `peak_hours` inside `TestReportSummaryPostgres` in `backend/internal/handlers/report_summary_integration_test.go` (gate A27; no new gate)

**Interfaces:**
- Produces:
  - OpenAPI `PeakHoursCell { weekday: integer 1-7, hourSlot: integer 0-47, transactions: integer, netSales: number(double) }`,
    `PeakHoursReport { cells: PeakHoursCell[], weekdayDays: integer[7] (Senin..Minggu occurrences in the period), transactions: integer, netSales: number(double) }`,
    `PeakHoursResponse { data: PeakHoursReport }`. Only non-empty cells are returned (a cell exists if it has any sale in the set).
  - `func WeekdayOccurrences(dateFrom, dateTo string) ([7]int, error)` in package `read` (index 0 = Senin).
  - `func (r *Repo) PeakHours(ctx context.Context, f OrderFilter) (api.PeakHoursReport, error)` — `f` carries Scope,
    DateFrom, DateTo (sale basis); build the WHERE with `appendOrderWhere` like `SalesPerformance` does, add the
    status set, join `outlets` for the timezone; it also fills `weekdayDays` via `WeekdayOccurrences` (the handler
    passes the result through unchanged). Weekday and slot are `extract(...)::int`.

- [ ] **Step 1: Write the failing unit test** `TestWeekdayOccurrences`: `("2026-11-01","2026-11-30")` -> `[5,4,4,4,4,4,5]`
  (Nov 2026 starts on a Sunday); `("2026-12-02","2026-12-02")` -> `[0,0,1,0,0,0,0]` (a Wednesday);
  `("2026-11-05","2026-12-02")` (28 days) -> all 4; `("2026-12-02","2026-12-01")` -> error.
- [ ] **Step 2: Write the failing Postgres subtest** `peak_hours` (follow the subtest's existing raw-SQL seeding; set
  `business_date` via a shift where needed). Seed two outlets: JKT (`Asia/Jakarta`) and MKS (`Asia/Makassar`). Sales
  (all in one week, business days inside the period):
  - JKT completed Rp100k with `client_created_at` 2026-11-23 10:15 WIB and `created_at` 12:40 WIB (synced later) -> (1, 10)
    (pins that the in-window client time wins).
  - MKS completed Rp50k at 09:30 WITA on 2026-11-23 -> (1, 9) (not 8).
  - JKT partially_refunded Rp200k at 2026-11-24 19:05 WIB with a Rp60k partial refund whose `refunded_at` is 2026-12-01
    (refund business day after the window) -> (2, 19), net 140k, 1 transaction; assert `ReportSummary.netSales != totalSales`
    for the window (pins that the refund still comes off the sale's hour).
  - JKT refunded Rp80k (fully refunded Rp80k) at 2026-11-24 19:40 -> (2, 19) adds net 0, no transaction.
  - JKT cancelled Rp70k at 2026-11-24 19:50 -> not counted anywhere.
  - JKT completed Rp30k in a shift whose `business_date` is 2026-11-27 (Friday), captured 2026-11-28 00:30 WIB -> (5, 24).
  - JKT completed Rp40k with `created_at` 2026-11-25 14:10 WIB and `client_created_at` = `created_at` - 10 days - 3 hours
    (outside the device-clock window) -> hour from `created_at` -> (3, 14), not 11.
  Seeding notes: `DELETE FROM orders` first; insert the two outlets with an explicit `timezone`; a row inserted as
  `refunded` gets its full refund row from the 0077 trigger (do not add another); the partial refund needs a manual
  `order_refunds` row (`outlet_id, seq, scope='partial', amount, computed_amount, payment_method, reason, ledger_document_key`);
  for the late-shift sale set `orders.business_date` directly (the trigger only fills NULL); never call `t.Skip`.
  Assertions: the exact cell list (weekday, hourSlot, transactions, netSales) for Semua Outlet over
  2026-11-23..2026-11-29: (1,9,1,50000) (1,10,1,100000) (2,19,1,140000) (3,14,1,40000) (5,24,1,30000);
  `transactions` = 5 and `netSales` = 360000, equal to `ReportSummary.totalOrders` / `.totalSales` (never `.netSales`) for the same filter;
  `weekdayDays` = all 1; with Scope = MKS only the (1,9) cell; for 2026-12-07..2026-12-13 no cells,
  totals 0 **(Review Focus 1-5)**.
- [ ] **Step 3: Run to verify they fail** — `cd backend && go test ./internal/read -run TestWeekdayOccurrences` and
  `python scripts/ci/postgres_gate.py --only a27 --go-runner docker --output artifacts/postgres/a27.json`. Expected: FAIL (undefined).
- [ ] **Step 4: Implement.** SQL shape (one query): sale-set CTE like `ReportSummary`'s `sb` (net per order incl. all
  refunds), joined to `outlets` for `timezone`; compute `cap` with the capture-time rule, `lt = cap AT TIME ZONE tz`,
  `slot = extract(hour from lt) + 24 * LEAST(1, GREATEST(0, lt::date - business_date))`, `wd = extract(isodow from business_date)`;
  `GROUP BY wd, slot` with `COUNT(*) FILTER (WHERE status IN ('completed','partially_refunded'))` and `SUM(net)`;
  order by wd, slot. Totals are sums of the cells. Regenerate (`go run ./cmd/codegen`, then from the repo root
  `corepack pnpm --filter @mandalika/api gen`).
- [ ] **Step 5: Run to verify they pass** (both commands), plus `go run ./cmd/codegen -check` and `corepack pnpm gen:check`.
- [ ] **Step 6: Commit** — `feat(peak-hours): weekday x hour aggregation in the read layer`

### Task 2: Handler, route and validation

**Files:**
- Create: `backend/internal/handlers/peak_hours.go`
- Modify: `backend/internal/server/server.go` (in the `view_reports` group beside `/reports/sales-performance`),
  `backend/api/openapi.yaml` (path `/api/v1/reports/peak-hours`, `operationId: getPeakHours`, params dateFrom/dateTo required,
  outletId optional, 200 `PeakHoursResponse`, 400/401/403 like `getSalesPerformance`), regenerate
- Test: subtest `peak_hours_http` in `TestReportSummaryPostgres`

**Interfaces:**
- Consumes: Task 1 `Repo.PeakHours`, `WeekdayOccurrences`; existing `salesReportFilter(w, r)` (dateFrom/dateTo required, `dayRange`).
- Produces: `func (h *Handlers) PeakHours(w http.ResponseWriter, r *http.Request)`; response `api.PeakHoursResponse{Data: report}`.
  Validation lives in the handler right after `salesReportFilter` (which stays unchanged): from > to -> 400 with the
  same text as the Backoffice `dateRangeError`; a span over 366 days -> 400 `Rentang maksimal 366 hari.`.

- [ ] **Step 1: Write the failing subtest** `peak_hours_http`, mounting peak-hours and sales-performance in a chi router
  with `RequireAuth` + `RequirePermission("view_reports")` as `customer_rating_integration_test.go:101-111` does:
  missing dateTo -> 400; dateFrom after dateTo -> 400; 2025-01-01..2026-01-02 (367 days) -> 400 `Rentang maksimal 366 hari.`;
  2025-01-01..2026-01-01 (366 days) -> 200; a manager covering only MKS asking `outletId=<JKT>` gets 403 (the
  `RequireAuth` "outlet not permitted" refusal, same as `/reports/sales-performance`); the 2026-11-23..29 call returns the Task 1
  cells and `weekdayDays` all 1.
- [ ] **Step 2: Run to verify it fails** (A27 gate command). Expected: FAIL (404).
- [ ] **Step 3: Implement** (no caching, like SalesPerformance; 500 through `writeErr`).
- [ ] **Step 4: Run to verify it passes**, plus `go vet ./...`, codegen checks.
- [ ] **Step 5: Commit** — `feat(peak-hours): GET /reports/peak-hours`

### Task 3: Backoffice pure helpers

**Files:**
- Create: `apps/backoffice/src/screens/reports/peakHours.ts`, `apps/backoffice/src/screens/reports/peakHours.test.ts`
- Modify: `packages/api/src/client.ts` (type alias `PeakHoursReport`; `getPeakHours(params: { dateFrom: string; dateTo: string; outletId?: string })`
  -> `PeakHoursReport`, like `getSalesPerformance`)

**Interfaces:**
- Produces (all pure):
  - `type PeakPreset = '7-hari' | '4-minggu' | 'bulan-ini' | 'bulan-lalu' | 'pilih'`;
    `peakPresetRange(preset: Exclude<PeakPreset,'pilih'>, today: string): { from: string; to: string }` (YYYY-MM-DD, Jakarta day strings in, out).
  - `type PeakMeasure = 'transactions' | 'netSales' | 'avgBasket'`; `type PeakView = 'perDay' | 'total'`.
  - `buildPeakGrid(r: PeakHoursReport, measure: PeakMeasure, view: PeakView): { slots: number[]; rows: { weekday: number; label: string; cells: (number | null)[]; total: number | null }[]; colTotals: (number | null)[]; max: number }`
  - `busiest(r: PeakHoursReport, view: PeakView): { weekday: number; slot: number; transactions: number; netSales: number } | null` (by transactions, ties -> higher net, then earlier weekday/slot)
  - `perHourRows(r, view)` / `perDayRows(r, view)`: `{ label: string; transactions: number; netSales: number; avgBasket: number | null; share: number | null }[]`
  - `slotLabel(slot: number): string` ("08", "23", "24", "25"); `WEEKDAYS = ['Senin','Selasa','Rabu','Kamis','Jumat','Sabtu','Minggu']`
  - `toPeakExportRows(r: PeakHoursReport): Record<string, unknown>[]` — one row per cell: Hari, Jam, Transaksi,
    Penjualan bersih, Rata-rata keranjang, Rata-rata transaksi per hari, Rata-rata penjualan per hari.

Rules: `slots` = continuous range from the smallest to the largest slot with any sale (empty -> `[]`). In perDay,
weekday rows and their cells divide transactions and netSales by `weekdayDays[weekday-1]` (0 occurrences -> null);
the Total column, the "Per jam" rows, the column totals and the grand total divide by the period's day count
(sum of `weekdayDays`). avgBasket = netSales / transactions (0 transactions -> null), the same in both views;
share = netSales / report.netSales (0 -> null).

- [ ] **Step 1: Write the failing tests** with a fixture report of the Task 1 cells plus one Minggu cell (7, 20, 3
  transactions, 90000) and `weekdayDays` = [5,4,4,4,4,4,5] (so an index slip `[wd]` vs `[wd-1]` shows):
  - perDay Senin (1,10) transactions = 1/5 = 0.2; Minggu (7,20) = 3/5 = 0.6; the "Per jam" slot 19 netSales = 140000/30;
    grand-total netSales perDay = 450000/30 = 15000.
  - a busiest case that differs between views: with Senin (1,10) = 4 transactions and Selasa (2,19) = 4, perDay picks
    Selasa (4/4 > 4/5) while Total ties and picks by net.
  - `peakPresetRange('4-minggu','2026-12-03')` -> 2026-11-06..2026-12-03; `'7-hari'` -> 2026-11-27..2026-12-03;
    `'bulan-ini'` -> 2026-12-01..2026-12-03; `'bulan-lalu'` -> 2026-11-01..2026-11-30; `'bulan-lalu'` on 2026-03-15 -> 2026-02-01..2026-02-28.
  - `buildPeakGrid(..., 'transactions', 'total').slots` = 9..24 continuous (16 slots); Senin row cells at slots 9 and 10 = 1, others null.
  - perDay netSales at (2,19) = 140000/4 = 35000; avgBasket at (2,19) = 140000 in both views.
  - `busiest(fixture,'total')` -> the Minggu (7,20) cell (3 transactions); among the 1-transaction cells a tie is broken
    by higher net, then earlier weekday/slot.
  - empty report -> `slots` `[]`, `busiest` null, perHourRows `[]`, no NaN anywhere **(Review Focus 1)**.
  - `slotLabel(24)` = "24"; `toPeakExportRows` header keys in the order above.
- [ ] **Step 2: Run to verify they fail** — `corepack pnpm --filter @mandalika/backoffice exec vitest run src/screens/reports/peakHours.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** — `feat(peak-hours): Backoffice grid, presets and export helpers`

### Task 4: The Jam Ramai tab

**Files:**
- Create: `apps/backoffice/src/screens/reports/PeakHoursTab.tsx`
- Modify: `apps/backoffice/src/lib/router/routes.ts` (`tab('peak', 'jam-ramai', 'Jam Ramai', 'view_reports')` right after `sales`),
  `apps/backoffice/src/screens/Reports.tsx` (`ReportTab` union + tab body like the `sales` block, passing dateFrom,
  dateTo, outletId and an `onPickRange(from, to)` that does `setState({ dari: from, sampai: to, hal: 1 }, { replace: true })`;
  for the `peak` tab, when `state.dari` and `state.sampai` are both empty, `dateFrom`/`dateTo` themselves (Reports.tsx
  ~L84-85, which also feed the hub's Dari/Sampai inputs) become `peakPresetRange('4-minggu', today)`; "Pilih sendiri" =
  the hub's existing Dari/Sampai inputs (no second pair); the preset select only calls `onPickRange`, and its shown
  value is derived by matching the current range to a preset (else "Pilih sendiri"))
- Test: `apps/backoffice/src/lib/router/routes.test.ts` (tab listed), a render test `PeakHoursTab.test.tsx` if the
  repo renders other report tabs in tests (follow that pattern; otherwise covered by Task 5's browser scenario)

Layout (mirror `SalesPerformanceTab.tsx` cards/DataTable/EmptyState; `usePolledQuery(fetch, deps, 300000)` — a
5-minute poll, not the 12-second default, because a 366-day aggregation is heavy): a controls card with the
preset select, Ukuran and Tampilan segmented controls, the footnote "Refund dikurangkan dari jam penjualannya.", Unduh CSV / Unduh Excel
(`exportToCSV` / `exportToXLSX`, file name `jam-ramai`, rows from `toPeakExportRows`) in the PageHeader-style actions
area as on Riwayat Login; the busiest line; the heatmap as a CSS grid (rows Senin..Minggu + "Total", columns = `slots`
+ "Total"); each cell shows the value (compact Rupiah for money via the existing `compactRupiah`) and has an
`aria-label`/`title` with all three measures; shade by value / `max` in 5 steps of a theme token; the footnote under
the grid only when a slot >= 24 exists; then the "Per jam" and "Per hari" DataTables. Range errors use the hub's
existing `rangeError`, plus "Rentang maksimal 366 hari." when longer. Empty -> the exact empty state copy.

- [ ] **Step 1: Write the failing tests** (routes list `peak` under Laporan; Reports default range for `peak` = 4 weeks
  when no dari/sampai — test the pure helper you extract for it).
- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full backoffice vitest suite, `tsc -p tsconfig.json --noEmit` and `tsc -p tsconfig.tests.json --noEmit`.
- [ ] **Step 5: Commit** — `feat(peak-hours): Jam Ramai report tab`

### Task 5: Browser scenario, local check, hand-over

**Files:**
- Create: `tests/browser/backoffice-peakhours-scenarios.ts`
- Modify: `tests/browser/required-scenarios.json` (`BO-PEAK-HOURS`), `tests/browser/accepted.spec.ts`, `HANDOFF.md`

- [ ] **Step 1:** Scenario `BO-PEAK-HOURS` (synthetic API like `backoffice-loginhistory-scenarios.ts`): open Laporan >
  Jam Ramai, assert the request carries the 4-week default range, the grid shows the Senin row and slot 24 footnote,
  switching Ukuran to "Penjualan bersih" changes a cell's text, Unduh CSV saves a file whose header matches
  `toPeakExportRows`; `captureShot` at 1440x900.
- [ ] **Step 2:** Run the scenario, then the full backoffice suite.
- [ ] **Step 3:** Local check on the local stack (localhost, local test accounts only): open Jam Ramai and Performa Sales
  at the same width, screenshot both into `docs/plans/2026-12-03-jam-ramai/`, confirm the totals equal `GET /reports/summary`
  `totalSales` / `totalOrders` for the same range (not `netSales`).
- [ ] **Step 4:** HANDOFF board entry (what, branch, gates, release: backend first, then Backoffice; no migration, no OTA;
  rollback = previous backend revision).
- [ ] **Step 5: Commit** — `[CF-Pages-Skip] [skip ci] docs: HANDOFF Jam Ramai built` (code commits before it as `test(peak-hours): ...`).
