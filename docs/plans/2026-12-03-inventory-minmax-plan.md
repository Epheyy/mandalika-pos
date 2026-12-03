# Inventory min/max (slice 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Maks level beside PAR, plus Stok rendah (with a suggested quantity, "Saran") and Stok berlebih lists in Daftar Stok, driven by company lead-time, cover and safety settings and an optional per-outlet lead time.

**Architecture:** One pure Go function `read.ComputeLevels` holds every Min/Target/Saran/over formula. `read.StockLevels` calls slice 1's `read.StockHealth` for on hand, in transit and the unrounded 30-day sales, adds PAR, Maks, outstanding ("Diminta") and lead time from one small read, then filters, sorts, totals and pages in Go. Maks is saved through its own endpoint on `noBumpTx`, so tablets never re-pull the catalog.

**Tech Stack:** Go (chi, pgx), OpenAPI-first codegen (`go run ./cmd/codegen`, `openapi-typescript` → `packages/api`), PostgreSQL 18, React + Tailwind Backoffice, Vitest, Playwright (Chromium gate).

**Spec:** `docs/plans/2026-12-03-inventory-minmax-spec.md` (approved 2026-12-03). Plan drafted by an Opus planner, saved and ruled by the controller.

## Global Constraints

- Defaults: lead time **3**, cover days **14**, safety stock **3** days of sales (`app_settings.lead_time_days`, `cover_days`, `safety_days`).
- Ranges: lead time **1–60**, cover days **1–90**, safety **0–30**; the outlet lead time is **1–60** or blank (= company default).
- Setting labels (verbatim): card title `Saran stok`, beside `Stok mati`, in Pengaturan > Operasional; fields `Lead time (hari)`, `Hari cakupan`, `Stok pengaman (hari jual)`; outlet field `Lead time (hari)` with placeholder `Default perusahaan: <n>`, n = the live company value (fallback 3).
- Refusal (verbatim): `Maks harus sama atau lebih dari PAR.` for a Maks below PAR and for a PAR above Maks.
- List names (verbatim): picker `Stok mati | Stok rendah | Stok berlebih`; Min suffixes `(PAR)` / `(hitung)`.
- Avg daily sales comes from slice 1's unrounded `SoldLast30`/`SellingDays` (`read/stock_health_calc.go:3-4`); in transit is slice 1's `inTransitSQL`. Neither is ever recomputed.
- Formulas (spec §5), `need(d) = ceil(SoldLast30*d / SellingDays)` in integer arithmetic: Min = PAR, else `need(L+safety)` when sold > 0, else none; Target = `need(L+C+safety)`, raised to Min, then lowered to Maks; Saran = `max(0, Target − max(stock,0) − inTransit − outstanding)`; low = stock ≤ Min; over = Maks set and stock > Maks.
- The red PAR badge keeps its meaning (stock ≤ PAR). A calculated Min shows no badge.
- No cost, value, margin or money field anywhere (API, screen, CSV). No PIN. Light theme only, Kertas & Emas tokens and components only.
- Speed: each list ≤ **1,000 ms** on the load-test DB (about 4.5× real volume), like Stok mati.
- Settings and the outlet lead time are present-only: an absent key leaves the stored value; only an explicit `null` clears the outlet lead time. `settingsDiff.ts` `PRESENT_ONLY_KEYS` gains the three keys.
- A Maks save never bumps `content_versions` (`write/warehouse.go:501` is the PAR path, which does). PAR and Maks saves never clear each other.
- Scope: `scope()` (`handlers/handlers.go:95-117`): admin or all-outlets Manajer with no outlet → all active outlets; restricted Manajer → one covered outlet; an uncovered uuid → 403 (`middleware.go:110`); junk → 400 `outletId tidak valid`.
- Migration: `0113_inventory_min_max.sql` (latest on `origin/prod-hardening` is 0112 today). Re-check right before merge and renumber if needed. Start with `SET LOCAL lock_timeout = '5s';`.
- Every Go file that mentions `outlet_variant_stock` is classified in `stockSeqAllowlist` (`write/stockseq_guard_test.go`). Every backend verification runs the **full** `go test ./...` from `backend/`.
- OpenAPI first, then `go run ./cmd/codegen` (from `backend/`) and `corepack pnpm --filter @mandalika/api gen`; `go run ./cmd/codegen -check` and `corepack pnpm gen:check` must pass. Optional response fields are omitted, never `nullable` on a `$ref` (openapi-typescript drops it).
- Postgres checks extend the existing IR gate (`TestInventoryReportsPostgres`, port 26492). No new gate or port. Run: `python scripts/ci/postgres_gate.py --go-runner docker --only IR --output artifacts/postgres/ir.json`.
- No new top-level test in `internal/api` or `internal/codegen` (otherwise `scripts/ci/codegen_gate.py` CONTRACT/GUARD must list it). No `package.json` change expected (otherwise ship `pnpm-lock.yaml`).
- Gates per task, as relevant: backend `go vet ./...`, `gofmt -l .` (prints nothing); Backoffice `corepack pnpm --filter @mandalika/backoffice test`; types `corepack pnpm typecheck:ci`; browser `corepack pnpm browser:ci`.
- A Bash hook blocks `git commit` in a command containing ` -n`: `git add` and `git commit` are always separate steps.
- Release: backend first (migration and endpoints; the old Backoffice ignores them), then the Backoffice. No POS change, no OTA, no APK.

## Review Focus

1. **Outstanding counted twice or not at all** across PB submitted → approved → fulfilled (draft) → draft edited → sent → received; a fulfilled PB whose transfer was cancelled, then re-fulfilled; a hand-made draft; draft, rejected and cancelled PBs. Task 5 `outstanding_walk_counted_once`, `outstanding_cancelled_then_refulfilled`, `outstanding_handmade_draft_and_excluded`.
2. **Clamp order and rounding at the edges:** avg 0 with and without PAR, an outlet live 10 days, negative on hand, calculated Min above Maks, Saran above Maks − stock. Task 5 `TestComputeLevels`; SQL path `levels_new_outlet_and_override`.
3. **Present-only saves from an older client:** a settings save without the keys, an outlet save or activate/deactivate toggle without `leadTimeDays`, an explicit `null` clearing it, a PAR save keeping Maks and the other way round. Task 1 `setting_reorder_days`; Task 2 `outlet_lead_time_present_only` and the `outletToggleBody` Vitest; Task 3 `max_par_never_clear_each_other`.
4. **Maks bumping the tablets' version, or a refused save half-applied:** a PAR/Maks conflict in either direction leaves both values unchanged. Task 3 `max_write_no_version_bump`, `max_par_refusals`.
5. **A restricted Manajer reaching an uncovered outlet** through the list, the CSV, the Maks save or the PAR save, by `all`, another uuid or junk. Task 6 `levels_http_scope`; Task 3 `TestSetOutletMaxScope` and its PAR twin.

## Rulings (Claude, 2026-12-03; owner can overrule)

| # | Ruling | Cost if wrong |
|---|---|---|
| R1 | Maks has its own endpoint `PUT /inventory/outlet-max?id=` on `noBumpTx`. `OutletPar.ParLevel` is `*int`, so riding on PAR would clear PAR, and `bumpOutletTx` bumps the content version. | One endpoint. |
| R2 | PAR ≤ Maks is enforced in the upsert itself (`ON CONFLICT … DO UPDATE … WHERE`; 0 rows affected = refused). No DB CHECK: its 23514 maps to the generic `msgDataConflict` and would break a rolled-back backend's PAR saves. Same message both ways. | During a backend rollback PAR can be raised above Maks; Target is still capped at Maks. |
| R3 | A calculated Min (no PAR) is capped at Maks, so one variant is never on both lists. | One `min()`. |
| R4 | Stok rendah sort: days of inventory ascending, no-sales rows (nil) last; then Saran descending; then outlet name, product name, size, product id. Stok berlebih: Lebih descending, then the same tie-breakers. | Sort order. |
| R5 | Keys come from `StockHealth` (stock rows ∪ in-transit). Outstanding on a key with no stock row is ignored: no row means no PAR and no sales, so no Min. | — |
| R6 | Copy the spec doesn't give (verbatim): `Lead time harus 1–60 hari.`, `Hari cakupan harus 1–90 hari.`, `Stok pengaman harus 0–30 hari.`, server `Maks harus 0 atau lebih.`, client `Maks harus berupa bilangan bulat 0 atau lebih, atau dikosongkan.`, `kind harus low atau over`. | Text. |
| R7 | Headers are full words (`Dalam perjalanan`, `Hari persediaan`), not the mock's abbreviations. Abbreviate only if 1366 px overflows, and the owner picks. | Header text. |
| R8 | `Jual/hari` one decimal id-ID (`2,0`, `0,4`; `<0,1` above 0 that rounds to 0; `0`). `Hari persediaan` reuses slice 1's `daysOfInventoryLabel`. Stok rendah summary: `42 varian · 23 outlet · saran 312 unit`. | Labels. |
| R9 | CSV `stok-rendah.csv`: `outlet,produk,ukuran,sku,barcode,stok,min,sumber_min,dalam_perjalanan,diminta,jual_per_hari,hari_persediaan,saran` (`sumber_min` `PAR`/`hitung`). CSV `stok-berlebih.csv`: `outlet,produk,ukuran,sku,barcode,stok,maks,lebih,jual_per_hari,hari_persediaan`. `jual_per_hari` is `%.2f` with a dot. | Headers. |
| R10 | A row click opens Kartu Stok for that outlet and SKU over the 30-day sales window (outlet-zone today−29 to today). | Range default. |
| R11 | `PUT /inventory/outlet-par` (`handlers/inventory.go:71`) gets the same `canEditOutletID` coverage check as Maks (Task 3 Step 3c). It applies the owner's multi-outlet coverage rule (a Manajer acts only on covered outlets) to a pre-existing gap the PAR save had, in code this task already changes. Reported to the owner at release. | A restricted Manajer who relied on setting PAR for an uncovered outlet via the API loses that (the UI never offered it). |
| R12 | Inactive products stay listed, as in slice 1's Stok mati (`StockHealth` doesn't filter `products.is_active`). | A discontinued product can show as low; same as Stok mati today. |
| R13 | The spec §6 mock rows were corrected to the §5 formula (31 and `3 (hitung)`); tests pin the §5 worked example (Saran 26). | — |

---

### Task 1: Migration 0113 + company settings (backend, Pengaturan card)

**Files:**
- Create: `backend/internal/db/migrations/0113_inventory_min_max.sql`
- Modify: `backend/api/openapi.yaml` (`AppSettings`, after `deadStockDays` ~2555); regenerate `backend/internal/api/api.gen.go`, `packages/api/src/schema.d.ts`
- Modify: `backend/internal/write/settings.go` (struct ~89, bounds ~112, writes ~201), `backend/internal/read/settings.go` (JSON keys)
- Create: `backend/internal/write/settings_reorder_test.go`
- Create: `backend/internal/handlers/inventory_reports_minmax_test.go` (`irMinMaxSubtests`); Modify: `inventory_reports_integration_test.go` (call it; subtest `setting_reorder_days` next to `setting_dead_stock_days`)
- Modify: `apps/backoffice/src/lib/inputRules.ts` (+ test), `apps/backoffice/src/screens/settings/settingsDiff.ts` (+ test), `settings/useSettingsDraft.ts` (~79), `apps/backoffice/src/screens/SettingsScreen.tsx` (after the `Stok mati` card, ~179)

**Interfaces:**
- Produces (SQL):
  ```sql
  SET LOCAL lock_timeout = '5s';
  ALTER TABLE app_settings
    ADD COLUMN lead_time_days integer NOT NULL DEFAULT 3  CHECK (lead_time_days BETWEEN 1 AND 60),
    ADD COLUMN cover_days     integer NOT NULL DEFAULT 14 CHECK (cover_days BETWEEN 1 AND 90),
    ADD COLUMN safety_days    integer NOT NULL DEFAULT 3  CHECK (safety_days BETWEEN 0 AND 30);
  ALTER TABLE outlets ADD COLUMN lead_time_days integer CHECK (lead_time_days BETWEEN 1 AND 60);
  ALTER TABLE outlet_variant_stock ADD COLUMN max_level integer CHECK (max_level >= 0);
  ```
- Produces (API): `AppSettings.leadTimeDays` (int 1–60), `coverDays` (1–90), `safetyDays` (0–30), all optional, each described "Absent on update = untouched."
- Produces (Go): in the `UpdateAppSettingsBy(ctx, actor string, isAdmin bool, raw json.RawMessage)` input struct, `LeadTimeDays, CoverDays, SafetyDays *int` (json `leadTimeDays`, `coverDays`, `safetyDays`); bounds checked before `r.tx` with the R6 messages; each written only when non-nil.
- Produces (TS): `MIN_LEAD_TIME_DAYS=1`, `MAX_LEAD_TIME_DAYS=60`, `MIN_COVER_DAYS=1`, `MAX_COVER_DAYS=90`, `MIN_SAFETY_DAYS=0`, `MAX_SAFETY_DAYS=30`; `leadTimeDaysError(v: number): string | null`, `coverDaysError`, `safetyDaysError`; `CardId` gains `'saranstok'` (tab `operasional`, title `Saran stok`); `PRESENT_ONLY_KEYS` gains `'leadTimeDays','coverDays','safetyDays'`; `DEFAULT_SETTINGS` 3/14/3; field rows `{ path:'leadTimeDays', card:'saranstok', label:'Lead time', kind:'num', unit:' hari', fallback:3 }`, same for `coverDays` (`Hari cakupan`, 14) and `safetyDays` (`Stok pengaman`, 3); `buildSaveBody` sends each only when touched.

- [ ] **Step 1: Failing tests.**
  - `TestUpdateAppSettingsReorderBounds` (nil repo, like `settings_dead_stock_test.go`): `leadTimeDays` 0, 61; `coverDays` 0, 91; `safetyDays` −1, 31 → the R6 messages.
  - IR `setting_reorder_days` (restore the row as `setting_dead_stock_days` does): a fresh row reads 3/14/3; `{leadTimeDays:5,coverDays:21,safetyDays:0}` stores 5/21/0; an update without the keys keeps 5/21/0; `leadTimeDays:61` refused and values stay; direct `UPDATE app_settings SET cover_days=0`, `UPDATE outlets SET lead_time_days=0`, `UPDATE outlet_variant_stock SET max_level=-1` each fail with SQLSTATE 23514.
  - Vitest: each error function (in-range → null; out of range, `NaN`, `2.5` → the message); `settingsDiff` reports a `leadTimeDays` change; `buildSaveBody` omits untouched keys and sends touched ones (mirror the `deadStockDays` case).
- [ ] **Step 2: Run, expect FAIL.** `cd backend && go test ./internal/write/ -run ReorderBounds`; the IR gate; `corepack pnpm --filter @mandalika/backoffice test -- inputRules settingsDiff`.
- [ ] **Step 3: Implement.** Migration and OpenAPI, then both codegens; read the JSON keys; present-only writes (code comment: present-only keeps the values when the OLD Backoffice saves during the backend-first window). Backoffice: a `SettingsCard` `Saran stok` with three `<Input type="number" step={1}>`, `min`/`max` per range, the error from each function, a "Sebelumnya" line copied from `deadStockDays`; `useSettingsDraft` blocks the save on any error. Hints (Claude copy): `Hari dari permintaan sampai barang tiba di outlet. Bisa diganti per outlet di Lokasi.`, `Stok disiapkan untuk sekian hari setiap kali meminta barang.`, `Cadangan, dalam hari penjualan.`
- [ ] **Step 4: Run, expect PASS.** Same commands, plus `cd backend && go test ./... && go vet ./... && gofmt -l .`, `go run ./cmd/codegen -check`, `corepack pnpm gen:check`, `corepack pnpm typecheck:ci`.
- [ ] **Step 5: Stage** the files above (both regenerated files included).
- [ ] **Step 6: Commit.** `git commit -m "feat(inventory): min/max columns and Saran stok settings (migration 0113)"`

### Task 2: Per-outlet lead time (present-only)

**Files:**
- Modify: `backend/internal/write/outlet.go:9-52`, `backend/internal/handlers/outlets.go` (create and update), `backend/internal/read/outlets.go` (`'leadTimeDays',lead_time_days`)
- Modify: `backend/api/openapi.yaml` (`Outlet` ~336, `OutletInput` ~3772); regenerate both
- Create: `backend/internal/handlers/outlets_lead_time_test.go` (no DB, like `outlets_scope_test.go`)
- Modify: `apps/backoffice/src/screens/inventory/outletBody.ts` (+ `outletBody.test.ts`), `apps/backoffice/src/screens/inventory/OutletFormModal.tsx`
- Test (PG): `inventory_reports_minmax_test.go` subtest `outlet_lead_time_present_only`

**Interfaces:**
- Produces (API): `Outlet.leadTimeDays` integer 1–60, optional (absent = company default); `OutletInput.leadTimeDays` `{ type: integer, minimum: 1, maximum: 60, nullable: true }` (inline, so `nullable` survives), described "Absent keeps the stored value; null clears it (company default)."
- Produces (Go): `write.Outlet.LeadTimeDays nullable.Nullable[int] \`json:"leadTimeDays"\``; `func validOutletLeadTime(w http.ResponseWriter, v nullable.Nullable[int]) bool` (specified non-null outside 1–60 → 400 `Lead time harus 1–60 hari.`); `UpdateOutlet` adds `lead_time_days = CASE WHEN $9::bool THEN $10::int ELSE lead_time_days END` ($9 = `IsSpecified()`, $10 = value or NULL); `CreateOutlet` inserts the value or NULL.
- Produces (TS): `OutletFormValues.leadTimeDays: string` ('' = company default); `outletLeadTimeError(raw: string): string | null`; `outletFormBody` sends `leadTimeDays: null` for '' else the number; `outletToggleBody` stays without the key.

- [ ] **Step 1: Failing tests.**
  - `TestUpdateOutletLeadTimeBounds`: admin, `leadTimeDays` 0, 61, 2.5 → 400 (message for 0 and 61); `null` and absent pass validation.
  - IR `outlet_lead_time_present_only`: update with 7 → `Outlets()` shows 7; a raw JSON update without the key (old Backoffice) → still 7; the `outletToggleBody` shape → still 7; explicit `null` → NULL and the key absent from `Outlets()`.
  - Vitest: `outletFormBody` '' → `leadTimeDays: null`, '5' → 5; `outletToggleBody(o)` has no `leadTimeDays` key; `outletLeadTimeError('0')` → message, `('')` → null.
- [ ] **Step 2: Run, expect FAIL.** `cd backend && go test ./internal/handlers/ -run LeadTimeBounds`, the IR gate, `corepack pnpm --filter @mandalika/backoffice test -- outletBody`.
- [ ] **Step 3: Implement.** Backend as above, OpenAPI and codegen first. Form field `Lead time (hari)` (`type="number" min={1} max={60} step={1}`) under Zona Waktu; placeholder `Default perusahaan: ${n}`, n from `api.getAppSettings()` (GET `/settings/app`, any signed-in user) `.leadTimeDays ?? 3`; save blocked on the error.
- [ ] **Step 4: Run, expect PASS**, plus the full backend set, codegen checks, `corepack pnpm gen:check`, `corepack pnpm typecheck:ci`.
- [ ] **Step 5: Stage** the files above (both regenerated files included).
- [ ] **Step 6: Commit.** `git commit -m "feat(outlets): optional per-outlet lead time, present-only"`

### Task 3: Maks write path (backend)

**Files:**
- Modify: `backend/internal/write/warehouse.go` (`OutletMax`, `ErrMaxBelowPar`, `SetOutletMax` next to `SetOutletPar` :498; PAR guard)
- Modify: `backend/internal/write/stockseq_guard_test.go` (`stockSQLPins["internal/write/warehouse.go"]` `{3,1}` → `{4,1}`, comment "…, par, max (no stock change, no bump)")
- Modify: `backend/internal/handlers/inventory.go` (`SetOutletMax`; R11 coverage check on `SetOutletPar`), `backend/internal/server/server.go` (after `/inventory/outlet-par`, :378)
- Modify: `backend/internal/read/inventory.go:16-31` (`LocationStock` adds `'maxLevel'`); **not** `read/catalog.go` (the POS feed)
- Modify: `backend/api/openapi.yaml` (path `/api/v1/inventory/outlet-max` PUT `setOutletMax`, query `id`; schema `OutletMaxInput`; `WarehouseStockRow.maxLevel { type: integer, nullable: true }`); regenerate; `packages/api/src/client.ts` (`setOutletMax`)
- Create: `backend/internal/handlers/outlet_max_test.go`; IR subtests in `inventory_reports_minmax_test.go`

**Interfaces:**
- Produces (Go):
  - `type OutletMax struct { ProductID string \`json:"productId"\`; VariantSize string \`json:"variantSize"\`; MaxLevel *int \`json:"maxLevel"\` }` (nil clears);
  - `var ErrMaxBelowPar = errors.New("Maks harus sama atau lebih dari PAR.")`;
  - `func (r *Repo) SetOutletMax(ctx context.Context, outletID, productID, variantSize string, max *int) error` on `noBumpTx`; 0 rows affected → `ErrMaxBelowPar` (a plain error so `mutated` answers 400 with its text; not QueryRow, since `pgx.ErrNoRows` would become 404):
    ```sql
    INSERT INTO outlet_variant_stock AS ovs (outlet_id, product_id, variant_size, max_level) VALUES ($1,$2,$3,$4)
    ON CONFLICT (outlet_id, product_id, variant_size) DO UPDATE SET max_level = EXCLUDED.max_level
    WHERE EXCLUDED.max_level IS NULL OR ovs.par_level IS NULL OR EXCLUDED.max_level >= ovs.par_level
    ```
    A first insert creates a stock-0, available row, like the lazy zero row (`service/lockorder.go:125`, no bump).
  - `SetOutletPar` gets the mirror `WHERE EXCLUDED.par_level IS NULL OR ovs.max_level IS NULL OR EXCLUDED.par_level <= ovs.max_level`; 0 rows → `ErrMaxBelowPar`; the error rolls back `bumpOutletTx` before its bump.
  - `func (h *Handlers) SetOutletMax(w, r)`: `id` missing → 400 `id outlet wajib`; `!canEditOutletID(r, id)` → 403 `outlet not permitted`; `MaxLevel < 0` → 400 `Maks harus 0 atau lebih.`; then `h.mutated`.
- Produces (TS): `setOutletMax: (outletId: string, input: OutletMaxInput) => Promise<void>`; `WarehouseStockRow.maxLevel?: number | null`.

- [ ] **Step 1: Failing tests.**
  - `TestSetOutletMaxScope` (no DB): a restricted Manajer covering A, `id=B` → 403; `maxLevel:-1` → 400 message; no `id` → 400. PAR twin `TestSetOutletParScope`: restricted Manajer covering A, `id=B` → 403 (R11).
  - IR `max_par_never_clear_each_other`: PAR 10 then Maks 50 → 10/50; PAR 12 → Maks still 50; Maks `null` → PAR still 12; PAR `null` → Maks NULL kept. Maks 7 on a key with no row → a row with stock 0, `available` true, PAR NULL.
  - IR `max_par_refusals`: PAR 10 and Maks 50; Maks 5 → `ErrMaxBelowPar`; PAR 60 → `ErrMaxBelowPar`; both still 10/50; Maks 10 (= PAR) accepted; over HTTP the refusal is 400 with the exact text.
  - IR `max_write_no_version_bump`: read the outlet's `content_versions` row as text and its stock seq (as `TestStockSeqPostgres` reads it); after `SetOutletMax` both unchanged; after `SetOutletPar` the content version changed and the stock seq did not.
  - IR `location_stock_carries_max`: `LocationStock("outlet", A)` returns `maxLevel` 50 for the key.
- [ ] **Step 2: Run, expect FAIL.** `cd backend && go test ./internal/handlers/ -run 'SetOutlet(Max|Par)Scope'`, the IR gate.
- [ ] **Step 3: Implement.** a. OpenAPI and codegen. b. Write, guard pin, handler, route, read, client. c. R11: `canEditOutletID` on `SetOutletPar` (403 `outlet not permitted`).
- [ ] **Step 4: Run, expect PASS.** `cd backend && go test ./... && go vet ./... && gofmt -l .` (guard tests must pass), the IR gate, codegen checks, `corepack pnpm gen:check`.
- [ ] **Step 5: Stage** the files above.
- [ ] **Step 6: Commit.** `git commit -m "feat(inventory): Maks level per outlet variant (no tablet re-pull)"`

### Task 4: Maks column on the outlet stock table (Backoffice)

**Files:**
- Modify: `apps/backoffice/src/screens/inventory/parLevel.ts` (+ `parLevel.test.ts`), `LocationStockView.tsx`, `LocationStockView.test.tsx`

**Interfaces:**
- Consumes: `api.setOutletMax`, `WarehouseStockRow.maxLevel` (Task 3).
- Produces (TS): `export const MAX_BELOW_PAR = 'Maks harus sama atau lebih dari PAR.'`; `levelsConflict(par: number | null, max: number | null): boolean` (true only when both set and max < par); `parseParInput` and `parChanged` reused for Maks.
- Copy (exact): outlet headers `['Produk','Ukuran','SKU','Stok','Dalam perjalanan','Hari persediaan','Terakhir dihitung','PAR','Maks','Aksi']`; input `aria-label="Maks stok"`; bad input `Maks harus berupa bilangan bulat 0 atau lebih, atau dikosongkan.`; toasts `Maks <produk> <ukuran> disimpan: <n>` and `Maks <produk> <ukuran> dikosongkan`.

- [ ] **Step 1: Failing tests.** `levelsConflict(10,5)` true; `(10,10)`, `(null,5)`, `(10,null)` false. Render: blurring Maks `50` calls `setOutletMax(outletId,{productId,variantSize,maxLevel:50})` and never `setOutletPar`; Maks `5` with PAR 10 shows `MAX_BELOW_PAR` and sends nothing; PAR `60` with Maks 50 same; a PAR save body has no `maxLevel`; the badge stays `danger` only for stock ≤ PAR.
- [ ] **Step 2: Run, expect FAIL.** `corepack pnpm --filter @mandalika/backoffice test -- parLevel LocationStockView`
- [ ] **Step 3: Implement.** One `saveLevel(kind: 'par' | 'max', row, input)` replaces `savePar` (same parse, restore and toast pattern); the client checks `levelsConflict` first; the server's message is shown on a refusal. Measure at 1366 px on the local stack: if the table scrolls sideways, **stop and report BLOCKED with the measurement** — the owner decides which column gives way (spec §6). Nothing is dropped silently.
- [ ] **Step 4: Run, expect PASS**, plus `corepack pnpm typecheck:ci`.
- [ ] **Step 5: Stage** the four files.
- [ ] **Step 6: Commit.** `git commit -m "feat(backoffice): Maks column beside PAR on the outlet stock table"`

### Task 5: Level formulas, outstanding read, list read + speed checkpoint

**Files:**
- Create: `backend/internal/read/stock_levels_calc.go` + `stock_levels_calc_test.go` (pure), `backend/internal/read/stock_levels.go`
- Modify: `backend/internal/write/stockseq_guard_test.go` (`"internal/read/stock_levels.go": false, // read-only: PAR/Maks of the stock row`)
- Test (PG): `inventory_reports_minmax_test.go`
- Create: `loadtest/sql/03_min_max.sql`

**Interfaces:**
- Produces (Go, calc):
  ```go
  type LevelInput struct { Stock, InTransit, Outstanding, SoldLast30, SellingDays int; Par, Max *int; LeadDays, CoverDays, SafetyDays int }
  type Levels struct { Min *int; MinFromPar bool; Target, Saran int; Low bool; Over int /* stock-Max when over, else 0 */ }
  func ComputeLevels(in LevelInput) Levels
  ```
  Algorithm (order is binding):
  ```go
  need := func(d int) int { return (in.SoldLast30*d + in.SellingDays - 1) / in.SellingDays } // SellingDays >= 1, SoldLast30 >= 0
  switch { case in.Par != nil: min, fromPar = *in.Par, true
           case in.SoldLast30 > 0: min = need(in.LeadDays+in.SafetyDays); if in.Max != nil && min > *in.Max { min = *in.Max } } // R3
  target := need(in.LeadDays + in.CoverDays + in.SafetyDays)
  if hasMin && target < min { target = min }; if in.Max != nil && target > *in.Max { target = *in.Max }
  saran := max(0, target - max(in.Stock, 0) - in.InTransit - in.Outstanding)
  low := hasMin && in.Stock <= min;  over := in.Max != nil && in.Stock > *in.Max → in.Stock - *in.Max
  ```
- Produces (Go, read):
  ```go
  type LevelsKind string // "low" | "over"
  type LevelsQuery struct { OutletID string; AllOutlets bool; Kind LevelsKind; Now time.Time; Search string; Offset int; Limit *int }
  type LevelRow struct { HealthRow; ParLevel, MaxLevel *int; Outstanding, LeadTimeDays int; Levels Levels; DaysOfInventory *int }
  type LevelsSummary struct { Variants, Outlets, SaranUnits int }
  func (r *Repo) StockLevels(ctx context.Context, q LevelsQuery) (rows []LevelRow, total int, sum LevelsSummary, err error)
  ```
  Steps: 1. `StockHealth(HealthQuery{OutletID, AllOutlets, DeadDays: 90 /* dead flag unused */, Now, Search, Limit: nil})`; 2. one read of the inputs (below, or a pgx batch); 3. `ComputeLevels` per row; 4. keep `Low` (low) or `Over > 0` (over); 5. sort per R4, sum, page. `DaysOfInventory` = `read.DaysOfInventory(stock, sold30, sellingDays)`. The inputs share slice 1's outlet predicate `CASE WHEN $1::bool THEN ou.is_active ELSE ou.id = $2::uuid END`: per outlet `COALESCE(ou.lead_time_days, s.lead_time_days)`, `s.cover_days`, `s.safety_days` from `outlets ou CROSS JOIN app_settings s WHERE s.id = 1`; per key `par_level, max_level` of `outlet_variant_stock` where either is set; per key outstanding:
  ```sql
  SELECT x.outlet_id::text, x.product_id::text, x.variant_size, sum(x.qty)::int FROM (
    -- 1. submitted/approved requests: approved_qty once approval set it (possibly 0), else requested_qty
    SELECT q.outlet_id, i.product_id, i.variant_size, COALESCE(i.approved_qty, i.requested_qty) AS qty
    FROM stock_requisitions q JOIN stock_requisition_items i ON i.requisition_id = q.id
    WHERE q.status IN ('submitted','approved') AND q.outlet_id IN (SELECT id FROM o)
    UNION ALL
    -- 2. draft transfers into the outlet (from a request or by hand): the draft's current lines (sent_qty holds the planned qty)
    SELECT t.dest_outlet_id, ti.product_id, ti.variant_size, ti.sent_qty
    FROM transfers t JOIN transfer_items ti ON ti.transfer_id = t.id
    WHERE t.status = 'draft' AND t.dest_outlet_id IN (SELECT id FROM o)
    UNION ALL
    -- 3. fulfilled requests whose linked transfer was cancelled: waiting to be fulfilled again
    SELECT q.outlet_id, i.product_id, i.variant_size, COALESCE(i.approved_qty, 0)
    FROM stock_requisitions q
    JOIN transfers t ON t.id = q.transfer_id AND t.status = 'cancelled'
    JOIN stock_requisition_items i ON i.requisition_id = q.id
    WHERE q.status = 'fulfilled' AND q.outlet_id IN (SELECT id FROM o)
  ) x GROUP BY 1, 2, 3
  ```
  Not counted: draft, rejected, cancelled PBs; a fulfilled PB whose transfer is draft (branch 2), in transit (slice 1) or completed (on hand). Verify the column names (`dest_outlet_id`, `sent_qty` on drafts, `transfer_id` on PBs) against migrations 0016/0074 before writing.

- [ ] **Step 1: Failing tests.**
  - `TestComputeLevels` (L3 C14 S3 unless noted; sold/days → avg):

    | case | inputs | want |
    |---|---|---|
    | spec worked example | 60/30, PAR 10, Max 50, stock 8, transit 6 | Min 10 (PAR), Target 40, Saran 26, Low, Over 0 |
    | outlet live 10 days | 20/10, no PAR/Max, stock 0 | Min 12 (hitung), Target 40, Saran 40, Low |
    | avg 0 with PAR | 0/30, PAR 5, stock 2 | Min 5, Target 5, Saran 3, Low |
    | avg 0 without PAR | 0/30, stock 0 | Min nil, Target 0, Saran 0, not Low |
    | negative on hand | 60/30, PAR 10, stock −3 | Target 40, Saran 40, Low |
    | Saran ≤ Maks − stock | 60/30, PAR 10, Max 20, stock 8 | Target 20, Saran 12 |
    | never below 0 | 60/30, Max 20, stock 8, transit 6, outstanding 10 | Saran 0 |
    | calculated Min above Maks (R3) | 60/30, no PAR, Max 10, stock 11 / stock 9 | Min 10; 11 → not Low, Over 1; 9 → Low, Over 0, Saran 1 |
    | outlet override L7 | worked example with L 7 | Target 48, Saran 34 |
    | safety 0 | 60/30, no PAR, S 0 | Min 6, Target 34 |
    | rounding up | 1/30, no PAR | Min 1, Target 1 |
    | over | Max 50, stock 62 / 50 | Over 12 / 0 |
  - IR subtests (real write functions, actor `""`; warehouse and stock setup copied from `TestRequisitionPostgres` in `handlers/requisition_integration_test.go`; at every step assert `(stock, inTransit, outstanding)` **and** their sum):
    - `outstanding_walk_counted_once`: draft PB of 5 → (0,0,0); submit → (0,0,5); approve 4 → (0,0,4); fulfil → (0,0,4); `UpdateTransferDraft` to 3 → (0,0,3); send → (0,3,0); receive 3 → (3,0,0).
    - `outstanding_cancelled_then_refulfilled`: approve 4, fulfil, `CancelTransfer` → (0,0,4); fulfil again → (0,0,4) (one draft, the PB not counted).
    - `outstanding_handmade_draft_and_excluded`: a hand-made draft of 7 into A → 7; a rejected, a cancelled and a draft PB → 0 added; a draft into B never shows at A.
    - `levels_new_outlet_and_override`: X override 7, Y blank; each with a go-live opening at today−9 and 20 sold → `SellingDays` 10; Y Target 40, X Target 48; settings restored by the `setting_reorder_days` cleanup.
    - `levels_low_sort_summary_paging`: four low rows chosen so R4 order is checkable (one with no sales and PAR); with `limit=1`, pages 1–4 give R4 order and `sum` = {4, outlets, Σ Saran} on every page.
    - `levels_over_rows`: Maks 5 with stock 12 and Maks 5 with stock 7 → Lebih 7, 2 in that order; Maks blank with stock 99 never listed.
    - `levels_match_stock_health`: `Stock`, `InTransit`, `SoldLast30`, `SellingDays` equal `StockHealth` for the same key.
- [ ] **Step 2: Run, expect FAIL.** `cd backend && go test ./internal/read/ -run ComputeLevels`, the IR gate.
- [ ] **Step 3: Implement** calc, read and the guard entry.
- [ ] **Step 4: Speed checkpoint (load DB, before any UI).** `03_min_max.sql` runs after `02_stock_ledger.sql` on `mandalika_load` only (see `loadtest/README.md`; guard it like `02_stock_ledger.sql` with `\set ON_ERROR_STOP on` and a DO-block requiring `current_database() = 'mandalika_load'`): PAR on 30% of `outlet_variant_stock` rows, Maks = PAR × 4 on 20%; 1,000 PBs of 5 lines across all statuses; 150 draft transfers of 5 lines; 60 fulfilled PBs whose transfer is cancelled; then `ANALYZE`. `node loadtest/explain.mjs` (JIT off and on, `max_parallel_workers_per_gather=0`): `StockLevels` low and over, all outlets, page 1 at 50; with a search; the busiest outlet. Target ≤ 1,000 ms each. Over target: add `SkipProbes bool` to `HealthQuery`, guarding the per-key LATERAL probes (dead / last-sold / last-counted) with `NOT $n::bool`; re-measure; if still over, stop and report.
- [ ] **Step 5: Run, expect PASS.** `cd backend && go test ./... && go vet ./... && gofmt -l .`, the IR gate (all slice 1 subtests still green).
- [ ] **Step 6: Stage** `backend/internal/read/stock_levels_calc.go backend/internal/read/stock_levels_calc_test.go backend/internal/read/stock_levels.go backend/internal/write/stockseq_guard_test.go backend/internal/handlers/inventory_reports_minmax_test.go loadtest/sql/03_min_max.sql` (and `backend/internal/read/stock_health.go` if `SkipProbes` was needed).
- [ ] **Step 7: Commit.** `git commit -m "feat(inventory): Saran formulas and low/over stock read (outstanding counted once)"`

### Task 6: Stock-levels list + CSV endpoints (backend)

**Files:**
- Create: `backend/internal/handlers/stock_levels.go`
- Modify: `backend/internal/handlers/stock_health.go` (extract scope lines 114-135 of `deadStockQuery` into `listOutletScope`; `deadStockQuery` calls it)
- Modify: `backend/internal/server/server.go` (after `/inventory/dead-stock/export`, :377), `backend/api/openapi.yaml`, regenerate, `packages/api/src/client.ts`
- Test: IR subtests

**Interfaces:**
- Produces (Go): `func (h *Handlers) listOutletScope(w http.ResponseWriter, r *http.Request) (outletID string, all bool, ok bool)` (exact slice 1 behaviour, incl. 403 for no active outlet); `func (h *Handlers) ListStockLevels(w, r)`, `func (h *Handlers) ExportStockLevels(w, r)`; `func parseLevelsKind(w, r) (read.LevelsKind, bool)` (anything but `low`/`over` → 400 `kind harus low atau over`).
- Produces (HTTP), both in the `manage_inventory` group: `GET /api/v1/inventory/stock-levels?kind=low|over&outletId=<uuid|all>&q=&page=&limit=` (operationId `listStockLevels`, paging `pageLimit`); `GET /api/v1/inventory/stock-levels/export` (same filters, no page; operationId `exportStockLevels`; `text/csv`; file `stok-rendah.csv` / `stok-berlebih.csv`; headers per R9; cells through `csvimport.GuardCell`; cap `movementExportMaxRows` → 413 `ekspor melebihi 100000 baris; persempit filter`).
- Produces (API schemas): `StockLevelRow` (required `outletId`, `outletName`, `productId`, `productName`, `variantSize`, `sku`, `stock`, `inTransit`, `outstanding`, `soldLast30`, `sellingDays`, `leadTimeDays`; optional `barcode`, `parLevel`, `maxLevel`, `min`, `minSource` (enum `par`, `computed`), `target`, `saran`, `over`, `daysOfInventory`; low rows carry `min`, `minSource`, `target`, `saran`; over rows carry `maxLevel`, `over`); `StockLevelsSummary { variants, outlets, saranUnits }` all required; `StockLevelsResponse { data, meta, summary, kind }` all required.
- Produces (TS): `StockLevelsParams = Query<'listStockLevels'>`, `StockLevelsExportParams = Query<'exportStockLevels'>`; `listStockLevels(params, opts?: RequestOptions): Promise<StockLevelsResponse>`, `exportStockLevels(params): Promise<string>`.

- [ ] **Step 1: Failing IR subtests.**
  - `levels_http_scope`: admin `?kind=low&outletId=all` → X and Y; restricted Manajer covering X: `all` → X only, `outletId=<Y>` → 403, `outletId=junk` → 400 `outletId tidak valid`; all-outlets Manajer `outletId=<Y>` → only Y; `kind=foo` → 400; a token without `manage_inventory` → 403; slice 1 `list_scope` still passes unchanged.
  - `levels_http_fields`: a low row carries `min` 10, `minSource` `par`, `saran` 26 (worked example) and no `over`; an over row carries `maxLevel` and `over`; no JSON key contains `cost`, `value`, `price` or `margin`.
  - `levels_export_equals_list`: for both kinds, the CSV header line equals R9 and the data rows equal the JSON rows in order.
- [ ] **Step 2: Run** the IR gate → FAIL.
- [ ] **Step 3: Implement.** OpenAPI and codegen first, then the extraction, handlers, routes and client. The export reads all rows before the first byte, as `ExportDeadStock` does.
- [ ] **Step 4: Run, expect PASS.** Full backend set, IR gate, codegen checks, `corepack pnpm gen:check`, `corepack pnpm typecheck:ci`.
- [ ] **Step 5: Stage** the files above.
- [ ] **Step 6: Commit.** `git commit -m "feat(inventory): low and overstock list and CSV endpoints"`

### Task 7: Daftar Stok — Stok rendah and Stok berlebih (Backoffice)

**Files:**
- Modify: `apps/backoffice/src/screens/inventory/daftarStok.ts` (+ `daftarStok.test.ts`), `DaftarStokList.tsx`
- Create: `apps/backoffice/src/screens/inventory/StockLevelsList.tsx` (own FilterBar, table and export; keeps `DaftarStokList.tsx` small)

**Interfaces:**
- Consumes: `api.listStockLevels`, `api.exportStockLevels` (Task 6); `useOutlet`, `scopeOutletId`, `outletSelectValue`, `kartuStokHash`, `dayInZone`, `daysOfInventoryLabel`, `inTransitLabel`.
- Produces (TS): `DaftarState.daftar: string` (schema `daftar: { key: 'daftar', default: 'mati' }`); `LIST_KINDS = [{id:'mati',label:'Stok mati'},{id:'rendah',label:'Stok rendah'},{id:'berlebih',label:'Stok berlebih'}] as const`; `listKind(state): 'mati' | 'rendah' | 'berlebih'` (unknown → `'mati'`); `outletParam(state, allowCombined, activeOutletId): string` (extracted, used by `deadStockQuery` too); `stockLevelsQuery(state, kind: 'low' | 'over', allowCombined, activeOutletId): StockLevelsParams`; `minLabel(row: StockLevelRow): string` → `'10 (PAR)'`, `'3 (hitung)'`, `'-'`; `avgPerDayLabel(sold: number, days: number): string` → `(60,30)` `'2,0'`, `(12,30)` `'0,4'`, `(1,30)` `'<0,1'`, `(0,30)` `'0'`; `levelsSummaryLine(s: StockLevelsSummary, kind)` → `'42 varian · 23 outlet · saran 312 unit'` (low), `'42 varian · 23 outlet'` (over), id-ID grouping; `levelsCardLinkFor(row, zone, nowIso): string` (R10).
- Copy (exact): Stok rendah columns `Outlet | Produk | Ukuran | SKU | Stok | Min | Dalam perjalanan | Diminta | Jual/hari | Hari persediaan | Saran`; Stok berlebih columns `Outlet | Produk | Ukuran | SKU | Stok | Maks | Lebih | Jual/hari | Hari persediaan`; empty states `Tidak ada stok rendah untuk filter ini.` and `Tidak ada stok berlebih untuk filter ini.`; button `Ekspor CSV`. The `Batas` select shows on Stok mati only.

- [ ] **Step 1: Failing tests:** every function above with the listed values; `stockLevelsQuery` for admin (`all`), a restricted Manajer (own outlet, never `all`) and a single-outlet user (no `outletId`); `listKind({daftar:'x'})` → `'mati'`; `levelsCardLinkFor` carries `lokasi=outlet%3A<id>` and `dari` = outlet-zone today−29.
- [ ] **Step 2: Run** `corepack pnpm --filter @mandalika/backoffice test -- daftarStok` → FAIL.
- [ ] **Step 3: Implement.** The chip `onChange` sets `{ daftar, hal: 1 }`; `DaftarStokList` renders `<StockLevelsList kind=…>` for rendah and berlebih. Polling, Pagination, outlet select, search, `ExportButton` and row click to `navigate(levelsCardLinkFor(…))` modelled on Stok mati. `Stok` cell uses the Stok mati style; no red badge on a calculated Min.
- [ ] **Step 4: Run, expect PASS**, plus `corepack pnpm typecheck:ci`.
- [ ] **Step 5: Stage** the four files.
- [ ] **Step 6: Commit.** `git commit -m "feat(backoffice): Stok rendah and Stok berlebih lists in Daftar Stok"`

### Task 8: Chromium + final EXPLAIN

**Files:**
- Modify: `tests/browser/backoffice-stockcard-scenarios.ts` (after the Daftar Stok step, ~209-220), `tests/browser/required-scenarios.json` (BO-STOCK-CARD description, ~241)
- Create: `docs/qa/2026-12-03-inventory-minmax-explain.md`

- [ ] **Step 1: Chromium.** In BO-STOCK-CARD: mock `/inventory/stock-levels` with the worked-example row; click `Stok rendah`; assert the request has `kind=low&outletId=all`, the summary line, `10 (PAR)` and `26`; click the row → the Kartu Stok hash with `lokasi=outlet%3A<OUTLET>`; click `Stok berlebih` → `kind=over`. Append ", Stok rendah and Stok berlebih lists with the Saran column" to the description. `corepack pnpm browser:ci` → green.
- [ ] **Step 2: EXPLAIN** the endpoints' SQL on the load DB with Task 5's seed: low and over, all outlets, page 1 at 50; with search; the export; the busiest outlet. Targets ≤ 1,000 ms (export none). Record plans and timings in the QA doc, slice 1's format.
- [ ] **Step 3: Stage** the three files.
- [ ] **Step 4: Commit.** `git commit -m "test(inventory): Chromium Stok rendah/berlebih, load-test EXPLAIN"`

### Task 9: Local walkthrough, side-by-side screenshots, HANDOFF

**Files:**
- Create: `docs/qa/2026-12-03-inventory-minmax-local.md` + `docs/qa/2026-12-03-inventory-minmax-shots/` (JPEG, ≤ 12 files)
- Modify: `HANDOFF.md` (Progress board entry), the spec (§8 → "What was chosen": endpoint names, R1–R13, SkipProbes yes/no)

- [ ] **Step 1: Walkthrough** on the local stack (`.claude/launch.json`, compose `roletest`, localhost-only test accounts with generated passwords kept in the scratchpad; never read secrets from `backend/.env`). Set PAR/Maks, settings and one outlet override; walk one PB submit → approve → fulfil → send → receive and read Diminta / Dalam perjalanan at each step.
- [ ] **Step 2: Screenshots at 1366 and 1440**, each beside its reference: Stok rendah and Stok berlebih vs Stok mati; the `Saran stok` card vs the `Stok mati` and `Persetujuan stok` cards; the outlet form field vs Zona Waktu; the Maks column vs PAR. Compare fonts, header style, badge tones, spacing. Fix drift before review. Note any 1366 overflow for the owner.
- [ ] **Step 3: Docs.** HANDOFF entry: built, gates, migration 0113 (re-check before merge), release order, R11 (PAR coverage check), and that the live test DB started 2026-11-20, so averages cover only that history.
- [ ] **Step 4: Stage** `HANDOFF.md docs/plans/2026-12-03-inventory-minmax-spec.md docs/qa/2026-12-03-inventory-minmax-local.md docs/qa/2026-12-03-inventory-minmax-shots`
- [ ] **Step 5: Commit.** `git commit -m "[CF-Pages-Skip] [skip ci] docs: inventory min/max slice 2 built"`

## Review routing

- Tasks 1, 2, 3, 5, 6: Sonnet 5.5 (medium) implements, Opus 5.5 (high) reviews (generated types, `outlet_variant_stock` writes and the content version, stock reads, outlet scope).
- Tasks 4, 7: Sonnet implements, Opus reviews (visual drift caught in slice 1 only by viewing screenshots: the reviewer looks at them).
- Task 8: Sonnet; Opus reads the EXPLAIN. Task 9: Sonnet, the controller views every screenshot.
- Then a whole-branch Opus review and one fix wave.

## Release

- **Gates:** gate a `--no-ff` merge commit of the branch onto `prod-hardening` (a `[skip ci]` tip creates no runs) on `gate/inventory-minmax`; dependency-security, JS/TS, backend, PostgreSQL (IR) and Chromium all green; then the PR into `prod-hardening`. Pushes, deploys and the merge need the owner's go-ahead.
- **Backend first:** migration 0113 (renumbered if origin moved), then the new revision. The old Backoffice ignores the new fields and endpoints; its Pengaturan save, outlet save and outlet toggle omit the new keys, so the stored values survive.
- **Then the Backoffice** (Cloudflare publish on push). No POS change, no OTA, no APK.
- **Rollback:** the previous backend revision (the migration only adds defaulted or nullable columns; during the rollback the old `SetOutletPar` doesn't check Maks, R2). The Backoffice rolls back to its previous Pages build.
