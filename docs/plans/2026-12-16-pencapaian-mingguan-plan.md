# Pencapaian Mingguan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Execution (decided):** Sonnet 5.5 (medium) implementers, one Opus review per task, then a whole-branch Opus review.

**Goal:** A Backoffice report that compares each outlet's bottle target with the bottles sold, per Monday-Sunday week or per day group (S-K / J / S / M), with an editor for the targets and for which sizes count as a bottle.

**Architecture:** The server returns, per outlet, the month's target and the net bottles per business day. A pure TypeScript module turns that into weeks, day groups, percentages and totals, so filters need no new request. Targets and bottle sizes live in two new tables that only we write.

**Tech Stack:** Go (chi, pgx), OpenAPI-first codegen (`go run ./cmd/codegen` → `internal/api/api.gen.go`; `corepack pnpm gen:api` or the script `gen:check` names → `packages/api/src/schema.d.ts`), PostgreSQL 18, React + Tailwind v4, Vitest (node env, `renderToStaticMarkup`), Playwright Chromium gate.

**Spec:** `docs/plans/2026-12-16-pencapaian-mingguan-spec.md` (approved 2026-12-16). Mock-up: `docs/plans/2026-12-16-pencapaian-mingguan/mockup.png`. Read both before your task.

## Global Constraints

- **Day groups:** `monThu` (S-K, Senin-Kamis), `friday` (J, Jumat), `saturday` (S, Sabtu), `sunday` (M, "Hari Minggu" in UI so it can't be read as "week"). Weeks are Monday-Sunday clipped to the month.
- **Target:** whole numbers 0..100000 per day. Exceptions: exact dates inside the month, at most 31, replace that date only. No row = "belum diatur"; 0 is a real zero.
- **Bottle = size label** (`order_items.variant_size`, exact text) with `bottle_sizes.counts_as_bottle = true`. No row = "belum diatur", not counted.
- **Free lines don't count:** skip a line when `reward_promotion_id IS NOT NULL AND subtotal = 0`. A *discounted* reward line (paid, subtotal > 0) counts. A Rp0 line with no reward promotion counts (the catalogue can hold Rp0 prices).
- **Sold:** orders with status `completed`, `partially_refunded` or `refunded`, on `orders.business_date`. `cancelled` (void) never counts, nor do its refunds.
- **Refunds:** `order_refund_items.quantity` on `order_refunds.refund_business_date`, charged to the SALE's outlet (`orders.outlet_id`, never `order_refunds.outlet_id`), under the same size and free-line rules. A day may be negative.
- **Start date:** the outlet's first non-cancelled `orders.business_date` ever. Days before it count for neither target nor actual. No sale ever, or a first sale after the month = "belum di POS": out of the table and the totals.
- **Counted days:** date < the outlet's today, plus today when `todayClosed`. Today = the outlet's own timezone (`business_date_at(outlet, now())`). `todayClosed` = a closed shift with `business_date = today` exists and no open shift with that date.
- **Percentage** = sum actual / sum target. Null when target is 0 or missing, or no counted day. The footer is null with a count when a row in it has no target.
- **Access:** report = `view_reports` and role admin or manager (a cashier gets 403 even with the permission, and no tab). Targets and sizes = `auth.CatalogueWide` (middleware `mw.RequireCatalogueWide()`) inside the `view_reports` group. No new permission key.
- **Scope:** admin and "Semua Outlet" managers follow the header outlet choice (`scope(r)`). A manager with ticked outlets gets every outlet in `auth.CoverageFrom`, whatever the header says. `read.Scope` and `scope()` stay unchanged.
- **Not touched:** POS app, sync, content versions, stock, existing reports' numbers. No `package.json` change.
- **Codegen:** no test under `backend/internal/api` or `backend/internal/codegen`. Optional fields instead of `nullable: true` (a missing target is an absent field).
- **Migration:** `0118_bottle_targets.sql`. Never edit an existing migration.
- **Copy:** Indonesian, sentence case. Same names everywhere: "Pencapaian Mingguan", "Atur target", "Ukuran botol", "belum diatur", "belum di POS", "S.d. hari ini", "Penuh", "Per minggu", "Per kelompok hari".
- **UI:** light theme, tokens only (no hex), numbers right-aligned and `tabular-nums`, status never by colour alone, targets ≥ 24 px, works at 1024/1366/1440/1920. Follow "the Backoffice design rules"; name no outside design system anywhere in the repo.
- **Public repo:** invented outlets and numbers only, in code, tests and commits.
- **Commits:** conventional type, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Run `git commit` as its own command. Do not push.
- **Postgres gate:** prefix `WA`, test `TestWeeklyAchievementPostgres`, port `26495`, run with `python scripts/ci/postgres_gate.py --go-runner docker --only WA --output artifacts/postgres/wa.json` (or the native form in the script's help). Plain `go test` skips it.

## Review Focus

1. **A full refund made in a later week.** The sale stays in its own week; the later week drops. Task 1: `refund_lands_on_refund_day`.
2. **A cross-outlet return.** The selling outlet loses the bottle, the returning outlet doesn't. Task 1: `cross_outlet_return_charges_selling_outlet`.
3. **Early morning on the 1st, or a month with no finished day yet.** No NaN, no 0%; dashes and no crash. Task 3: `first day of the month, nothing closed yet`.
4. **Two people save targets.** The second save is refused as a whole and nothing of it is stored. Task 2: `stale_version_refuses_whole_save`.
5. **Outlets in different timezones around midnight.** Each outlet uses its own today. Task 3: `uses each outlet's own today`.

---

### Task 1: Migration and the report endpoint

**Files:**
- Create: `backend/internal/db/migrations/0118_bottle_targets.sql`, `backend/internal/read/weekly_achievement.go`, `backend/internal/handlers/weekly_achievement.go`, `backend/internal/handlers/weekly_achievement_integration_test.go`
- Modify: `backend/api/openapi.yaml` (beside `/reports/period-compare`), generated `backend/internal/api/api.gen.go` and `packages/api/src/schema.d.ts`, `packages/api/src/client.ts` (and its exported types), `backend/internal/server/server.go` (view_reports group), `scripts/ci/postgres_gate.py` (append `("WA", "TestWeeklyAchievementPostgres", 26495, "wa")`)

**Interfaces produced:**

```sql
CREATE TABLE bottle_sizes (
  size text PRIMARY KEY, counts_as_bottle boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid);
CREATE TABLE outlet_bottle_targets (
  outlet_id uuid NOT NULL REFERENCES outlets(id) ON DELETE CASCADE,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  mon_thu integer NOT NULL, friday integer NOT NULL, saturday integer NOT NULL, sunday integer NOT NULL, -- each CHECK BETWEEN 0 AND 100000
  overrides jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(overrides) = 'object'),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  PRIMARY KEY (outlet_id, month));
```
Seed `bottle_sizes` with the 19 labels of spec question 1 (11 true, 8 false), `ON CONFLICT DO NOTHING`.

```
GET /api/v1/reports/weekly-achievement?month=YYYY-MM   operationId getWeeklyAchievement
→ { data: WeeklyAchievementReport }
BottleTarget            { monThu, friday, saturday, sunday: integer; overrides: map<date, integer> }
WeeklyAchievementOutlet { outletId, outletName; startDate?: date; today: date; todayClosed: boolean;
                          target?: BottleTarget; bottles: map<date, integer> }
WeeklyAchievementReport { month; outlets: WeeklyAchievementOutlet[]; unclassifiedSizes: string[] }
client: getWeeklyAchievement(month: string): Promise<WeeklyAchievementReport>
Go: func (r *Repo) WeeklyAchievement(ctx context.Context, all bool, outletIDs []string, month time.Time) (api.WeeklyAchievementReport, error)
```
Outlets: active ones in scope plus inactive ones with bottles in the month, ordered by name. `bottles` holds only days with a movement. `unclassifiedSizes`: sizes with no `bottle_sizes` row that are on an active variant of a sellable product or on a sale line of the month in scope, sorted.

- [ ] **Step 1: Write `TestWeeklyAchievementPostgres`** with `gatePool(t, "WA", 26495)`, three outlets (A Jakarta, B Makassar, C never sold), sales in October 2026 dated through `business_date`. Subtests and assertions:
  - `sums_bottle_sizes_only`: one order with `120ml EXTRAIT DE PARFUM` ×2, `15ml GIFT SET BOX` ×1, `10ml ATOMIZER` ×3, `2ml PARFUM INTENSE` ×1 → that day = 3.
  - `bundle_counts_one`: three lines of one `bundle_group` (110ml, 10ml, 2ml) → 1.
  - `free_reward_skipped_discounted_reward_counts`: a reward line with subtotal 0 → 0; with subtotal 50000 → 1; a Rp0 line without a reward promotion → 1.
  - `refund_lands_on_refund_day`: sale of 2 on 05 Oct fully refunded on 14 Oct → `{"2026-10-05": 2, "2026-10-14": -2}`. Also a partial refund of 1.
  - `cross_outlet_return_charges_selling_outlet`: sale at A, `order_refunds.outlet_id` = B → A has -1 that day, B has no entry.
  - `void_ignored`: cancelled order → no entry and it doesn't set `startDate`.
  - `start_date_is_first_sale_ever`: a sale in September sets it for October's report too; C has none.
  - `today_closed`: insert shifts dated today: none → false; open → false; closed → true; closed + a second open → false.
  - `unclassified_size_listed_not_counted`: a line sized `75ml NEW` → in `unclassifiedSizes`, not in `bottles`.
  - `target_returned`: a row for October appears with its overrides; none for November.
  - `scope_and_roles` through the real router middleware like `period_compare_integration_test.go`: admin without outlet → 3 outlets; admin with header A → only A; manager covering A and B with header A → A and B; manager covering all → 3; cashier holding `view_reports` → 403; `month=2026-13`, `month=2026-1` and no month → 400.
- [ ] **Step 2: Run the WA gate, expect FAIL** (compile error).
- [ ] **Step 3: Implement** migration, OpenAPI, codegen, repo, handler, route. One aggregate per side (sold, returned), joined by outlet and day; the start date through a `LATERAL ... ORDER BY business_date LIMIT 1` on `idx_orders_outlet_business_date`. Handler: role check first, then month parse (`YYYY-MM`, years 2020-2100), then scope.
- [ ] **Step 4: Verify:** WA gate PASS; `cd backend && go vet ./... && go test ./...`; `corepack pnpm gen:check`; `corepack pnpm typecheck`.
- [ ] **Step 5: Commit** `feat(backend): weekly bottle achievement report`.

### Task 2: Targets and bottle sizes, read and save

**Files:**
- Create: `backend/internal/write/bottle_targets.go`, `backend/internal/read/bottle_targets.go`, `backend/internal/handlers/bottle_targets.go`
- Modify: `openapi.yaml`, generated files, `client.ts`, `server.go`, the WA test (new subtests)

**Interfaces produced** (all behind `view_reports` + `mw.RequireCatalogueWide()`):

```
GET /api/v1/bottle-targets?month=YYYY-MM → { data: BottleTargetMonth }
PUT /api/v1/bottle-targets   body BottleTargetSave → { data: BottleTargetMonth }
GET /api/v1/bottle-sizes → { data: BottleSize[] }
PUT /api/v1/bottle-sizes     body { size, countsAsBottle } → { data: BottleSize[] }
BottleTargetRow   { outletId, outletName; onPos: boolean; target?: BottleTarget; version: integer (0 = no row); updatedAt?; updatedByName? }
BottleTargetMonth { month; outlets: BottleTargetRow[] }   // every active outlet, by name, whatever the header says
BottleTargetSave  { month; items: [{ outletId, version, target?: BottleTarget }] }   // no target = clear the row
BottleSize        { size; variantCount: integer; countsAsBottle?: boolean }   // unset first, then by size
client: getBottleTargets(month), saveBottleTargets(input), listBottleSizes(), setBottleSize({ size, countsAsBottle })
```
The save is one transaction. Version mismatch on any item → 409 "Target sudah diubah orang lain. Muat ulang lalu ulangi." with nothing stored. Validation failure → 422 with the outlet named: "Target <outlet> harus bilangan bulat 0 sampai 100.000." or "Tanggal pengecualian <outlet> harus di dalam bulan ini." 1..200 items, no duplicate outlet (400). Unknown outlet or size → 404. Lock the affected rows in outlet-id order; two inserts of the same new row must end in one success and one 409.

- [ ] **Step 1: Add subtests:** `save_and_read_back` (12/15/20/18 with `2026-10-06: 0`, version 1, updatedByName), `save_again_bumps_version`, `stale_version_refuses_whole_save` (two items, one stale: neither changes), `concurrent_first_save_one_wins`, `clear_removes_row`, `refuses_bad_numbers_and_dates` (-1, 100001, override 2026-11-01, override -1), `sizes_list_and_set` (a size only on a variant shows without `countsAsBottle`; setting it changes the report's count for a past day), `only_catalogue_wide` (manager with ticked outlets → 403 on all four, Semua Outlet manager → 200, cashier → 403).
- [ ] **Step 2: Run the WA gate, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify** as in Task 1 Step 4.
- [ ] **Step 5: Commit** `feat(backend): bottle targets and bottle sizes`.

### Task 3: The calculation module

**Files:**
- Create: `apps/backoffice/src/screens/reports/weekly/weeklyAchievement.ts`, `weeklyAchievement.test.ts` (same folder)

**Interfaces produced** (pure, no React, no clock: "today" comes from the data):

```ts
export type DayGroup = 'monThu' | 'friday' | 'saturday' | 'sunday'
export const DAY_GROUPS: readonly DayGroup[]
export interface BottlePlan { monThu: number; friday: number; saturday: number; sunday: number; overrides: Record<string, number> }
export interface WeeklyOutlet { outletId: string; outletName: string; startDate?: string; today: string; todayClosed: boolean; target?: BottlePlan; bottles: Record<string, number> }
export type Basis = 'toDate' | 'full'
export type ColumnMode = 'week' | 'group'
export interface Week { start: string; dates: string[]; from: string; to: string }
export interface Cell { target: number | null; actual: number; pct: number | null; countedDays: number; unset: number }
export interface MatrixColumn { key: string; kind: ColumnMode; index: number; dates: string[]; isCurrent: boolean }
export interface MatrixRow { outletId: string; outletName: string; startedOn?: string; cells: Cell[]; total: Cell }  // startedOn only when inside this month and after the 1st
export interface Matrix { columns: MatrixColumn[]; rows: MatrixRow[]; footer: Cell[]; total: Cell; fullTarget: number | null
  running: { bottles: number; outlets: number }; closedToday: number; notOnPos: { outletId: string; outletName: string }[] }
export function monthDates(month: string): string[]
export function dayGroup(date: string): DayGroup
export function calendarWeeks(month: string): Week[]
export function plannedTarget(plan: BottlePlan, date: string): number
export function monthTarget(plan: BottlePlan, month: string): number
export function fullWeekTarget(plan: BottlePlan): number           // monThu*4 + friday + saturday + sunday
export function previousMonth(month: string): string
export function buildMatrix(input: { month: string; outlets: WeeklyOutlet[]; week: string | 'all'; group: DayGroup | 'all'; basis: Basis; columns: ColumnMode }): Matrix
```
`actual` sums counted days in both bases. `full` sums the target over every in-scope day from the start date. `running` and `closedToday` respect the week and group filters. Dates are handled as UTC strings.

- [ ] **Step 1: Write the tests** (plan P = 12/15/20/18):
  - October 2026: 31 dates; 5 weeks; first `2026-10-01..04`, last `2026-10-26..31`; `monthTarget(P)` = 451; week of 5 Oct = 101; first week = 65; February 2024 has 29 dates; `monthDates('2026-13')` throws.
  - Override `{ '2026-10-06': 0, '2026-10-09': 30 }` → 454; 13 Oct still 12.
  - To-date, today 15 Oct: not closed → target 202, 14 counted days; closed → 214, 15 days. Week of 12 Oct: 36 then 48. Week of 19 Oct: target 0, pct null, `countedDays` 0. Group monThu: 96, then 108 when closed.
  - Full basis: target 451 in both cases, `actual` still excludes an unclosed today.
  - Two outlets, ratio of sums: A = P, B = P with monThu 1, week of 12 Oct, today 15 Oct, A closed with 6 on the 12th and 6 on the 15th, B open → targets 48 and 3, footer 51, actual 12, pct 12/51.
  - Zero plan → target 0, pct null. No plan → row target null; footer target and pct null, `unset` 1.
  - Start date 9 Oct with P → week 1 has no counted days; month full target = sum of P over 9..31 Oct; `startedOn` `2026-10-09`. Start date 1 Oct or earlier → no `startedOn`. No start date, or 2 Nov → only in `notOnPos`, not in rows or footer.
  - Group columns: 4 columns, each the same as the filtered total; their sum equals the total. With `week` set they cover that week only.
  - `first day of the month, nothing closed yet`: today 1 Oct, open → every pct null, every value finite.
  - `uses each outlet's own today`: A today 15, B today 16, both open → 14 and 15 counted days.
  - Negative day: 5 sold, -7 returned → actual -2, pct negative, finite.
  - A past month: to-date equals full. A future month: 0 counted days.
- [ ] **Step 2: Run** `corepack pnpm --filter ./apps/backoffice exec vitest run src/screens/reports/weekly` → FAIL.
- [ ] **Step 3: Implement.** No mutation of inputs.
- [ ] **Step 4: Verify:** tests PASS, `tsc -p apps/backoffice/tsconfig.tests.json --noEmit` clean.
- [ ] **Step 5: Commit** `feat(backoffice): weekly achievement calculation`.

### Task 4: The report page

**Files:**
- Create in `apps/backoffice/src/screens/reports/weekly/`: `WeeklyAchievementPage.tsx` (data, URL state, header), `WeeklyMatrix.tsx` (table), `weeklyView.ts` (labels, tiles, export rows; pure), tests `WeeklyAchievementPage.test.tsx`, `weeklyView.test.ts`
- Modify: `lib/router/routes.ts` (tab `weekly`, slug `pencapaian-mingguan`, label `Pencapaian Mingguan`, `view_reports`, plus a new optional `noCashier: true` on `RouteTab` honoured by `canSeeTab`), `screens/reports/chooserGroups.ts` (key `weekly` first in "Analisis penjualan"), `screens/Reports.tsx` (early branch that renders the page with the "Pilih laporan" button; the shared date card doesn't show), and their tests

**Interfaces:** consumes Task 1's client call and Task 3's module. Produces `WeeklyAchievementPage({ outletId, outletName, canEdit, chooserButton })`; `canEdit = canEditCatalogue(user)`. Task 5 plugs into URL key `layar` (`target` | `ukuran`).

- URL keys through `useListState`: `bulan` (default current month), `minggu` (week start, default all; dropped when the month changes), `hari`, `target` (default `toDate`), `kolom` (default `week`), `layar`. Invalid values fall back to the default.
- Layout as mock-up screens 1 and 2: `PageHeader` (title, "Desember 2026 · botol · data s.d. 16 Desember 2026", actions), `FilterBar` with labels above and the "Cakupan" line, `StatTiles` (Pencapaian, Aktual, Target s.d. hari ini / Target penuh, full target of the selection), matrix card titled "Per outlet (n)" with CSV and XLSX, footnotes. For a manager with several ticked outlets the Cakupan line says "Semua outlet Anda (n)".
- Matrix: semantic table, two header rows with `scope`/`headers`, sticky first column, horizontal scroll inside the card only, current week marked with the word "Kini", reached target = check icon + green with hidden text "target tercapai". No counted day → "—"; missing target → "belum diatur". Numbers `id-ID`, one decimal for %.
- States: first load, error with "Coba lagi", stale data kept on a failed refresh, month without rows ("Belum ada outlet dengan penjualan pada bulan ini"), strip for `unclassifiedSizes` ("n ukuran baru belum diatur: … Penjualannya belum dihitung.") with a link to `layar=ukuran` when `canEdit`, strip for outlets without a target with a link to `layar=target` when `canEdit`, and "n outlet belum di POS" with a disclosure listing names.
- Poll every 60 s; filters must not refetch. Export rows match the table as shown, include the total row, and neutralise spreadsheet formulas through the existing export helper.

- [ ] **Step 1: Write the tests:** `weeklyView` (tile texts for running/closed today, missing target, filter labels; export header and total row; week label "Minggu 2", "7–13 Des"); page markup via `renderToStaticMarkup` of the presentational view (rows, "—", "belum diatur", "Kini", not-on-POS line, edit actions absent when `canEdit` is false); routes (`canSeeTab` hides it from a cashier with `view_reports`, shows it to a manager); chooser group order.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement. Step 4: Verify:** backoffice vitest, both tsconfigs, `corepack pnpm --filter ./apps/backoffice build`.
- [ ] **Step 5: Commit** `feat(backoffice): Pencapaian Mingguan report`.

### Task 5: Target editor and bottle sizes

**Files:**
- Create in the same folder: `TargetEditor.tsx`, `targetDraft.ts` (pure), `OverridesDialog.tsx`, `BottleSizes.tsx`, tests `targetDraft.test.ts`, `TargetEditor.test.tsx`, `BottleSizes.test.tsx`
- Modify: `WeeklyAchievementPage.tsx` (render by `layar`; non-editors fall back to the report)

**Interfaces** (`targetDraft.ts`):

```ts
export interface DraftRow { outletId: string; outletName: string; onPos: boolean; version: number; values: Record<DayGroup, string>; overrides: Record<string, number> }
export function toDraft(rows: BottleTargetRow[]): DraftRow[]
export function rowError(row: DraftRow, month: string): string | null   // all four empty and no overrides = fine (unset); partly filled = "Isi keempat target harian."
export function dirtyItems(saved: BottleTargetRow[], draft: DraftRow[]): BottleTargetSave['items']   // only changed rows; emptied row = no target
export function fillFromPrevious(draft: DraftRow[], previous: BottleTargetRow[]): { draft: DraftRow[]; filled: number }   // only rows with all four empty; four numbers, never overrides
```

- Mock-up screen 3: back link "← Kembali ke Pencapaian Mingguan", month select, info strip (copy from the mock-up), grid of every active outlet with 4 number inputs (each labelled with outlet and day group), live "Sepekan penuh" and "Sebulan", exceptions link opening `OverridesDialog` (date select limited to the month, number, list with remove), "belum di POS" tag, last editor and time, `SaveBar`.
- "Salin dari bulan lalu" fills the draft and says how many outlets it filled ("12 outlet terisi. Periksa lalu simpan."), or "Tidak ada yang bisa disalin dari November 2026." Saving is always the explicit button.
- Leaving or switching month with unsaved changes asks first (`useUnsavedChanges`). A failed save keeps the draft; 409 shows the server's message with "Muat ulang". Only changed rows are sent. A background refresh never overwrites a draft.
- Mock-up screen 4: sizes with variant count and a `Switch` per row with the word Ya/Tidak, unset rows first with "Belum diatur" and two buttons (Ya / Tidak), saved at once ("Disimpan langsung. Berlaku juga untuk bulan yang sudah lewat."), switch rolled back with a message when the save fails.
- A save refreshes the report when the user goes back.

- [ ] **Step 1: Write the tests** for the draft functions (each rule above; whole numbers 0..100000; "1.250" accepted as 1250, "12,5" and "-1" refused) and for the markup (labels, unset rows first, disabled save with the reason).
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement. Step 4: Verify** as in Task 4.
- [ ] **Step 5: Commit** `feat(backoffice): bottle target editor and bottle sizes`.

### Task 6: Browser scenario

**Files:**
- Create: `tests/browser/backoffice-weekly-scenarios.ts`
- Modify: `tests/browser/accepted.spec.ts`, `tests/browser/required-scenarios.json` (id `BO-WEEKLY`), any count the reporter or fixture pins

- [ ] **Step 1: Scenario** on the synthetic API: open from the chooser; matrix shows the expected target, actual and %; Kelompok hari → Jumat changes numbers without a new request; Kolom → Per kelompok hari shows S-K/J/S/M; Atur target → edit one outlet → save sends only that outlet with its version; CSV header matches. Screenshots at the shared viewports through `captureShot`.
- [ ] **Step 2: Run** `corepack pnpm browser:ci`, expect PASS, and `corepack pnpm quality:ci`, expect PASS.
- [ ] **Step 3: Commit** `test(browser): Pencapaian Mingguan scenario`.

## After the tasks (main session)

1. Whole-branch Opus review, fix wave, focused re-review.
2. Local stack: seed the spec's "Done when" cases, compare the matrix with hand-computed numbers, check roles by direct request, side-by-side with the mock-up at 1024/1366/1440/1920.
3. Speed: the report query on `mandalika_load` (migrated to 0118) for one month, all outlets; record `EXPLAIN (ANALYZE, BUFFERS)` in `docs/qa/`.
4. Update HANDOFF, re-check that 0118 is free on origin, then ask the owner for the gate push.
