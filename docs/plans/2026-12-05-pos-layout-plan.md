# POS layout setting ("Tata Letak Kasir") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Execution (decided):** subagent-driven. Sonnet 5.5 (medium) implementers, one Opus review per task, then a whole-branch Opus review at the end.

**Goal:** Head office sets the cashier screen once in the Backoffice. Named layouts are assigned per outlet and reach every tablet through the existing sync pull. They carry the display settings, the category and product order, hidden category chips and up to 24 quick buttons. The cart column and Bayar are always visible on tablet widths.

**Architecture:** This copies the receipt-template pattern (L-8):
- **Data:** a new table `pos_layouts` and `outlets.pos_layout_id` (migration 0117).
- **Writes:** a write repo that serialises writes on one advisory lock and bumps the content version of exactly the outlets whose resolved layout changed.
- **Pull:** the pull carries the resolved layout as `posLayout`. Quick buttons are resolved server-side from a stable variant id to `{productId, size}`.
- **POS:** the POS rides inside the existing persisted snapshot, with no new storage key. A pure resolver turns `posLayout` (or the built-in Standar) into what the screen shows. A pending change is held in React state until the cart is empty.
- **Backoffice:** a new Pengaturan tab, "Tata Letak Kasir", next to Struk.

**Tech Stack:** Go (chi, pgx), OpenAPI-first codegen (`go run ./cmd/codegen` → `internal/api/api.gen.go`; `openapi-typescript` → `packages/api/src/schema.d.ts`), PostgreSQL 18, React + Tailwind v4 (POS on Capacitor, Backoffice web), Vitest (node env, `renderToStaticMarkup`), Playwright Chromium gate.

**Spec:** `docs/plans/2026-12-05-pos-layout-spec.md` (APPROVED 2026-12-05: decisions L-1..L-9, P-1..P-5, calls C-1..C-9). Read it before your task.

## Global Constraints

- **Layout fields (spec §4, exact):**
  - name: 1-60 chars after trim, unique case-insensitive.
  - fontSize: `md` (Sedang, 16 px root) | `lg` (Besar, 18 px root). No `sm` (L-9).
  - gridCols: `2|3|4|6`.
  - showPrice, showStock, showVariants: booleans.
  - categoryOrder: uuid[]. hiddenCategoryIds: uuid[]. productOrder: uuid[].
  - quickButtons: max **24**, each `{variantId}`, no duplicate variant (C-4).
- **Built-in Standar (P-2):** name `Standar`, fontSize `md`, gridCols `4`, showPrice `true`, showStock `true`, showVariants `false`, all lists empty. Standar stays virtual until saved (no default row → the pull omits `posLayout` → the tablet uses built-in Standar). Standar can be edited, never deleted.
- **List bounds (server-enforced):** categoryOrder ≤ 500, hiddenCategoryIds ≤ 500, productOrder ≤ 2000, layouts ≤ 50 rows.
- **Quick-button key:** `product_variants.id`. It survives a size rename because `write/catalog.go:349-361` matches by id then SKU and `:289` updates the size in place. The pull resolves it to the current `size`.
- **Ordering rule (C-3, C-9):** listed ids come first in listed order. Everything unlisted follows in the snapshot's own order: categories by `sort_order NULLS LAST, name` (`read/catalog.go:144-145`), products in pull order. Unknown ids are ignored by the tablet and dropped by the editor on save.
- **Hidden category (C-1):** hides its chip only. Its products stay under Semua, Promo and in search.
- **Cepat tab (L-4, C-2, C-5, C-6, P-3):**
  - It is the first chip, labelled exactly `Cepat`, and appears only when at least one quick button is visible.
  - It is selected on screen open, after each completed sale, and when the applied layout changes.
  - While Cepat is selected and the search box has text (or Favorit is on), the grid shows the matching products from ALL products (as Semua would); the selection stays Cepat, so Cepat returns as soon as the box is cleared or Favorit is off. A barcode scan that clears the box after adding therefore lands back on Cepat (C-5 as revised 2026-12-05, scanner-friendly).
  - It uses the same width-based columns (`components/Skeleton.tsx:11-16`).
  - A button whose product is inactive or whose size is gone is not shown. A sold-out button is shown and adds through `handleProductTap` (oversell warning, never blocked).
- **Presentation only.** No change to prices, promos, stock, permissions, receipts, the ERP relay or the sale path. No journal, outbox or `SyncEngine` send-side change. No change to any OTA-journal-guarded file (`scripts/lib/ota-journal-guard.sh:24-32`). `packages/sync/src/snapshot.ts` needs no change: the bundle is stored whole.
- **Apply rule (P-4):** a changed layout applies only while the cart is empty. Offline, the last snapshot's layout keeps working. No new localStorage or kv key.
- **Tablet controls removed (L-5, C-8):**
  - The font, column and tile-detail controls and the tile drag-reorder are removed. The old keys `pos_fontSize`, `pos_gridCols`, `pos_cardPrice`, `pos_cardStock`, `pos_cardVariants` and `pos_productOrder` are no longer read and are left in place (not cleared).
  - The blind-count switch (`pos_blindCount`) stays editable.
- **Always-visible cart (L-6, P-1):**
  - On sm+ (`min-width: 40rem`) the cart column is always mounted.
  - The empty Bayar is a disabled button whose accessible name is `Bayar Rp 0` (text `Bayar ` + `formatRupiah(0)`). It must **never** carry `aria-label="Bayar"`, because browser tests use `name:'Bayar', exact:true` count 0 to mean "cart is empty".
  - Narrow (< sm) behaviour is unchanged.
- **Permissions (P-5):** every `/pos-layouts` endpoint sits in the `manage_settings` group (`internal/server/server.go:444-458`).
- **Copy (Indonesian, verbatim):** see Task 1 (validator), Task 2 (conflicts), Tasks 6-7 (POS), Tasks 8-9 (Backoffice).
- **Codegen gate rule:** add **no** test under `backend/internal/api` or `backend/internal/codegen`, so `scripts/ci/codegen_gate.py` CONTRACT/GUARD needs no change. New schemas use optional fields, never `nullable: true` (keeps `TestApprovedNullableFields` and the `$ref`+nullable TS gotcha out).
- **No dependency change:** do not edit any `package.json`. `@dnd-kit/*` stays in `apps/pos/package.json` even though the POS stops using it, so there is no lockfile churn.
- **Migration:** `0117_pos_layouts.sql`. Origin is at 0115 today and the parallel "Tablet app version" session already uses 0116. Re-check `origin/prod-hardening` right before merging and renumber if needed (rename the file and update this plan's references; nothing else carries the number).
- **Commits:** conventional type (`feat:`, `test:`, `fix:` …), no `[skip ci]`, no `[CF-Pages-Skip]`. Backend verification always runs the full `go test ./...` from `backend/` (the SQL guard tests scan every file). The new write files must not mention `outlet_variant_stock`.
- **Postgres gate:** prefix `PLY`, test `TestPosLayoutsPostgres`, port `26494`. Hosted form: `python scripts/ci/postgres_gate.py --go-runner docker --only PLY --output artifacts/postgres/ply.json`. Local native form: `python scripts/ci/postgres_gate.py --runtime native --pg-bin <PG 18.3 bin dir> --no-race --only PLY --output artifacts/postgres/ply.json`. A plain `go test` **skips** this test, so a "fails first" step must use the gate.

## Review Focus

1. **A size renamed in Produk after the button was set.** The cashier expects the button to keep working with the new size label. Task 4 pins this with `pull_quick_button_survives_size_rename`.
2. **A layout edit arrives mid-sale (cart has items), or the same layout is re-pulled with identical content.** Expect no tile, font or chip change until the cart is empty. An identical re-pull must not reset the selected tab. Task 5 pins this with the `nextAppliedLayout` identity and hold tests.
3. **The selected chip disappears.** Two cases: the cashier sits on Cepat when the last quick button vanishes, or on a category the new layout hides. The screen must read as Semua, never as an empty grid. Task 6 pins this with `selection on a vanished Cepat or hidden category reads as Semua`.
4. **Junk or unknown config values.** Examples: `fontSize:'sm'` from a hand-edited row, `gridCols:5`, a non-array list, or a stored config that is not an object. Expect the tablet to fall back to the Standar value field by field and never crash. The server must serve built-in Standar for an unreadable row (C-7) without failing the pull. Task 4 pins this with `pull_corrupt_config_serves_standar`, and Task 5 with `effectiveLayout falls back per field`.
5. **The empty cart's Bayar button.** A test or a screen reader that finds `Bayar` by exact name must not match the disabled `Bayar Rp 0`. The cart must still read as empty. Task 7 pins this with a Cart render test (no `aria-label="Bayar"`) and with the existing browser `count()===0` assertions staying green.

---

### Task 1: OpenAPI contract, generated types, client methods, Go validator

**Files:**
- Modify: `backend/api/openapi.yaml` (schemas near `SyncReceiptTemplate` ~2542; `SyncPullBundle.posLayout` ~3392; paths after `/api/v1/receipt-templates/{id}` ~5431-5460)
- Regenerate: `backend/internal/api/api.gen.go`, `packages/api/src/schema.d.ts`
- Modify: `packages/api/src/client.ts` (type exports ~26-29; `Api` interface ~776-782; implementation ~1587-1596)
- Create: `backend/internal/poslayout/validate.go`, `backend/internal/poslayout/validate_test.go`

**Interfaces:**
- Produces (OpenAPI schemas, all fields required unless marked optional, **no `nullable`**):
  - `PosLayoutConfig`:
    - `fontSize` string enum `[md, lg]`; `gridCols` integer enum `[2, 3, 4, 6]`.
    - `showPrice`, `showStock`, `showVariants` boolean.
    - `categoryOrder`, `hiddenCategoryIds`, `productOrder`: array of string/uuid.
    - `quickButtons`: array of `PosQuickButton` (`maxItems: 24`, documentary).
  - `PosQuickButton`: `variantId` string/uuid.
  - `PosLayout`: `id` uuid, `name`, `isDefault`, `version` int, `config` `PosLayoutConfig`, `outletIds` uuid[], `updatedAt` date-time. Descriptions mirror `ReceiptTemplate`.
  - `PosLayoutInput`: required `name` and `config`; optional `version` (required on update) and `isDefault` (create only).
  - `PosLayoutListResponse {data: PosLayout[]}`, `PosLayoutResponse {data: PosLayout}`.
  - `PosLayoutAssignInput`: required `outletIds` uuid[]; optional `layoutId` uuid (absent = Standar).
  - `SyncPosLayout`: `id` uuid, `name`, `version`, the nine `PosLayoutConfig` fields flattened. Its `quickButtons` are `SyncPosQuickButton[]`, where `SyncPosQuickButton` is `{variantId uuid, productId uuid, size string}`, already resolved and in layout order.
  - `SyncPullBundle.posLayout`: `$ref SyncPosLayout`, optional. Description: "The outlet's resolved cashier layout (assigned, else the saved Standar). Absent = built-in Standar (older servers too)."
- Produces (paths, tag `settings`, responses mirror `/receipt-templates`):
  - `GET /api/v1/pos-layouts` `listPosLayouts`; `POST /api/v1/pos-layouts` `createPosLayout` (201, 400, 403, 409, 422).
  - `PUT /api/v1/pos-layouts/assign` `assignPosLayout` (200 OkResponse, 400, 403, 404).
  - `PUT /api/v1/pos-layouts/{id}` `updatePosLayout` (200, 400, 403, 404, 409, 422).
  - `DELETE /api/v1/pos-layouts/{id}` `deletePosLayout` (200, 403, 404, 409).
- Produces (TS, `packages/api/src/client.ts`):
  - Types `PosLayout`, `PosLayoutConfig`, `PosLayoutInput`, `PosLayoutAssignInput`, `SyncPosLayout` = `S['…']`.
  - `Api` methods with bodies mirroring the receipt-template ones: `listPosLayouts(): Promise<PosLayout[]>`, `createPosLayout(input: PosLayoutInput): Promise<PosLayout>`, `updatePosLayout(id: string, input: PosLayoutInput): Promise<PosLayout>`, `deletePosLayout(id: string): Promise<void>`, `assignPosLayout(input: PosLayoutAssignInput): Promise<void>`.
- Produces (Go, package `poslayout`):
  - `const NameMax = 60; QuickButtonsMax = 24; CategoryListMax = 500; ProductOrderMax = 2000; LayoutsMax = 50`
  - `type Error struct{ Code, Message string }` with `Error() string` returning `Message`.
  - `func Validate(name string, c api.PosLayoutConfig) error`, returning `nil` or the first `*Error` in the order below.
  - `func Standar() api.PosLayoutConfig` (the Standar defaults, non-nil empty slices).
  - Use `receipttpl.TrimName` for the trim; do not re-implement it.

- [ ] **Step 1: Edit `openapi.yaml`, regenerate, add client methods.** Run `cd backend && go run ./cmd/codegen`, then `corepack pnpm --filter @mandalika/api gen`. If the generated Go enum constant names collide with existing ones (e.g. `Md`, `Lg`), add `x-enum-varnames` to the new enums (e.g. `PosFontMd`, `PosFontLg`) rather than touching other schemas.

- [ ] **Step 2: Write the failing validator tests** in `backend/internal/poslayout/validate_test.go` (table-driven `TestValidate`, one case per code, each asserting `err.(*Error).Code` and `.Message`, plus `TestStandar`):

| case | input | Code | Message |
|---|---|---|---|
| ok Standar | `Validate("Standar", Standar())` | nil | |
| blank name | `"   "` | `name_length` | `Nama tata letak 1-60 karakter.` |
| 61-char name | | `name_length` | same |
| font sm | `FontSize:"sm"` | `font_size` | `Ukuran huruf harus Sedang atau Besar.` |
| cols 5 | `GridCols:5` | `grid_cols` | `Kolom produk harus 2, 3, 4 atau 6.` |
| 25 buttons | 25 distinct variant ids | `quick_buttons_max` | `Maksimal 24 tombol cepat.` |
| 24 buttons | 24 distinct | nil | |
| dup button | same variant twice | `quick_button_duplicate` | `Tombol cepat yang sama tidak boleh dua kali.` |
| 501 categoryOrder / 501 hidden / 2001 productOrder | | `list_too_long` | `Daftar urutan terlalu panjang.` |
| dup id in productOrder (or categoryOrder, hidden) | | `duplicate_id` | `Daftar urutan berisi data ganda.` |
| `uuid.Nil` anywhere | | `invalid_id` | `Data tata letak tidak valid.` |

`TestStandar`: `Standar()` has `FontSize md`, `GridCols 4`, `ShowPrice true`, `ShowStock true`, `ShowVariants false`, and all four slices non-nil with `len 0`.

- [ ] **Step 3: Run, expect FAIL** (package does not exist): `cd backend && go test ./internal/poslayout/...`

- [ ] **Step 4: Implement `validate.go`.** Check order: name → fontSize → gridCols → quickButtons count → list lengths → nil ids → duplicates (quick buttons first, then the three lists).

- [ ] **Step 5: Verify.**
  - `cd backend && go test ./internal/poslayout/... && go build ./... && go run ./cmd/codegen -check && go test ./...`
  - `corepack pnpm gen:check`
  - `corepack pnpm exec tsc -p packages/api/tsconfig.json`

  Expected: all pass; gen:check prints "TypeScript OpenAPI schema matches regeneration."

- [ ] **Step 6: Commit**
```bash
git add backend/api/openapi.yaml backend/internal/api/api.gen.go packages/api/src/schema.d.ts packages/api/src/client.ts backend/internal/poslayout
git commit -m "feat: pos layout API contract and config validator"
```

---

### Task 2: Migration 0117, read/write repo, Postgres gate (repo level)

**Files:**
- Create: `backend/internal/db/migrations/0117_pos_layouts.sql`
- Create: `backend/internal/write/pos_layouts.go`, `backend/internal/read/pos_layouts.go`
- Create: `backend/internal/handlers/pos_layouts_integration_test.go`
- Modify: `scripts/ci/postgres_gate.py:87` (append `("PLY", "TestPosLayoutsPostgres", 26494, "ply"),` after SR)

**Interfaces:**
- Consumes: `poslayout.Validate`, `poslayout.Standar`, `poslayout.LayoutsMax`, `receipttpl.TrimName`, `api.PosLayout`, `api.PosLayoutConfig` (Task 1). Reuses the existing package-`write` helpers `queryIDs`, `distinctIDs`, `nilIfEmpty`, `bumpVersionOutlets`, `pgUniqueViolation` and `ErrNotFound`. Do **not** edit `receipt_templates.go`.
- Produces (package `write`):
  - `type PosLayoutIn struct{ Name string; Config api.PosLayoutConfig; IsDefault bool }`
  - `type PosLayoutConflict struct{ Msg string }` (implements `error`)
  - `func (r *Repo) CreatePosLayout(ctx context.Context, actor string, in PosLayoutIn) (string, error)`
  - `func (r *Repo) UpdatePosLayout(ctx context.Context, actor, id string, in PosLayoutIn, version int) error`
  - `func (r *Repo) DeletePosLayout(ctx context.Context, id string) error`
  - `func (r *Repo) AssignPosLayout(ctx context.Context, layoutID *string, outletIDs []string) error`
  - unexported `runLayoutTx(ctx, fn func(pgx.Tx) ([]string, error)) error`. It is a sibling of `runTemplateTx` (`write/receipt_templates.go:67-87`): advisory lock key `7260952302`, sorted outlet ids, `bumpVersionOutlets(ctx, t, "pos_layouts", outlets)`. It maps unique violations of `pos_layouts_name_uq` and `pos_layouts_default_uq` to conflicts.
- Produces (package `read`):
  - `func (r *Repo) PosLayouts(ctx context.Context) ([]api.PosLayout, error)`. Order: `is_default DESC, lower(name), id`. `outletIds` uses the same rule as `receiptTemplateCols` (`read/receipt_templates.go:16-19`).
  - `func (r *Repo) PosLayout(ctx context.Context, id string) (api.PosLayout, error)` (`ErrNotFound` for a bad or unknown id).
  - An unreadable stored config in a list is shown as `poslayout.Standar()` with `slog.Warn("pos layout listed with Standar config: stored config unreadable", "layout_id", id, "err", err)`, so it can be fixed.
- Conflict copy (verbatim):
  - stale: `Tata letak ini sudah diubah di tempat lain. Muat ulang lalu ulangi.`
  - name taken: `Nama tata letak sudah dipakai.`
  - second default: `Tata letak Standar sudah ada.`
  - cap: `Maksimal 50 tata letak.`
  - delete default: `Tata letak Standar tidak bisa dihapus.`
  - in use: `Tata letak masih dipakai di %d outlet. Pindahkan outletnya dulu.`
- Semantics: identical to the receipt-template writes (`write/receipt_templates.go:104-266`), substituting `pos_layouts` / `pos_layout_id`. That covers create-as-default bumps for unassigned outlets, update bumps for the assigned outlets (plus unassigned when default), the delete refusals, and assign moves / drops / back-to-default.

- [ ] **Step 1: Write the migration** mirroring `0095_receipt_templates.sql`:
  - `SET LOCAL lock_timeout = '5s';`
  - `pos_layouts(id uuid PK default gen_random_uuid(), name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60), config jsonb NOT NULL, is_default boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1, created_at/updated_at timestamptz NOT NULL DEFAULT now(), updated_by text)`
  - `CREATE UNIQUE INDEX pos_layouts_name_uq ON pos_layouts (lower(btrim(name)));`
  - `CREATE UNIQUE INDEX pos_layouts_default_uq ON pos_layouts (is_default) WHERE is_default;`
  - `ALTER TABLE outlets ADD COLUMN pos_layout_id uuid REFERENCES pos_layouts (id) ON DELETE SET NULL;` (backstop comment as in 0095).

- [ ] **Step 2: Write the failing gate test** `TestPosLayoutsPostgres`:
  - Fixture: `gatePool(t, "PLY", 26494)`, three outlets `outA/outB/outC` (`00000000-0000-4000-8f20-00000000000{1,2,3}`), one admin user. Copy the fixture block of `receipt_templates_integration_test.go:25-45`, and the helpers `versionOf`, `assignedTo` (reading `pos_layout_id`) and `exec`.
  - Drive `write.New(pool)` / `read.New(pool)` directly.
  - Subtests, in this order. Later tasks append after them. **Every subtest sets its own preconditions** (which layouts exist, which is default, which outlet sits on which layout, via `wr.AssignPosLayout` or direct `exec`). No subtest may rely on an earlier subtest's end state.
    - `create_lists_with_no_outlets`: create `Ramai` (non-default) → `PosLayouts` has it with `Version 1`, `OutletIds` empty, and its config round-trips (quick-button order preserved). `versionOf(outA)` is unchanged.
    - `standar_create_bumps_unassigned_outlets`: create `Standar` with `IsDefault` → every outlet's version rises and `data_manifest->>'pos_layouts'` is not null. The default's `OutletIds` lists all three. A second `IsDefault` create → `*PosLayoutConflict` with `Tata letak Standar sudah ada.`
    - `name_unique_case_insensitive`: create `"  ramai "` → conflict `Nama tata letak sudah dipakai.`
    - `invalid_config_is_validation_error`: 25 buttons → `errors.As(err, &*poslayout.Error)`, `Code == "quick_buttons_max"`. No row is written.
    - `assign_moves_and_bumps_exactly`: assign `Ramai` to `[outA]` → only outA's version rises, `assignedTo(outA)` = Ramai. Assign `Ramai` to `[outB]` → outA drops to NULL and outB moves; both bump, outC does not. Assign the default's id to `[outB]` → outB is NULL.
    - `update_stale_and_scope`: update with an old version → stale conflict. Update Ramai with the current version → version+1, and only Ramai's outlets bump. Update Standar → the unassigned outlets bump.
    - `delete_rules`: delete the default → `Tata letak Standar tidak bisa dihapus.` Delete assigned Ramai → `Tata letak masih dipakai di 1 outlet. Pindahkan outletnya dulu.` Delete an unassigned layout → ok, and the row is gone.
    - `fifty_layout_cap`: bulk insert to 50 rows → the next create returns `Maksimal 50 tata letak.` Clean up with `DELETE … WHERE name LIKE 'Bulk %'`.
    - `listed_corrupt_config_shows_standar`: `UPDATE pos_layouts SET config='"x"'::jsonb` on a temp row → `PosLayouts` still returns, and that row's config equals `poslayout.Standar()`. Delete the temp row.

- [ ] **Step 3: Run the gate, expect FAIL** (compile error / missing repo methods): the PLY gate command from Global Constraints.

- [ ] **Step 4: Implement** `write/pos_layouts.go` and `read/pos_layouts.go` per Interfaces. The stored `config` is `json.Marshal(in.Config)`. Then add the GATES row.

- [ ] **Step 5: Verify.**
  - `cd backend && go test ./... && go vet ./... && gofmt -l .` (empty)
  - PLY gate, then `--only RT` (receipt templates unaffected)
  - `python -m unittest scripts/ci/test_postgres_gate.py` (ports stay unique and < 32768)

  Expected: all pass.

- [ ] **Step 6: Commit**
```bash
git add backend/internal/db/migrations/0117_pos_layouts.sql backend/internal/write/pos_layouts.go backend/internal/read/pos_layouts.go backend/internal/handlers/pos_layouts_integration_test.go scripts/ci/postgres_gate.py
git commit -m "feat: pos layouts table and repository"
```

---

### Task 3: Handlers and routes

**Files:**
- Create: `backend/internal/handlers/pos_layouts.go`
- Modify: `backend/internal/server/server.go:452-458` (add after the receipt-template routes, same `manage_settings` group)
- Modify: `backend/internal/handlers/pos_layouts_integration_test.go` (append subtests)

**Interfaces:**
- Consumes: Task 2 repo methods; `api.PosLayoutInput`, `api.PosLayoutAssignInput`, `api.PosLayoutListResponse`, `api.PosLayoutResponse`.
- Produces: `func (h *Handlers) ListPosLayouts / CreatePosLayout / UpdatePosLayout / DeletePosLayout / AssignPosLayout(w http.ResponseWriter, r *http.Request)`. Copy the bodies of `handlers/receipt_templates.go:38-138` with these changes:
  - New unexported helpers `layoutRefusal(w, err) bool` and `layoutIn(api.PosLayoutInput) write.PosLayoutIn`. A `*poslayout.Error` maps to 422 with its `Message`; a `*write.PosLayoutConflict` maps to 409 with `Msg`.
  - Update without `version` → 400 `version wajib diisi`. Assign without `outletIds` → 400 `outletIds wajib diisi`.
  - `h.invalidate(r)` after every successful write.
- Routes (order matters: `/assign` before `/{id}`):
```go
r.Get("/pos-layouts", h.ListPosLayouts)
r.Post("/pos-layouts", h.CreatePosLayout)
r.Put("/pos-layouts/assign", h.AssignPosLayout)
r.Put("/pos-layouts/{id}", h.UpdatePosLayout)
r.Delete("/pos-layouts/{id}", h.DeletePosLayout)
```

- [ ] **Step 1: Append failing subtests.**
  - Router and token helper: mirror `receipt_templates_integration_test.go:46-86` (router built with `mw.RequireAuth` + `mw.RequirePermission("manage_settings")` and the five routes above). Each `handler_` subtest posts layouts with fresh names.
  - `handler_requires_manage_settings`: a `view_reports` cashier token gets 403 on GET and POST.
  - `handler_create_201_returns_layout`: POST `{name:"Pagi", config: Standar-like map}` → 201, and `data.id`, `data.version == 1` and `data.config.gridCols == 4` are present.
  - `handler_422_carries_message`: a POST with 25 quick buttons → 422 and body `error` = `Maksimal 24 tombol cepat.` (read the error key the way the receipt test reads it).
  - `handler_400_bad_uuid`: `config.productOrder: ["not-a-uuid"]` → 400.
  - `handler_update_needs_version`: PUT without `version` → 400 `version wajib diisi`. PUT with a stale version → 409 with the stale copy.
  - `handler_assign_and_delete`: PUT `/pos-layouts/assign` without `outletIds` → 400. Assign to `[outC]` → 200. DELETE it → 409 with the in-use copy. Assign `{outletIds:[outC]}` (no layoutId) → 200, then DELETE → 200.

- [ ] **Step 2: Run the PLY gate, expect FAIL** (handlers undefined).

- [ ] **Step 3: Implement** `handlers/pos_layouts.go` and the routes.

- [ ] **Step 4: Verify.** `cd backend && go test ./... && go vet ./...`, then the PLY gate. Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add backend/internal/handlers/pos_layouts.go backend/internal/server/server.go backend/internal/handlers/pos_layouts_integration_test.go
git commit -m "feat: pos layout endpoints under manage_settings"
```

---

### Task 4: Sync pull field `posLayout`

**Files:**
- Modify: `backend/internal/read/pos_layouts.go` (add the resolver)
- Modify: `backend/internal/sync/pull.go:71-76` (field) and `:141-145` (read, right after `ReceiptTemplateForOutlet`; never before `Version()`)
- Modify: `backend/internal/handlers/pos_layouts_integration_test.go` (append subtests)

**Interfaces:**
- Produces: `func PosLayoutForOutlet(ctx context.Context, q RowQuerier, outletID string) (*api.SyncPosLayout, error)`
  - A non-uuid outlet → `nil, nil`. No row → `nil, nil`.
  - A DB error is returned, and the pull fails (same rule as `ReceiptTemplateForOutlet`).
  - A config that does not unmarshal into `api.PosLayoutConfig` → `slog.Error("pos layout skipped: stored config unreadable", "layout_id", id, "err", err)` and `nil, nil` (C-7: ERROR, not the Warn the receipt templates use).
- Produces: `PullBundle.PosLayout *api.SyncPosLayout \`json:"posLayout,omitempty"\``.
- Resolution (one `QueryRow`, so `RowQuerier` suffices). Select the outlet's layout the way `read/receipt_templates.go:104-110` does, and aggregate the resolved buttons in layout order. Buttons whose variant is missing, whose product is inactive, or whose variant is inactive are dropped:
```sql
SELECT l.id::text, l.name, l.version, l.config,
  COALESCE((SELECT json_agg(json_build_object('variantId', v.id, 'productId', v.product_id, 'size', v.size) ORDER BY b.ord)
     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(l.config->'quickButtons') = 'array'
                                    THEN l.config->'quickButtons' ELSE '[]'::jsonb END) WITH ORDINALITY b(btn, ord)
     JOIN product_variants v ON v.id::text = b.btn->>'variantId'
     JOIN products p ON p.id = v.product_id
    WHERE p.is_active AND v.is_active), '[]')
  FROM pos_layouts l
 WHERE l.id = (SELECT pos_layout_id FROM outlets WHERE id = $1) OR l.is_default
 ORDER BY l.is_default ASC LIMIT 1
```
  Copy the nine config fields into the `SyncPosLayout` (cast between the two generated enum types) and set `QuickButtons` from the aggregate. Non-nil empty slices.

- [ ] **Step 1: Append failing subtests.** The `pull` helper mirrors `receipt_templates_integration_test.go:142-149`. Seed one category, a product `Layout Scent` with variants `M` and `L` (through `wr.CreateProduct`), and a second product that is later deactivated.
  - `pull_resolves_assigned_then_default`:
    - With outA assigned to `Ramai`, `pull(outA).PosLayout.Id` = Ramai and `.Name == "Ramai"`, and `pull(outC)` gets Standar.
    - Then `UPDATE pos_layouts SET is_default=false` on Standar (deferred restore) → `pull(outC).PosLayout == nil`.
  - `pull_quick_buttons_resolved_in_order`:
    - Ramai's buttons are `[L variant, M variant]`. The pull has `QuickButtons` `[{L…,size "L"}, {M…,size "M"}]` and each `ProductId` equals the product id.
  - `pull_quick_button_survives_size_rename`:
    - `wr.UpdateProduct` renames `M` to `M2`, sending every variant with its `ID` (an omitted variant is deleted, `write/catalog.go:404-420`).
    - The next pull shows that button with `Size == "M2"` and the same `VariantId`.
  - `pull_drops_gone_buttons`:
    - Deactivate the second product (`UPDATE products SET is_active=false`) with one of its variants as a button → that button is absent.
    - Delete a variant row used by a button → absent. The other buttons keep their order.
  - `pull_corrupt_config_serves_standar`:
    - `UPDATE pos_layouts SET config='"x"'::jsonb` on Ramai → `pull(outA)` succeeds and `PosLayout == nil`.
    - Restore the config afterwards.

- [ ] **Step 2: Run the PLY gate, expect FAIL** (`PosLayout` field missing).

- [ ] **Step 3: Implement** the resolver and the pull field and read.

- [ ] **Step 4: Verify.** `cd backend && go test ./...`, the PLY gate, then `--only RT,GW` (the receipt-template and giveaway pull tests stay green). Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add backend/internal/read/pos_layouts.go backend/internal/sync/pull.go backend/internal/handlers/pos_layouts_integration_test.go
git commit -m "feat: ship the outlet's resolved pos layout in the sync pull"
```

---

### Task 5: POS pure resolver and apply-when-empty hold

**Files:**
- Create: `apps/pos/src/cashier/posLayout.ts`, `apps/pos/src/cashier/posLayout.test.ts`
- Create: `apps/pos/src/cashier/useAppliedLayout.ts`
- Create: `packages/sync/src/snapshot.posLayout.test.ts`

**Interfaces:**
- Consumes: `components['schemas']['SyncPosLayout']`, `['Product']`, `['Category']` (Task 1 types).
- Produces (`posLayout.ts`):
```ts
type SyncPosLayout = components['schemas']['SyncPosLayout']
export type LayoutFontSize = 'md' | 'lg'
export type LayoutGridCols = 2 | 3 | 4 | 6
export const QUICK_TAB_ID = '__cepat__'
export interface EffectiveLayout {
  name: string; fontSize: LayoutFontSize; gridCols: LayoutGridCols
  showPrice: boolean; showStock: boolean; showVariants: boolean
  categoryOrder: readonly string[]; hiddenCategoryIds: ReadonlySet<string>; productOrder: readonly string[]
  quickButtons: readonly { productId: string; size: string }[]
}
export const STANDAR_LAYOUT: EffectiveLayout
export function effectiveLayout(layout: SyncPosLayout | undefined): EffectiveLayout
export function fontPx(size: LayoutFontSize): 16 | 18
export function orderCategories<T extends { id: string }>(cats: readonly T[], order: readonly string[], hidden: ReadonlySet<string>): T[]
export function orderProducts<T extends { id: string }>(products: readonly T[], order: readonly string[]): T[]
export interface QuickItem { key: string; product: Product; size: string }   // key = `${productId}|${size}`
export function visibleQuickItems(buttons: EffectiveLayout['quickButtons'], products: readonly Product[]): QuickItem[]
export function initialTab(quickCount: number): string | null      // QUICK_TAB_ID when > 0, else null (Semua)
export function viewTabFor(selected: string | null, searchQuery: string, favouritesOnly: boolean): string | null
export function nextAppliedLayout(applied: SyncPosLayout | undefined, incoming: SyncPosLayout | undefined, cartEmpty: boolean): SyncPosLayout | undefined
```
- Produces (`useAppliedLayout.ts`): `export function useAppliedLayout(incoming: SyncPosLayout | undefined, cartEmpty: boolean): SyncPosLayout | undefined`. It is `useState(incoming)` plus a render-phase adjustment: `const next = nextAppliedLayout(applied, incoming, cartEmpty); if (next !== applied) setApplied(next); return next`. No effect, no storage.
- Rules:
  - `nextAppliedLayout` compares **content** (`JSON.stringify(x ?? null)`, cached per object in a module-level `WeakMap<object, string>` so each pulled object is serialised once, not on every render), not id/version, because a size rename changes resolved buttons without a version bump. Same content → return `applied` (same reference). Different content with `cartEmpty` → `incoming`. Different content with items in the cart → `applied`.
  - `effectiveLayout` falls back to the Standar value **per field** for anything out of range or of the wrong type, and keeps `name` (or `Standar` when the layout is absent or the name is blank).
  - `orderProducts` / `orderCategories` are stable, and unlisted items keep their input order.
  - `visibleQuickItems` keeps layout order and drops a button when:
    - its product is not in `products` (the caller passes `displayProducts`, already `isActive`-filtered),
    - its product has `isActive === false`,
    - it has no variant with `size === button.size`, or that variant's `isActive === false`,
    - or it repeats an earlier `productId|size`.
  - `viewTabFor` (pure, used only to pick what the grid SHOWS; it never writes the selection state) returns `null` only when `selected === QUICK_TAB_ID` and (`searchQuery.trim() !== ''` or `favouritesOnly`); otherwise it returns `selected` unchanged.

- [ ] **Step 1: Write the failing tests** `posLayout.test.ts` (Arrange-Act-Assert, exact values):
  - `effectiveLayout(undefined)` equals `STANDAR_LAYOUT`: name `Standar`, `md`, `4`, `true/true/false`, empty lists.
  - `effectiveLayout falls back per field`: `{fontSize:'sm', gridCols:5, showPrice:'yes', categoryOrder:'x', name:'Ramai', …valid rest}` gives `md`, `4`, `showPrice true`, `categoryOrder []`, `name 'Ramai'`, and the valid fields kept.
  - `fontPx('md') === 16`, `fontPx('lg') === 18`.
  - `orderProducts`:
    - `[a,b,c,d]` with order `[c,zz,a]` → `[c,a,b,d]` (the unknown `zz` is ignored).
    - An empty order returns the same order.
  - `orderCategories hides chips only and keeps unlisted in input order`: cats `[x,y,z]`, order `[z]`, hidden `{y}` → `[z,x]`.
  - `visibleQuickItems`:
    - products P1 (sizes M,L), P2 (isActive false), P3 (variant L with isActive false); buttons `[P1|L, P2|M, P3|L, P1|S, P1|L, P9|M]` → keys `['P1|L']`.
    - A sold-out size (stock 0) is kept.
  - `initialTab(0) === null`, `initialTab(3) === QUICK_TAB_ID`.
  - `viewTabFor`:
    - `(QUICK,'a',false) === null`, `(QUICK,'  ',false) === QUICK`, `(QUICK,'',true) === null`, `('cat1','a',false) === 'cat1'`, `(null,'a',true) === null`.
  - `nextAppliedLayout`:
    - same content in a new object → returns the `applied` reference (`toBe`).
    - changed content with `cartEmpty=false` → `applied`.
    - changed content with `cartEmpty=true` → `incoming`.
    - `applied` undefined and incoming present with a non-empty cart → `applied` (undefined) is held.
    - incoming undefined with the cart empty → undefined (back to built-in Standar).
- [ ] **Step 2: Write** `packages/sync/src/snapshot.posLayout.test.ts`, mirroring the first `describe` of `snapshot.receiptTemplate.test.ts`:
  - `posLayout survives a reload from storage` (deep-equals after `new Snapshot(kv)`).
  - `posLayout is absent for an older server` (`toBeUndefined`).
  - It is expected to PASS at once: it pins that the whole bundle is stored, with no sync code change.

- [ ] **Step 3: Run, expect FAIL** for the POS file only: `corepack pnpm --filter @mandalika/pos exec vitest run src/cashier/posLayout.test.ts`

- [ ] **Step 4: Implement** `posLayout.ts` and `useAppliedLayout.ts`.

- [ ] **Step 5: Verify.** Expected: all pass.
  - `corepack pnpm --filter @mandalika/pos exec vitest run src/cashier/posLayout.test.ts`
  - `corepack pnpm --filter @mandalika/sync exec vitest run src/snapshot.posLayout.test.ts`
  - `corepack pnpm exec tsc -p apps/pos/tsconfig.json`

- [ ] **Step 6: Commit**
```bash
git add apps/pos/src/cashier/posLayout.ts apps/pos/src/cashier/posLayout.test.ts apps/pos/src/cashier/useAppliedLayout.ts packages/sync/src/snapshot.posLayout.test.ts
git commit -m "feat: POS layout resolver and apply-when-cart-empty hold"
```

---

### Task 6: POS catalogue: Cepat tab, quick buttons, layout display, read-only settings

**Files:**
- Create: `apps/pos/src/cashier/QuickButtonGrid.tsx`
- Modify: `apps/pos/src/cashier/ProductGrid.tsx` (remove dnd-kit imports 3-18, `ORDER_KEY`/`loadOrder`/`sortByCustomOrder` 37-61, `useSortable` use ~157-165, `DndContext`/`SortableContext` ~507-523, `handleDragEnd`/`sensors` ~433-453; `CategoryTabs` items ~258-265; `effectiveCategoryId` ~420-425)
- Modify: `apps/pos/src/cashier/CashierScreen.tsx`:
  - delete `FontSize`/`GridCols` types (118-119) and the pref state (163-175)
  - handlers 1332-1346: keep `handleBlindCount`; the root-font effect reads the layout
  - `HeaderSearch` onChange (1457), ProductGrid props (1555-1580), SettingsScreen props (1921-1930)
- Create: `apps/pos/src/screens/Toggle.tsx` (move `Toggle` out of `SettingsScreen.tsx:60-76` unchanged), `apps/pos/src/screens/DisplaySection.tsx`
- Modify: `apps/pos/src/screens/SettingsScreen.tsx` (props 40-58; display block 216-286 → `<DisplaySection …/>`; header comment line 4)
- Create: `apps/pos/src/cashier/ProductGrid.layout.test.tsx`, `apps/pos/src/screens/DisplaySection.test.tsx`

**Interfaces:**
- Consumes (Task 5): `QUICK_TAB_ID`, `effectiveLayout`, `fontPx`, `orderCategories`, `orderProducts`, `visibleQuickItems`, `initialTab`, `viewTabFor`, `QuickItem`, `useAppliedLayout`.
- Produces:
  - `ProductGrid` props: remove nothing public except drag behaviour. **Add** `tabCategories: Category[]` (the ordered visible chips; `categories` stays the full list for tile sublines) and `quickItems: QuickItem[]` and `onQuickTap: (product: Product, size: string) => void`. `gridCols` type becomes `LayoutGridCols`. Rename `SortableCard` to `ProductCard` (a plain `div`, no `useSortable`).
  - `CategoryTabs` gains `showQuick: boolean`. Its items are `Cepat` (`QUICK_TAB_ID`) when `showQuick`, then `Semua`, `Promo` (when shown), then `tabCategories`.
  - Effective selection in ProductGrid:
    - `null` stays `null`.
    - `PROMO_TAB_ID` is governed by `showPromoTab` exactly as today.
    - `QUICK_TAB_ID` with no `quickItems` → `null`.
    - Any other id not in `tabCategories` (a hidden or deleted category) → `null`.
    - Extend the existing reset effect (420-425) to call `onCategoryChange(null)` in the last two cases too. It must never fire for `PROMO_TAB_ID` while `showPromoTab` is true.
  - When the effective selection is `QUICK_TAB_ID`, the scroller renders `<QuickButtonGrid>` instead of `filtered`.
  - `QuickButtonGrid({ items, gridCols, showPrice, showStock, onTap }: { items: QuickItem[]; gridCols: LayoutGridCols; showPrice: boolean; showStock: boolean; onTap: (product: Product, size: string) => void })`:
    - Uses `PRODUCT_GRID_COLS[gridCols]` (C-6).
    - Each tile is a `button` with `data-quick-key={item.key}`. Its visible text is the product name and `variantLabel(size)`, with that size's `formatRupiah(price)` when `showPrice`. A stock line uses `stockTone/stockLabel` for that size when `showStock || stock <= 0`.
    - Tap calls `onTap(item.product, item.size)`. Tiles are ≥ 44 px and text ≥ 16 sp (Kertas & Emas). No gold except the selected chip thumb already in use.
  - `DisplaySection({ layoutName, blindCount, onBlindCountChange }: { layoutName: string; blindCount: boolean; onBlindCountChange: (v: boolean) => void })` renders:
    - the line `Diatur dari Backoffice: {layoutName}`,
    - the hint `Ukuran huruf, kolom, detail kartu, urutan dan tombol cepat diatur di Backoffice › Pengaturan › Tata Letak Kasir.`,
    - then the unchanged "Tutup Shift" block (Toggle `Tutup Shift: sembunyikan angka sistem` and its hint).
  - `SettingsScreen` props: remove `fontSize, gridCols, showPrice, showStock, showVariants, onFontSizeChange, onGridColsChange, onShowPriceChange, onShowStockChange, onShowVariantsChange`. Add `layoutName: string`.
- CashierScreen wiring (one line each):
  - `const appliedLayout = useAppliedLayout(snapshot.posLayout, state.cart.length === 0)`
  - `const layout = useMemo(() => effectiveLayout(appliedLayout), [appliedLayout])`
  - The root-font effect uses `fontPx(layout.fontSize)`.
  - `gridProducts = useMemo(() => orderProducts(displayProducts, layout.productOrder), …)` is passed as ProductGrid `products`. `displayProducts` stays as is for the cart, swap and scan.
  - `tabCategories = useMemo(() => orderCategories(categories, layout.categoryOrder, layout.hiddenCategoryIds), …)`
  - `quickItems = useMemo(() => visibleQuickItems(layout.quickButtons, displayProducts), …)`
  - `selectedCategoryId` initial state `() => initialTab(…)`, computed from the mount-time snapshot.
  - Reset to `initialTab(quickItems.length)`:
    - on the falling edge of `state.isSuccessOpen` (true → false = a sale finished; C-2). `CLOSE_SUCCESS` does not touch this `useState` (`state/cashierReducer.ts:782-788`), so track the previous value with a ref.
    - when `appliedLayout` changes reference.
  - `HeaderSearch` and the Favorit toggle are unchanged (they do NOT change `selectedCategoryId`). C-5 lives in ProductGrid: it computes `viewTab = viewTabFor(effectiveSelection, searchQuery, showFavouritesOnly)` and renders `<QuickButtonGrid>` only when `viewTab === QUICK_TAB_ID`; when `viewTab` is `null` it renders the `filtered` list over all products while the `Cepat` chip keeps `aria-selected="true"`.
  - `onQuickTap={(product, size) => handleProductTap(product, { [size]: 1 })}`: the existing add path (shift/offline gates, oversell warning, "Ditambahkan" toast).
  - `layoutName={layout.name}` to SettingsScreen.

- [ ] **Step 1: Write the failing tests** (`renderToStaticMarkup`, node env, like `Cart.layout.test.tsx`):
  - `ProductGrid.layout.test.tsx`. Assert role/text with exact strings.
    - `shows Cepat first and only the quick tiles when selected`:
      - Given `quickItems` = [P1|M] and `selectedCategoryId: QUICK_TAB_ID`.
      - The first `role="tab"` text is `Cepat` and it has `aria-selected="true"`.
      - The html contains `data-quick-key="P1|M"`, and no tile for P2.
    - `no Cepat chip without visible quick buttons`: `quickItems: []` → no `>Cepat<`.
    - `selection on a vanished Cepat or hidden category reads as Semua`:
      - Case 1: `selectedCategoryId: QUICK_TAB_ID` with `quickItems: []`.
      - Case 2: `selectedCategoryId: 'catHidden'` with `tabCategories` lacking it.
      - In both, `Semua` has `aria-selected="true"`, and P1 and P2 tiles render.
    - `hidden category keeps its tiles and names`: `tabCategories` without `catHidden`. There is no tab named after it, and P2 (in `catHidden`) still renders with its category name as subline.
    - `tiles are not draggable`: the html has no `aria-roledescription="sortable"`.
    - `search on Cepat shows all matching products and keeps Cepat selected`: `selectedCategoryId: QUICK_TAB_ID`, `quickItems` [P1|M], `searchQuery` = P2's name → the P2 tile renders, no `data-quick-key`, and the `Cepat` tab has `aria-selected="true"`; the same props with `searchQuery: ''` render `data-quick-key="P1|M"` again.
    - `Promo stays selected while promo products exist`: `selectedCategoryId: PROMO_TAB_ID` with `promoProductIds` containing P1 → the `Promo` tab has `aria-selected="true"`, and only P1 renders.
  - `DisplaySection.test.tsx`:
    - The output contains `Diatur dari Backoffice: Ramai` and `role="switch"` with `Tutup Shift: sembunyikan angka sistem`.
    - It does **not** contain `Ukuran Font`, `Kolom Grid Produk` or `Tampilkan Harga`.

- [ ] **Step 2: Run, expect FAIL:** `corepack pnpm --filter @mandalika/pos exec vitest run src/cashier/ProductGrid.layout.test.tsx src/screens/DisplaySection.test.tsx`

- [ ] **Step 3: Implement** per Interfaces.

- [ ] **Step 4: Verify.** Expected: all pass. The `grep` finds nothing outside tests and `lib/cardPrefs*`.
  - `corepack pnpm --filter @mandalika/pos test`
  - `corepack pnpm exec tsc -p apps/pos/tsconfig.json`
  - `corepack pnpm --filter @mandalika/pos build`
  - `git grep -n "pos_fontSize\|pos_gridCols\|pos_cardPrice\|pos_cardStock\|pos_cardVariants\|pos_productOrder\|@dnd-kit" apps/pos/src`

- [ ] **Step 5: Commit**
```bash
git add apps/pos/src/cashier/QuickButtonGrid.tsx apps/pos/src/cashier/ProductGrid.tsx apps/pos/src/cashier/CashierScreen.tsx apps/pos/src/screens/Toggle.tsx apps/pos/src/screens/DisplaySection.tsx apps/pos/src/screens/SettingsScreen.tsx apps/pos/src/cashier/ProductGrid.layout.test.tsx apps/pos/src/screens/DisplaySection.test.tsx
git commit -m "feat: POS reads its layout from the Backoffice, adds the Cepat tab"
```

---

### Task 7: POS always-visible cart column and Bayar Rp 0

**Files:**
- Create: `apps/pos/src/hooks/useIsWide.ts`, `apps/pos/src/cashier/cartColumn.ts`, `apps/pos/src/cashier/cartColumn.test.ts`
- Modify: `apps/pos/src/cashier/CashierScreen.tsx`: `cartShown` 375, top stack 1449, `topSlot` 1557-1568, cart mount 1582-1584
- Modify: `apps/pos/src/cashier/Cart.tsx`: empty items block 217-221, empty Bayar 427-430
- Modify: `apps/pos/src/cashier/Cart.layout.test.tsx` (append)
- Modify: `tests/browser/pos-scenarios.ts:636-648`, `tests/browser/pos-autopromo-scenarios.ts:36`

**Interfaces:**
- Produces:
  - `useIsWide(): boolean`: `useSyncExternalStore` over `window.matchMedia('(min-width: 40rem)')` (Tailwind v4 `sm`). It returns `false` where `matchMedia` is missing (node tests, SSR snapshot).
  - `cartColumnShown(isWide: boolean, totalCartItems: number): boolean`: `isWide || totalCartItems > 0`.
  - `catalogTopSlotShown(isWide: boolean, totalCartItems: number): boolean`: `!isWide && totalCartItems === 0`. The empty-cart customer chip and "Pesanan tersimpan (n)" stay in the catalogue only on narrow widths, where the cart column and the tab bar are hidden (`CashierScreen.tsx:1540`).
- CashierScreen:
  - `const isWide = useIsWide()`
  - `cartShown = cartColumnShown(isWide, derived.totalCartItems)`. The top-stack margin and the cart mount both use it.
  - `topSlot` content renders only when `catalogTopSlotShown(...)`.
  - The `Cart` keeps `customerSlot={customerChip}` and `heldCount` / `onOpenHeld`. On sm+ the cart header's existing `Tersimpan (n)` (`Cart.tsx:200-203`) is the held-orders entry.
- Cart empty state (copy):
  - items area: `Belum ada barang` / `Pilih produk untuk mulai`.
  - Bayar: `<button type="button" disabled …>Bayar {formatRupiah(0)}</button>`, with the existing grey disabled styling. **No `aria-label`.**

- [ ] **Step 1: Write the failing tests.**
  - `cartColumn.test.ts`:
    - `cartColumnShown(true,0)` true, `(false,0)` false, `(false,2)` true.
    - `catalogTopSlotShown(false,0)` true, `(true,0)` false, `(false,1)` false.
  - Append to `Cart.layout.test.tsx` `empty cart keeps Bayar visible but disabled`:
    - Render `html({ cart: [], derived: { subtotal: 0, total: 0, discountAmount: 0, totalCartItems: 0 } })`.
    - The output contains `Bayar ${formatRupiah(0)}`, a `disabled=""` button, and `Belum ada barang`.
    - It does not contain `aria-label="Bayar"` or `Pilih produk</button>`.
  - Append `empty cart still offers held orders`: with `heldCount: 2` and an empty cart, the output contains `Tersimpan (2)`.

- [ ] **Step 2: Run, expect FAIL:** `corepack pnpm --filter @mandalika/pos exec vitest run src/cashier/cartColumn.test.ts src/cashier/Cart.layout.test.tsx`

- [ ] **Step 3: Implement**, then update the browser specs (viewport 1440 = wide):
  - `pos-scenarios.ts:637`: assert `getByRole('button', { name: 'Tersimpan (1)', exact: true })` count 1 ("the cart column keeps a button to the held order"). Add `assert(await page.getByRole('button', { name: /^Bayar Rp\s?0$/ }).isDisabled(), 'the empty cart shows a disabled Bayar Rp 0')`.
  - `pos-scenarios.ts:648`: the regex becomes `/^Tersimpan \(/`.
  - `pos-autopromo-scenarios.ts:36`: `getByRole('button', { name: /^Tersimpan \(/ }).click()`.
  - Grep `tests/browser` **and** `scripts/a24-browser`, `scripts/a26-browser`, `scripts/a31-browser` for any other `Pesanan tersimpan (`, `Pilih produk`, `Keranjang kosong` or `pos_productOrder` use. Also grep for non-exact Bayar queries (`name: 'Bayar'` without `exact`, `/Bayar/`, `hasText: 'Bayar'`, `getByText('Bayar')`): a plain-string name is a substring match and would now hit `Bayar Rp 0`. The planner found none on 2026-12-05; fix any hit in this commit. The menu row `Pesanan tersimpan 1` (line 642) is unchanged.

- [ ] **Step 4: Verify.**
  - `corepack pnpm --filter @mandalika/pos test`, `corepack pnpm exec tsc -p apps/pos/tsconfig.json`, then `corepack pnpm browser:ci`.
  - Expected: all pass, including the `name:'Bayar', exact:true` count-0 assertions (pos-scenarios 154, 508, 551, 636) and pos-qac / pos-glass geometry at `pos-a9` (1006×601, now with the cart column always present).
  - If a geometry assertion that assumes "cart closed" at a wide viewport fails, fix the assertion's premise (the column is now always there) in the same commit and say so in the report. Never weaken a stock/sale assertion.

- [ ] **Step 5: Commit**
```bash
git add apps/pos/src/hooks/useIsWide.ts apps/pos/src/cashier/cartColumn.ts apps/pos/src/cashier/cartColumn.test.ts apps/pos/src/cashier/CashierScreen.tsx apps/pos/src/cashier/Cart.tsx apps/pos/src/cashier/Cart.layout.test.tsx tests/browser/pos-scenarios.ts tests/browser/pos-autopromo-scenarios.ts
git commit -m "feat: cart column and Bayar always visible on tablet widths"
```

---

### Task 8: Backoffice layout editor state (pure)

**Files:**
- Create: `apps/backoffice/src/screens/settings/tataLetak/layoutEditor.ts`, `layoutEditor.test.ts`
- Create: `apps/backoffice/src/screens/settings/tataLetak/usePosLayouts.ts`

**Interfaces:**
- Consumes: `PosLayout`, `PosLayoutConfig`, `PosLayoutInput`, `PosLayoutAssignInput`, `Product`, `Category`, `Outlet`, `ApiError` from `@mandalika/api`; `api` from `apps/backoffice/src/api.ts`; `loadAllProducts` (`lib/loadAll.ts`; pages cap at 200).
- Produces (`layoutEditor.ts`):
```ts
export const QUICK_BUTTONS_MAX = 24
export const STANDAR_CONFIG: PosLayoutConfig            // the Standar defaults (Global Constraints)
export const VIRTUAL_STANDAR_KEY = 'standar-virtual'
export const STALE_LAYOUT_COPY = 'Tata letak ini sudah diubah di tempat lain. Muat ulang lalu ulangi.'
export const CATEGORY_ORDER_NOTE = 'Urutan ini menggantikan urutan di Produk › Kategori untuk outlet yang memakai tata letak ini; kategori yang tidak diatur mengikuti Produk › Kategori.'
export interface LayoutCatalog { categories: Category[]; products: Product[] }
export interface EditorState { layoutId: string | null; name: string; isDefault: boolean; version: number | null; config: PosLayoutConfig; dirty: boolean }
export type EditorAction =
  | { type: 'load'; layout: PosLayout } | { type: 'loadVirtualStandar' } | { type: 'newLayout'; name: string }
  | { type: 'duplicate'; name: string } | { type: 'rename'; name: string }
  | { type: 'setFontSize'; value: 'md' | 'lg' } | { type: 'setGridCols'; value: 2 | 3 | 4 | 6 }
  | { type: 'setShow'; field: 'showPrice' | 'showStock' | 'showVariants'; value: boolean }
  | { type: 'setCategoryOrder'; ids: string[] } | { type: 'toggleHidden'; id: string }
  | { type: 'addProduct'; id: string } | { type: 'removeProduct'; id: string } | { type: 'moveProduct'; from: number; to: number }
  | { type: 'addQuickButton'; variantId: string } | { type: 'removeQuickButton'; variantId: string } | { type: 'moveQuickButton'; from: number; to: number }
export function editorReducer(s: EditorState, a: EditorAction): EditorState
export function orderedCategories(categories: readonly Category[], order: readonly string[]): Category[]   // C-9 rule, same as the POS
export function quickCounter(n: number): string                     // `${n}/24`
export function toBody(s: EditorState, catalog: LayoutCatalog): PosLayoutInput   // drops unknown ids
export type SaveResult = { kind: 'ok'; layout: PosLayout } | { kind: 'invalid'; message: string } | { kind: 'stale' } | { kind: 'error'; message: string }
export interface LayoutApi { createPosLayout; updatePosLayout; deletePosLayout; assignPosLayout }   // the Api method types
export async function saveLayout(api: LayoutApi, s: EditorState, catalog: LayoutCatalog): Promise<SaveResult>
export const needsVirtualStandar: (layouts: readonly PosLayout[]) => boolean
export function standarOutletIds(layouts: readonly PosLayout[], outletIds: readonly string[]): string[]
export const inUseLayoutCopy: (n: number) => string   // `Tata letak masih dipakai di ${n} outlet. Pindahkan outletnya dulu.`
export function outletLayoutNames(layouts: readonly PosLayout[], outlets: readonly Outlet[]): Map<string, string>  // outletId -> layout name; unclaimed -> 'Standar'
```
- Produces (`usePosLayouts.ts`): `usePosLayouts(): { layouts: PosLayout[]; outlets: Outlet[]; catalog: LayoutCatalog; loaded: boolean; loadError: string | null; reload: () => Promise<PosLayout[] | null> }`. It mirrors `struk/useReceiptTemplates.ts`, loading `listPosLayouts`, `listOutlets`, `listCategories` and `loadAllProducts(api.listProducts)` in parallel.
- The product list is loaded **without** an `active` filter. `read/products_filtered.go:63` filters only when asked, so the default returns inactive products and every variant with its `isActive`. The catalog therefore covers paused products as well as live ones.
- Rules:
  - Every mutating action sets `dirty: true`; `load`, `loadVirtualStandar` and `newLayout` reset it to false.
  - `addQuickButton` is a no-op at 24 buttons or when the variant is already present.
  - `addProduct` is a no-op when the id is already listed.
  - `toBody`:
    - trims the name;
    - keeps only category ids present in `catalog.categories`, product ids in `catalog.products`, and quick buttons whose `variantId` is a `variant.id` of a catalog product. Only ids that no longer **exist** are dropped. A paused product (`isActive:false`) or variant keeps its slot and its button: the tablet hides it (P-3) and it returns when switched back on;
    - sends `version` on update and `isDefault: true` only when creating the virtual Standar.
  - `saveLayout` maps errors:
    - a 409 whose message equals `STALE_LAYOUT_COPY` → `stale`;
    - any other 409 or 422 → `invalid` with the server message;
    - anything else → `error`.

- [ ] **Step 1: Write the failing tests** `layoutEditor.test.ts`:
  - `virtual Standar starts clean with the Standar defaults`: `md`, `4`, `true/true/false`, empty lists, `dirty false`, `isDefault true`, `layoutId null`.
  - `quick buttons cap at 24 and refuse duplicates`: add 25 distinct → length 24. Add an existing one → unchanged. `quickCounter(24) === '24/24'`.
  - `moveQuickButton` and `moveProduct` reorder: `[a,b,c]` move 0→2 → `[b,c,a]`.
  - `toggleHidden` toggles: twice gives the original.
  - `orderedCategories`: listed first, then the input order; unknown ids are ignored.
  - `toBody drops ids that no longer exist`: a catalog without category `gone`, product `gone`, or a variant `vGone` → the body has none of them. The kept order is unchanged.
  - `toBody` sends `isDefault: true` only for an unsaved virtual Standar, and `version` only for a stored layout.
  - `saveLayout` uses a fake `LayoutApi`:
    - `create` is called when `layoutId === null`, otherwise `update(id, body)`.
    - An `ApiError(409, STALE_LAYOUT_COPY)` gives `{kind:'stale'}`.
    - `ApiError(422,'Maksimal 24 tombol cepat.')` gives `{kind:'invalid', message:'Maksimal 24 tombol cepat.'}`.
    - Construct `ApiError` the way `struk/StrukSection.test.tsx` does.
  - `standarOutletIds` returns the outlets no stored layout claims.
  - `toBody keeps paused products and variants`: a catalog product with `isActive:false`, and a variant with `isActive:false`, keep their productOrder slot and quick button.
  - `outletLayoutNames`:
    - Layouts `Ramai` (outletIds `[o1]`) and a saved default `Standar` (outletIds `[o2]`), with outlets `o1,o2,o3` → `o1→'Ramai'`, `o2→'Standar'`, `o3→'Standar'`.
    - With no saved default → `o2` and `o3` map to `'Standar'`.

- [ ] **Step 2: Run, expect FAIL:** `corepack pnpm --filter @mandalika/backoffice exec vitest run src/screens/settings/tataLetak/layoutEditor.test.ts`

- [ ] **Step 3: Implement** `layoutEditor.ts` and `usePosLayouts.ts`.

- [ ] **Step 4: Verify.** `corepack pnpm --filter @mandalika/backoffice exec vitest run src/screens/settings/tataLetak`, then `corepack pnpm exec tsc -p apps/backoffice/tsconfig.json`. Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add apps/backoffice/src/screens/settings/tataLetak
git commit -m "feat: Backoffice cashier layout editor state"
```

---

### Task 9: Backoffice "Tata Letak Kasir" tab (list, edit, assign)

**Files:**
- Create: `apps/backoffice/src/screens/settings/tataLetak/TataLetakSection.tsx` (container), `TataLetakView.tsx` (presentational), `QuickButtonPicker.tsx`, `TataLetakView.test.tsx`
- Modify: `apps/backoffice/src/lib/router/routes.ts:127-133` (`SETTINGS_TABS`: add `tab('tata-letak', 'tata-letak', 'Tata Letak Kasir')` right after `struk`)
- Modify: `apps/backoffice/src/screens/settings/settingsDiff.ts:12` (`TabId` gains `'tata-letak'`)
- Modify: `apps/backoffice/src/screens/SettingsScreen.tsx:114-121` (render `{section === 'tata-letak' && <TataLetakSection />}` after the Struk block)
- Modify: `apps/backoffice/src/screens/settings/struk/Dialogs.tsx`: optional `noun?: string` prop on `NameDialog` and `AssignOutletsDialog`, default `'template'`, used in the label `Nama ${noun}` and the two assign subtitles. Struk passes nothing, so its rendering is unchanged.
- Modify: `apps/backoffice/src/lib/router/routes.test.ts` (append one assertion)

**Interfaces:**
- Consumes (Task 8): `editorReducer`, `toBody`, `saveLayout`, `orderedCategories`, `quickCounter`, `QUICK_BUTTONS_MAX`, `CATEGORY_ORDER_NOTE`, `needsVirtualStandar`, `standarOutletIds`, `inUseLayoutCopy`, `VIRTUAL_STANDAR_KEY`, `usePosLayouts`. Also consumes `NameDialog` / `AssignOutletsDialog` with `noun="tata letak"`, `ConfirmDialog`, and `useUnsavedChanges`.
- Produces:
  - `export const TATA_LETAK_SCOPE = [routeById('settings')?.path ?? 'pengaturan', 'tata-letak'] as const`.
  - `TataLetakSection()` follows the flow of `struk/StrukSection.tsx`: open the saved Standar or the virtual one, guard leaving with unsaved edits, and run select / new / duplicate / rename / delete / assign / save with the same refusal handling.
  - `TataLetakView(props)` is pure. Its props are the state, the lists and the callbacks. It renders these sections, in order:
    1. A bar: layout select (the virtual Standar shown as `Standar`), `Dipakai di N outlet`, and the buttons Baru / Duplikat / Ganti nama / Hapus (disabled for Standar) / Atur outlet / Simpan.
    2. **Tampilan**: `Ukuran huruf` Sedang/Besar; `Kolom produk` 2/3/4/6 with the hint `Jumlah kolom di layar terlebar; layar lebih sempit memakai lebih sedikit.` (C-6); switches `Tampilkan harga`, `Tampilkan stok`, `Tampilkan varian`.
    3. **Kategori**: a drag list (mirror `struk/BlockList.tsx` dnd-kit usage) of `orderedCategories(...)`, each row with a `Sembunyikan` switch, and `CATEGORY_ORDER_NOTE` above it.
    4. **Urutan produk**: product search (name contains, case-insensitive). `Tambah` appends to the list. A drag list of placed products with remove buttons. Hint: `Produk yang tidak diatur tampil setelahnya, dengan urutan biasa.`
    5. **Outlet** (spec §5.2): the struk assign dialog shows no outlet's current layout (`struk/Dialogs.tsx:100-120`). Render a read-only list of every outlet with `Memakai: <name>` from `outletLayoutNames(...)`; unassigned outlets show `Standar`. The `Atur outlet` button sits beside it.
    6. **Tombol cepat**: the counter `quickCounter(n)` labelled `Tombol cepat`. `QuickButtonPicker` lets the user pick a product, then one of its sizes (only variants with an `id` and `isActive !== false`). `Tambah` is disabled when `n === QUICK_BUTTONS_MAX` or when that size is already a button. Inactive products are not offered either. Existing rows for paused products show a `Nonaktif` tag. Then a drag list with remove buttons, each row `Nama Produk · Ukuran`.
  - Light theme and Kertas & Emas tokens/components only (the same `ui/*` kit the Struk tab uses).

- [ ] **Step 1: Write the failing tests.**
  - `TataLetakView.test.tsx` (`renderToStaticMarkup`):
    - `shows the quick-button counter and blocks the 25th`: a state with 24 buttons → the output contains `24/24`, and the picker's `Tambah` button is `disabled`.
    - `explains the category order once`: the output contains `CATEGORY_ORDER_NOTE` exactly once.
    - `Standar cannot be deleted`: for the virtual Standar the `Hapus` button is disabled.
    - `offers only Sedang and Besar`: the output contains `Sedang` and `Besar` and not `Kecil`.
    - `shows which layout each outlet uses`: outlets `BSD` on `Ramai` and `LWB` unassigned → the output contains `Memakai: Ramai` and `Memakai: Standar`.
    - `picker offers only live sizes`: a product with sizes `M` (active) and `L` (`isActive:false`) → the size options contain `M` and not `L`.
  - `routes.test.ts`: `routeById('settings')!.tabs!.map((t) => t.label)` contains `'Tata Letak Kasir'` immediately after `'Struk'`.

- [ ] **Step 2: Run, expect FAIL:** `corepack pnpm --filter @mandalika/backoffice exec vitest run src/screens/settings/tataLetak src/lib/router/routes.test.ts`

- [ ] **Step 3: Implement** per Interfaces.

- [ ] **Step 4: Verify.** Expected: all pass, Struk tests unchanged.
  - `corepack pnpm --filter @mandalika/backoffice test`
  - `corepack pnpm exec tsc -p apps/backoffice/tsconfig.json`
  - `corepack pnpm --filter @mandalika/backoffice build`
  - `corepack pnpm browser:ci` (backoffice-settings / route scenarios stay green with the extra tab)

- [ ] **Step 5: Commit**
```bash
git add apps/backoffice/src/screens/settings/tataLetak apps/backoffice/src/lib/router/routes.ts apps/backoffice/src/lib/router/routes.test.ts apps/backoffice/src/screens/settings/settingsDiff.ts apps/backoffice/src/screens/SettingsScreen.tsx apps/backoffice/src/screens/settings/struk/Dialogs.tsx
git commit -m "feat: Backoffice Tata Letak Kasir tab"
```

---

## Final gate (before the whole-branch review)

- [ ] `corepack pnpm quality:ci` (tests, typecheck, builds, `gen:check`), `cd backend && go test ./... && go vet ./... && go run ./cmd/codegen -check`, the PLY + RT + GW Postgres gates, `corepack pnpm browser:ci`. All green.
- [ ] Confirm: `git diff origin/prod-hardening --stat -- scripts/lib/ota-journal-guard.sh packages/sync/src/journal*.ts packages/sync/src/outbox.ts packages/sync/src/outboxStore.ts packages/sync/src/storage.ts packages/sync/src/syncedRefunds.ts packages/sync/src/partialRefunds.ts apps/pos/src/bootStorage.ts apps/pos/src/terminalBinding.ts apps/pos/android packages/sync/src/engine.ts` is empty. `git diff origin/prod-hardening -- '**/package.json' pnpm-lock.yaml` is empty.

## Self-review notes (planner)

- **Spec coverage.**
  - L-1/L-5: Task 6. L-2/L-3: Tasks 2, 4, 8, 9. L-4: Tasks 5, 6. L-6/P-1: Task 7. L-7: nothing to build. L-8: Tasks 2-4. L-9: Tasks 1, 5, 9.
  - P-2: Global Constraints and Tasks 2, 8. P-3: Tasks 4, 5. P-4: Task 5. P-5: Task 3.
  - C-1: Tasks 5, 6. C-2: Task 6. C-3/C-9: Tasks 5, 8, 9. C-4: Tasks 1, 8. C-5: Tasks 5, 6. C-6: Tasks 6, 9. C-7: Tasks 2, 4. C-8: Task 6.
  - Release order, owner setup and OTA are out of scope (session-owned).
- **Order and dependencies.** Execute Tasks 1-9 in order. Tasks 8-9 (Backoffice) depend only on Tasks 1 and 3 and may run in parallel with the POS Tasks 5-7. Tasks 5-7 need Task 1's generated types and are otherwise independent of the backend.
