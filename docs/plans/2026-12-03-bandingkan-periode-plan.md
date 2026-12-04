# Bandingkan Periode (period comparison) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new Laporan tab "Bandingkan Periode" that puts two periods side by side for the current outlet scope:
four tiles (Penjualan bersih, Transaksi, Rata-rata keranjang, Item terjual) with Selisih and %, a per-outlet table
under Semua Outlet, a full per-product table, and CSV/Excel export.

**Architecture:** One read endpoint `GET /api/v1/reports/period-compare` takes both ranges and the scope. The read layer
computes one period's figures (`Repo.PeriodFigures`) with Ringkasan's own rules (refund-day net, `totalOrders`, the
`prod` product rule without the top-10 limit); the handler calls it for A and B and merges outlets and products by id
with a pure, unit-tested function. The Backoffice tab resolves presets to business-day dates, computes changes,
sorting, search and export rows with pure, tested helpers.

**Tech Stack:** Go (chi, pgx, PostgreSQL 18), OpenAPI codegen (`go run ./cmd/codegen`, `corepack pnpm --filter @mandalika/api gen`),
React + TypeScript (vitest), Playwright browser gate.

**Spec:** `docs/plans/2026-12-02-reports-login-history-spec.md` §3 (shared report rules) and §5 (Bandingkan Periode). Read both.
Pattern to copy: Jam Ramai (`docs/plans/2026-12-03-jam-ramai-plan.md`, `backend/internal/read/peak_hours.go`,
`backend/internal/handlers/peak_hours.go` + `peak_hours_integration_test.go`, `apps/backoffice/src/screens/reports/PeakHoursTab.tsx`
+ `peakHours.ts`, `tests/browser/backoffice-peakhours-scenarios.ts`).

## Global Constraints

- **Net sales = Ringkasan's `netSales` (owner 2026-12-03, "Ringkasan rule"):** gross = SUM(`orders.total`) of the sale
  set (status `completed`, `partially_refunded`, `refunded`; `business_date` in the period; scope on `o.outlet_id`),
  minus every `order_refunds.amount` whose `refund_business_date` is in the period and whose ORDER is in scope
  (`appendOrderWhere` with `DateBasis: "refund"`, `refundRows=true`). A refund comes off the day it was refunded, even
  when the sale is in the other period or outside both. Never `totalSales`, never `totalSales - totalRefunds`.
  Cancelled (voided) sales never count.
- **Transactions** = sale-set rows with status `completed` or `partially_refunded` (= `ReportSummary.totalOrders`).
  **Rata-rata keranjang** = net sales / transactions (null when transactions = 0).
- **Products** = Ringkasan's `prod` rule (`read/reports.go` L74-91) without `LIMIT 10`: sale-set rows with status
  `completed`/`partially_refunded`; quantity = line quantity minus refunded units (all its `order_refund_items`, any
  day); revenue = line subtotal, pro-rated `subtotal * (quantity - rq) / quantity` when units were refunded; a fully
  returned line of a part-refunded sale is left out; grouped by `product_id`, name `MIN(product_name)`.
  **Item terjual** = sum of those quantities.
- Scope = the existing `scope(r)` (one outlet or Semua Outlet); only Scope + dates are honoured.
- Each period: dateFrom <= dateTo, at most 366 days inclusive. Periods may differ in length and may overlap.
- Change: Selisih = A - B; % = (A - B) / |B|; "baru" when B = 0 and A != 0; blank when both are 0. Up = green, down =
  red, theme tokens only.
- Permission `view_reports`; no migration; no POS change; Kertas & Emas light theme, theme tokens only (no new hex);
  Indonesian copy.
- Copy (exact): tab "Bandingkan Periode" (slug `bandingkan-periode`, id `compare`); Periode A presets "Hari ini",
  "Kemarin", "7 hari terakhir", "Bulan ini s.d. hari ini" (default), "Bulan lalu", "Pilih sendiri"; Periode B choices
  "Hari yang sama bulan lalu" (default), "Periode sebelumnya", "Tahun lalu", "Pilih sendiri"; tiles "Penjualan bersih",
  "Transaksi", "Rata-rata keranjang", "Item terjual"; tables "Per outlet", "Per produk"; search placeholder
  "Cari produk"; sort "Urutkan": "Penjualan A" (default), "Naik terbesar", "Turun terbesar"; "Tampilkan semua (<n>)";
  footnotes "Refund dikurangkan pada hari refund, sama seperti Ringkasan." and "Penjualan produk = nilai baris, sebelum
  diskon transaksi."; notes "Periode A <n> hari, Periode B <m> hari." (only when lengths differ) and "Periode A dan B
  tumpang tindih." (only when they overlap); empty state "Belum ada penjualan pada kedua periode ini".
- **[CALL] month shift:** "Hari yang sama bulan lalu" and "Tahun lalu" move each end back by 1 / 12 months; a day past
  the end of the shorter month is clamped to its last day, and the LAST day of a month maps to the last day of the
  target month (so A = 1-30 Nov compares with 1-31 Oct, and A = "Bulan ini s.d. hari ini" on the month's last day
  compares with the whole previous month). "Periode sebelumnya" = same length, ending the day before A starts.
- New top-level Go tests in `internal/api` / `internal/codegen` would need `scripts/ci/codegen_gate.py` (this plan adds none).

## Review Focus

1. A refund whose day falls in the OTHER period (or outside both) comes off the period it was refunded in, and the A
   and B totals each equal `ReportSummary.netSales` / `.totalOrders` for their own range and scope. Test in Task 1.
2. A product or outlet that sold in only one period still appears, with zeros on the other side; an outlet whose only
   activity in a period is a refund shows a negative net and the % uses |B|. Tests in Tasks 1 and 3.
3. Month shift edges: 29-31 Mar -> 28 Feb, 1-30 Nov -> 1-31 Oct, 29 Feb 2028 -> 28 Feb 2027. Test in Task 3.
4. Both periods empty (future dates, new outlet): empty state, no NaN/Infinity, basket and % blank. Tests in Tasks 1, 3.
5. A Periode B that is invalid (Pilih sendiri with Dari after Sampai, or over 366 days) blocks the request with a
   message, like Periode A. Tests in Tasks 2 and 4.

---

### Task 1: Read layer, SQL and merge (with Postgres subtest)

**Files:**
- Create: `backend/internal/read/period_compare.go`, `backend/internal/read/period_compare_test.go` (pure merge unit test)
- Create: `backend/internal/handlers/period_compare_integration_test.go` (`runPeriodCompare(t, ctx, pool, secret, exec)`,
  called from `TestReportSummaryPostgres` like `runPeakHours`; gate A27, no new gate)
- Modify: `backend/internal/handlers/report_summary_integration_test.go` (one call to `runPeriodCompare`)

**Interfaces:**
- Produces (package `read`; Go-local types, the handler converts them like `PeakHours` does):
  - `type PeriodOutletFigures struct { OutletID, OutletName string; NetSales float64; Transactions int }`
  - `type PeriodProductFigures struct { ProductID, ProductName string; Quantity int; Revenue float64 }`
  - `type PeriodFigures struct { NetSales float64; Transactions int; ItemsSold int; Outlets []PeriodOutletFigures; Products []PeriodProductFigures }`
  - `func (r *Repo) PeriodFigures(ctx context.Context, scope Scope, dateFrom, dateTo string) (PeriodFigures, error)` —
    one statement read with `oneJSON` (json_build_object like `ReportSummary`); sale set `sb` (id, outlet_id, total,
    status) from `appendOrderWhere(OrderFilter{Scope, DateFrom, DateTo, DateBasis: "sale"}, ...)` + the status set;
    refund set `rb` (`o.outlet_id AS outlet_id`, `r.amount`) from `appendOrderWhere(..., DateBasis: "refund"}, args, true)`
    over `orders o JOIN order_refunds r` — the SALE's outlet, never `r.outlet_id` (on an A18 cross-outlet return
    `r.outlet_id` is the returning outlet; Ringkasan attributes the refund to the sale's outlet); per-outlet
    gross/transactions FULL OUTER JOIN per-outlet refunds, outlet name via `outlets`; totals as SQL numeric sums (not Go
    float sums); products per the Global Constraints rule. Do NOT reuse `summarySaleCTEs` (it adds the tender-lines
    LATERAL this report does not need); write the narrow CTEs directly. Empty arrays, never null. Outlets ordered by net
    desc, then name.
  - `type PeriodCompareOutlet struct { OutletID, OutletName string; NetSalesA, NetSalesB float64; TransactionsA, TransactionsB int }`
  - `type PeriodCompareProduct struct { ProductID, ProductName string; QuantityA, QuantityB int; RevenueA, RevenueB float64 }`
  - `func MergePeriodCompare(a, b PeriodFigures) ([]PeriodCompareOutlet, []PeriodCompareProduct)` — union by id; name
    from A when present, else B; outlets ordered by NetSalesA desc, then NetSalesB desc, then name; products by
    RevenueA desc, then RevenueB desc, then name. Never nil slices.

- [ ] **Step 1: Write the failing unit test** `TestMergePeriodCompare`: A {outlets J(270000,2), M(50000,1); products
  P1(5,250000), P2(1,50000)}, B {outlets J(210000,2); products P1(2,120000), P3(2,60000)} -> outlets
  [J 270000/210000 2/2, M 50000/0 1/0]; products [P1 5/2 250000/120000, P2 1/0 50000/0, P3 0/2 0/60000]; two empty
  figures -> two empty (non-nil) slices.
- [ ] **Step 2: Write the failing Postgres subtest** `period_compare` (seed like `runPeakHours`: own outlet/cashier/
  product UUIDs, `DELETE FROM orders` first, raw-SQL inserts, `order_items` per order, never `t.Skip`). Outlets
  "PC JKT" (`Asia/Jakarta`) and "PC MKS" (`Asia/Makassar`); products P1 "Parfum A", P2 "Parfum B", P3 "Parfum C".
  A = 2026-11-23..2026-11-29, B = 2026-11-16..2026-11-22; created_at at local midday so `business_date` lands on the day:
  1. JKT completed 100000, P1 qty 2 subtotal 100000, day 11-23.
  2. MKS completed 50000, P2 qty 1, day 11-24.
  3. JKT partially_refunded 200000, P1 qty 4 subtotal 200000, day 11-24; manual partial `order_refunds` row 50000
     (`refunded_at` 2026-11-30T17:30:00Z = refund day 12-01, outside both) + one `order_refund_items` row of 1 unit on
     that line (columns as in `dashboard_seed_test.go:141`).
  4. JKT refunded 80000, P3 qty 1, day 11-25, inserted with `orders.refunded_at` on 11-25 so the 0077 trigger's full
     refund row lands on refund day 11-25 (do not add another row; assert that `refund_business_date` in the test).
  5. JKT cancelled 70000, P1 qty 1, day 11-25 (never counted).
  6. JKT completed 120000, P1 qty 2 subtotal 120000, day 11-17.
  7. JKT partially_refunded 90000, P3 qty 3 subtotal 90000, day 11-18; partial refund 30000 refunded on 11-26 (in A,
     midday UTC) with one refund-item unit, and the refund row's `outlet_id` = PC MKS (a cross-outlet return: it must
     still come off JKT; grouping on `r.outlet_id` would give JKT 300000 / MKS 20000).
  Seeding notes: the two manual refunds that carry items need explicit `order_refunds.id` and `order_items.id` values
  and a unique `ledger_document_key` each (copy `dashboard_seed_test.go:136-141`, not the peak test); #4 gets no
  refund-item rows (the 0077 trigger fires before its items exist) — harmless, refunded sales are not in products, so
  do not assert on them. Call `runPeriodCompare` after `runPeakHours` in `report_summary_integration_test.go` (its
  `DELETE FROM orders` wipes the shared tables).
  Assertions, Semua Outlet: A = net 320000 (430000 gross - 80000 - 30000), transactions 3, itemsSold 6, outlets
  [JKT 270000/2, MKS 50000/1], products P1 (5, 250000), P2 (1, 50000); B = net 210000, transactions 2, itemsSold 4,
  outlets [JKT 210000/2], products P1 (2, 120000), P3 (2, 60000). Parity: for each period, `ReportSummary` with the
  same `OrderFilter{Scope, DateFrom, DateTo}` has `netSales` = our net and `totalOrders` = our transactions, and for
  A `totalSales` (300000) != 320000 (pins the refund-day rule); and for each period AND each per-outlet row,
  `ReportSummary(OrderFilter{Scope: {OutletID: row.OutletID}, ...})` `.netSales` / `.totalOrders` equal that row's net
  and transactions **(Review Focus 1, 2)**. Scope = MKS: A net 50000 / 1 / items 1, outlets [MKS], products [P2]; B all
  zero, empty slices. 2026-12-07..2026-12-13: all zero, empty slices **(Review Focus 4)**.
- [ ] **Step 3: Run to verify they fail** — `cd backend && go test ./internal/read -run TestMergePeriodCompare` and
  `python scripts/ci/postgres_gate.py --only a27 --go-runner docker --output artifacts/postgres/a27.json`. Expected: FAIL (undefined).
- [ ] **Step 4: Implement** `PeriodFigures` and `MergePeriodCompare` in `read/period_compare.go` (doc comment states the
  refund-day rule and why it differs from Jam Ramai).
- [ ] **Step 5: Run to verify they pass** (both commands) plus `go vet ./...`.
- [ ] **Step 6: Commit** — `feat(period-compare): period figures and merge in the read layer`

### Task 2: Handler, route, validation and OpenAPI

**Files:**
- Create: `backend/internal/handlers/period_compare.go`, `backend/internal/handlers/report_span.go`
- Modify: `backend/internal/handlers/peak_hours.go` (use the new span helper; behaviour unchanged),
  `backend/internal/server/server.go` (in the `view_reports` group beside `/reports/peak-hours`),
  `backend/api/openapi.yaml`, regenerated `backend/internal/api/api.gen.go` and `packages/api/src/schema.d.ts`
- Test: subtest `period_compare_http` in `period_compare_integration_test.go`

**Interfaces:**
- Consumes: Task 1 `Repo.PeriodFigures`, `MergePeriodCompare`; existing `scope(r)`, `dayRange`, `writeErr`, `writeJSON`.
- Produces:
  - `func reportSpanOK(w http.ResponseWriter, from, to string) bool` — writes 400 `Tanggal "Dari" lebih akhir dari "Sampai". Ubah rentang tanggal agar data tampil.`
    when from > to, 400 `Rentang maksimal 366 hari.` over 366 days inclusive; `PeakHours` switches to it.
  - `func (h *Handlers) PeriodCompare(w http.ResponseWriter, r *http.Request)` — query `aFrom`, `aTo`, `bFrom`, `bTo`
    (all required: else 400 `aFrom, aTo, bFrom dan bTo wajib diisi (YYYY-MM-DD)`), each pair through `dayRange` and
    `reportSpanOK`; calls `PeriodFigures` for A then B with the same `scope(r)`; not cached; 500 via `writeErr`.
  - OpenAPI path `/api/v1/reports/period-compare`, `operationId: getPeriodCompare`, params aFrom/aTo/bFrom/bTo
    (plain `type: string`, required, like `getPeakHours`'s dateFrom/dateTo), `outletId` optional, 200
    `PeriodCompareResponse`, 400/401/403 like `getPeakHours`.
    Schemas (all fields required): `PeriodCompareSide { dateFrom: string, dateTo: string (YYYY-MM-DD, echoed), netSales: double, transactions: integer, itemsSold: integer }`,
    `PeriodCompareOutletRow { outletId, outletName: string, netSalesA, netSalesB: double, transactionsA, transactionsB: integer }`,
    `PeriodCompareProductRow { productId, productName: string, quantityA, quantityB: integer, revenueA, revenueB: double }`,
    `PeriodCompareReport { a, b: PeriodCompareSide, outlets: PeriodCompareOutletRow[], products: PeriodCompareProductRow[] }`
    (description: net = Ringkasan netSales, refunds on the refund day), `PeriodCompareResponse { data: PeriodCompareReport }`.

- [ ] **Step 1: Write the failing subtest** `period_compare_http` (router with `RequireAuth` + `RequirePermission("view_reports")`
  as in `peak_hours_integration_test.go`'s `peak_hours_http`): missing bTo -> 400; aFrom after aTo -> 400; bFrom after
  bTo -> 400 **(Review Focus 5)**; B 2025-01-01..2026-01-02 (367 days) -> 400 `Rentang maksimal 366 hari.`;
  2025-01-01..2026-01-01 -> 200; a manager covering only MKS asking `outletId=<JKT>` -> 403; the Task 1 Semua Outlet call
  returns `a`/`b` sides with the Task 1 numbers and the merged outlets/products in Task 1's order. The existing
  `peak_hours_http` cases still pass (span-helper refactor).
- [ ] **Step 2: Run to verify it fails** (A27 gate command). Expected: FAIL (404).
- [ ] **Step 3: Implement**, regenerate (`cd backend && go run ./cmd/codegen`, then from the repo root
  `corepack pnpm --filter @mandalika/api gen`).
- [ ] **Step 4: Run to verify it passes**, plus `go vet ./...`, `go run ./cmd/codegen -check`, `corepack pnpm gen:check`.
- [ ] **Step 5: Commit** — `feat(period-compare): GET /reports/period-compare`

### Task 3: Backoffice pure helpers and client

**Files:**
- Create: `apps/backoffice/src/screens/reports/periodCompare.ts`, `apps/backoffice/src/screens/reports/periodCompare.test.ts`
- Modify: `packages/api/src/client.ts` (type alias `PeriodCompareReport`; `getPeriodCompare(o: { aFrom: string; aTo: string; bFrom: string; bTo: string; outletId?: string }) => Promise<PeriodCompareReport>`,
  `data<...>('GET', .../reports/period-compare + qsMulti(o))` like `getPeakHours`),
  `apps/backoffice/src/screens/reports/peakHours.ts` (`hubDayFallbacks`: tab `compare` with no dari/sampai -> "Bulan ini s.d. hari ini")

**Interfaces:**
- Produces (all pure; days are Jakarta `YYYY-MM-DD` strings, like `peakHours.ts`):
  - `type ComparePresetA = 'hari-ini' | 'kemarin' | '7-hari' | 'bulan-ini' | 'bulan-lalu' | 'pilih'`;
    `compareRangeA(p: Exclude<ComparePresetA,'pilih'>, today: string): DayRange`; `comparePresetOf(from, to, today): ComparePresetA`;
    `COMPARE_A_LABEL`, `COMPARE_A_ORDER` (copy and order per Global Constraints). `type DayRange = { from: string; to: string }`.
    `comparePresetOf` matches in the order `bulan-ini`, `hari-ini`, `kemarin`, `7-hari`, `bulan-lalu` (the default wins
    the ties on the 1st and the 7th of a month), else `pilih`.
  - `type CompareModeB = 'bulan-lalu' | 'sebelumnya' | 'tahun-lalu' | 'pilih'`; `compareRangeB(m: Exclude<CompareModeB,'pilih'>, a: DayRange): DayRange`;
    `COMPARE_B_LABEL`, `COMPARE_B_ORDER`; `shiftMonthsClamped(day: string, months: number): string` (negative = back).
  - `periodDays(r: DayRange): number`; `periodNotes(a: DayRange, b: DayRange): string[]`.
  - `change(a: number, b: number): { diff: number; pct: number | null; isNew: boolean }`.
  - `type CompareSort = 'penjualan-a' | 'naik' | 'turun'`; `productRows(r: PeriodCompareReport, search: string, sort: CompareSort): CompareProductRow[]`
    (`CompareProductRow` = API row + `diff`, `pct`, `isNew`; search = case-insensitive substring of the name; ties by name).
  - `outletRows(r): CompareOutletRow[]` (API row + `diff`, `pct`, `isNew`, `basketA`, `basketB`: number | null).
  - `kpis(r): { key: 'netSales' | 'transactions' | 'avgBasket' | 'itemsSold'; label: string; a: number | null; b: number | null; change: ReturnType<typeof change> | null }[]`
    (avgBasket null when transactions 0; change null when either side is null).
  - `toCompareProductExport(rows: CompareProductRow[])`, `toCompareOutletExport(rows: CompareOutletRow[])`: header order
    Produk, Qty A, Qty B, Penjualan A, Penjualan B, Selisih, % perubahan / Outlet, Penjualan A, Penjualan B, Selisih,
    % perubahan, Transaksi A, Transaksi B, Keranjang A, Keranjang B; % perubahan = `pct * 100` rounded to one decimal
    (a number, e.g. 8.7), "baru" when `isNew`, "" when `pct` is null.
  - `compareFilterSummary(a: DayRange, b: DayRange, outletName: string | null): string[]` -> [outlet or "Semua Outlet",
    "Periode A: <from> sampai <to>", "Periode B: <from> sampai <to>"].

- [ ] **Step 1: Write the failing tests:**
  - `compareRangeA(*, '2026-12-03')`: hari-ini 12-03..12-03; kemarin 12-02..12-02; 7-hari 11-27..12-03; bulan-ini
    12-01..12-03; bulan-lalu 11-01..11-30; `comparePresetOf('2026-12-01','2026-12-03','2026-12-03')` = 'bulan-ini'; other -> 'pilih';
    ties: `comparePresetOf('2026-12-01','2026-12-01','2026-12-01')` = 'bulan-ini' and
    `comparePresetOf('2026-12-01','2026-12-07','2026-12-07')` = 'bulan-ini'.
  - `compareRangeB('bulan-lalu', ...)`: 12-01..12-02 -> 11-01..11-02; 2026-03-01..03-31 -> 02-01..02-28; 2026-03-29..03-31
    -> 02-28..02-28; 2026-11-01..11-30 -> 10-01..10-31; 2026-01-15..01-20 -> 2025-12-15..12-20 **(Review Focus 3)**.
    `'tahun-lalu'`: 2028-02-29..2028-03-01 -> 2027-02-28..2027-03-01; 2026-12-01..12-02 -> 2025-12-01..12-02;
    2029-02-01..2029-02-28 -> 2028-02-01..2028-02-29 (last day maps to last day, [CALL]).
    `'sebelumnya'`: 12-01..12-02 -> 11-29..11-30; 2026-11-01..11-30 -> 2026-10-02..10-31.
  - `change(110,100)` = {10, 0.1, false}; `(0,0)` = {0, null, false}; `(5,0)` = {5, null, true}; `(-20,-40)` = {20, 0.5, false};
    `(50,-50)` = {100, 2, false} **(Review Focus 2)**.
  - `periodNotes` equal lengths, no overlap -> []; A 2 days, B 7 days -> ["Periode A 2 hari, Periode B 7 hari."];
    overlapping -> includes "Periode A dan B tumpang tindih.".
  - With the Task 1 merged report as fixture: `kpis` netSales {320000, 210000, diff 110000}, avgBasket A = 320000/3;
    `productRows(r, '', 'naik')` order P1 (diff 130000), P2 (50000), P3 (-60000); `'turun'` the reverse; search "parfum b"
    -> [P2]; `outletRows` MKS basketB null, pct null, isNew true.
  - Empty report (zeros, empty arrays): kpis avgBasket a/b null and change null; no NaN anywhere **(Review Focus 4)**.
  - `hubDayFallbacks('compare','','','2026-12-03')` -> 12-01..12-03; export header keys in the order above; the
    product export row for P1 in a `change(110,100)`-shaped case carries `% perubahan` = 10.
- [ ] **Step 2: Run to verify they fail** — `corepack pnpm --filter @mandalika/backoffice exec vitest run src/screens/reports/periodCompare.test.ts`
  (in a fresh worktree `node node_modules/vitest/vitest.mjs run ...` from `apps/backoffice`).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass**, plus the existing `peakHours.test.ts`.
- [ ] **Step 5: Commit** — `feat(period-compare): Backoffice presets, change and export helpers`

### Task 4: The Bandingkan Periode tab and hub wiring

**Files:**
- Create: `apps/backoffice/src/screens/reports/PeriodCompareTab.tsx`
- Modify: `apps/backoffice/src/lib/router/routes.ts` (`tab('compare', 'bandingkan-periode', 'Bandingkan Periode', 'view_reports')`
  right after `peak`), `apps/backoffice/src/screens/Reports.tsx`
- Test: `apps/backoffice/src/lib/router/routes.test.ts` (tab listed after Jam Ramai); hub helpers in Task 3's test file

**Interfaces:**
- Consumes: Task 3 helpers, `api.getPeriodCompare`, existing `peakRangeError` (366-day / missing-date message), `usePolledQuery`.
- Produces: `PeriodCompareTab({ a, b, outletId, outletName }: { a: DayRange; b: DayRange; outletId: string; outletName: string | null })`.

Hub (`Reports.tsx`): `ReportTab` gains `'compare'`; Periode A = the hub's Dari/Sampai (URL `dari`/`sampai`; default from
`hubDayFallbacks`); on `compare` the hub card shows a "Periode A" preset select (like the `peak` select, using
`comparePresetOf`/`compareRangeA`), A's Dari/Sampai, then "Periode B" select plus B's Dari/Sampai inputs. B state is
URL query read through a second `useListState` schema in `Reports.tsx`: `pb` (mode, default `bulan-lalu`), `pbDari`,
`pbSampai`. Shown B range = `compareRangeB(pb, A)`, or `pbDari..pbSampai` when `pb = pilih`. Editing a B date writes
`pb=pilih` plus both B dates (the edited one and the one shown); picking another B mode clears `pbDari`/`pbSampai`. A date
edits on `compare` write both dates like `peak` (`peakDateEdit`). Range errors: A = existing `rangeError` path
(`dateRangeError` + `peakRangeError` on `compare` too); B = the same two checks, prefixed "Periode B: ", run on the
resolved B range for every mode (a valid 366-day A can shift to a 367-day B); either error hides the tab body. Never
write A and B state in the same event handler (each `setState` rebuilds from the current URL and navigation is async,
so a second write in the same event can drop the first).

Tab layout (mirror `PeakHoursTab`): `usePolledQuery(fetch, [a.from, a.to, b.from, b.to, outletId], 300000)`; a line
"Periode A: <tanggal> (<n> hari) · Periode B: <tanggal> (<m> hari)" with the existing Indonesian date formatter, then
`periodNotes`; four tiles (label; "A" value; "B" value; Selisih + % in `text-success`/`text-danger`, "baru" or blank per
`change`; money as Rupiah, counts as integers); footnote "Refund dikurangkan pada hari refund, sama seperti Ringkasan.";
"Per outlet" `DataTable` only when `outletId === ''` with its own Unduh CSV / Unduh Excel (`bandingkan-periode-outlet`);
"Per produk" card with "Cari produk" input, "Urutkan" select, first 50 rows and a "Tampilkan semua (<n>)" button, the
product footnote, and Unduh CSV / Unduh Excel (`bandingkan-periode-produk`, all rows matching the search in the current
sort). `ExportButton` with `filterSummary: compareFilterSummary(...)` as on Jam Ramai. Loading / error / retry as
`PeakHoursView`. Empty state when both sides have 0 transactions, 0 net and no products.

- [ ] **Step 1: Write the failing tests** (routes list `compare` right after `peak` under Laporan; the B-range
  resolution helper you extract for the hub — `pb` default, `pilih` with dates, and an invalid `pilih` range giving
  the "Periode B: " message **(Review Focus 5)**).
- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full backoffice vitest suite, `tsc -p tsconfig.json --noEmit` and `tsc -p tsconfig.tests.json --noEmit` (in `apps/backoffice`).
- [ ] **Step 5: Commit** — `feat(period-compare): Bandingkan Periode report tab`

### Task 5: Browser scenario, local check, hand-over

**Files:**
- Create: `tests/browser/backoffice-periodcompare-scenarios.ts`
- Modify: `tests/browser/required-scenarios.json` (`BO-PERIOD-COMPARE`), `tests/browser/accepted.spec.ts`, `HANDOFF.md`,
  spec §3 (record the owner's refund-day decision for this report)

- [ ] **Step 1:** Scenario `BO-PERIOD-COMPARE` (synthetic API like `backoffice-peakhours-scenarios.ts`): open Laporan >
  Bandingkan Periode; the request carries A = 1st of this month..today and B = the same days last month (computed with
  the Task 3 helpers' rules); tiles show A/B values and a green up / red down change; the Per outlet table shows under
  Semua Outlet; "Cari produk" narrows the product rows; switching Periode B to "Tahun lalu" changes `bFrom`/`bTo` in the
  next request; Unduh CSV (produk) saves a file whose header is the export column order; `captureShot` at 1440x900
  plus Jam Ramai at the same width for the side by side.
- [ ] **Step 2:** Run the scenario, then `corepack pnpm browser:ci` (or the targeted runner the Jam Ramai session used).
- [ ] **Step 3:** Local check on the local stack (localhost, local test accounts only): Bandingkan Periode next to Jam
  Ramai and Performa Sales at 1440x900, screenshots into `docs/plans/2026-12-03-bandingkan-periode/`; confirm A and B
  totals equal `GET /reports/summary` `netSales` / `totalOrders` for each range. If the local load DB is available,
  time a 366-day Semua Outlet call (report the time; tune only with a plan if it exceeds 2 s).
- [ ] **Step 4:** HANDOFF board entry (what, branch, gates; release: backend first, then Backoffice; no migration, no
  OTA; rollback = previous backend revision) and spec §5 notes: % uses |B| (so a negative B, an outlet with only
  refunds, still reads up as positive) and the month-shift last-day rule. (The §3 refund-day decision is already recorded.)
- [ ] **Step 5: Commit** — `test(period-compare): BO-PERIOD-COMPARE scenario` then `[CF-Pages-Skip] [skip ci] docs: HANDOFF Bandingkan Periode built`.
