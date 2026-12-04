# Spin wheel promotion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `spin_wheel` promotion type. The cashier records one product prize per earned spin (spins = floor(bundles in the sale / Bundel per putaran), 0 below the minimum spend), at Rp 0, offline-capable. Prizes leave stock, get one `promo_reward_grants` row per unit, come back all-or-nothing with the sale's bundles on refund, and show as **Hadiah spin wheel** in Kartu Stok and Hadiah Promo.

**Architecture:** Migration 0115 adds the type, `promotions.spin_wheel_config` and `order_items.reward_promotion_id`. The server adds a fourth sale-path pass, `resolveSpinWheelLines`, after `resolveSetBundles`. It counts spins from the server's own bundle groups and checks the promo itself. Prize lines are forced to Rp 0 and grants are written. One `spin:<promo>:1` refund group replaces the bundles' `set:<n>` keys. The tablet reuses `BxgyRewardModal` and `planPromotionFulfillment`, with a spin branch (`picks <= due`, extra spins append) and a pure auto-open rule. Both engines price the promo at Rp 0.

**Tech Stack:** Go (chi, pgx), OpenAPI-first codegen (`go run ./cmd/codegen`, openapi-typescript into `packages/api`), PostgreSQL 18, React + Tailwind (Backoffice, POS), Vitest, Playwright (Chromium gate).

**Spec:** `docs/plans/2026-12-04-spin-wheel-spec.md` (APPROVED by the owner 2026-12-04). Every [OWNER]/[CLAUDE] item there is decided and is not reopened here.

## Global Constraints

- **Migration `0115_promo_spin_wheel.sql`.** Latest on the base (8861ea7f) is 0114. Re-check `origin/prod-hardening` right before merge and rename if it has moved. Start with `SET LOCAL lock_timeout = '5s';`. Additive only.
- **Type value and labels:** type `spin_wheel`, label `Spin Wheel`. Config `{ "bundlesPerSpin": 1..20 (default 2), "prizes": [ { "productId", "variantSize" } ] }` with at least 1 prize. A prize is always Rp 0. Minimum spend is the existing `promotions.min_purchase`.
- **Indonesian copy, verbatim:**
  - `Syarat spin wheel belum terpenuhi`
  - `Hadiah Spin Wheel · N putaran`
  - `Tanpa hadiah`
  - `Hadiah spin wheel`
  - `Bundel per putaran`
  - report filter `Semua / BXGY / Bundle / Spin Wheel`
- **No PIN anywhere.** Light "Kertas & Emas" theme only (tokens/components already in use; no dark theme).
- **Spin Wheel is always combinable:** the form hides "Bisa digabung" and saves `combinable=true`. Go and TS both treat `spin_wheel` as combinable whatever is stored.
- **No ERP contract change.** A prize goes out as a Rp 0 sale line through `LinePrice` (`backend/internal/integration/erp/payload.go:266-275`).
- **No ledger change for prizes:** no new line flag, no dedupe-key change, no new ledger kind. Kartu Stok labels prizes on the read side only.
- **POS ships by OTA only** (`make ota-release VERSION=x.y.z`), no APK, no native change.
- **Any `package.json` change ships with `pnpm-lock.yaml`.** None is expected.
- **Codegen gate:** adding a top-level test in `backend/internal/api` or `backend/internal/codegen` requires `scripts/ci/codegen_gate.py` CONTRACT/GUARD to list it. This plan adds none there; new tests go in `internal/service`, `internal/write`, `internal/read`, `internal/handlers`, `internal/integration/erp`.
- **OpenAPI and regeneration:**
  - Edit `backend/api/openapi.yaml` first.
  - Then run `cd backend && go run ./cmd/codegen` and `corepack pnpm --filter @mandalika/api gen`.
  - `go run ./cmd/codegen -check` and `corepack pnpm gen:check` must pass.
  - Nullable objects use the `allOf: [$ref] + nullable: true` pattern (as `bundleDiscountConfig`, `openapi.yaml:1754-1756`). A bare `$ref` drops the null.
- **Postgres tests:** new subtests run inside the existing BN gate (`TestBundlesPostgres`, port 26481; it already has the bundle fixture). Run: `python scripts/ci/postgres_gate.py --go-runner docker --only BN --output artifacts/postgres/bn.json`. No new gate.
- **Per-task gates:**
  - backend: `cd backend && go test ./... && go vet ./... && gofmt -l .` (prints nothing);
  - POS: `corepack pnpm --filter @mandalika/pos test`;
  - Backoffice: `corepack pnpm --filter @mandalika/backoffice test`;
  - types: `corepack pnpm typecheck:ci`;
  - browser: `corepack pnpm browser:ci`, run alone.
- **Files:** UTF-8 without BOM, LF. Check new files with `file <path>`.
- **Commits:** `git add` and `git commit` are separate steps. A hook blocks ` -n` in a commit command.
- **Old tablets:** create spin promos only after every tablet runs the new OTA (operating rule, see Release notes).

## Review Focus

1. **Offline prize from a switched-off spin promo is dropped** by the buy-X-get-Y resolver (`rewards.go:119-133`, `:158-167`). Stock and grants then drift. Task 3 `spin_offline_inactive_keeps_prize`, plus `spin_offline_zero_spins_keeps_prize` and `spin_offline_stripped_bundles_zero_spins`.
2. **A one-bundle refund leaves the other bundles or the prize behind;** bundle-only orders change; two spin promos split into two groups; Go and TS disagree. Task 4: shared fixture `testdata/spin_refund_groups_golden.json` read by both `TestRefundGroupsSpinGolden` and `saleLineData.spin.test.ts`, plus the BN subtest `spin_refund_all_or_nothing`.
3. **Spins counted from the tablet's claim instead of the server's groups,** or the prize keeps a client price online. Task 3 `spin_online_client_price_forced_zero`, `spin_online_too_many_prizes_422`, `spin_online_not_on_list_422`, `spin_online_below_min_422`.
4. **Auto-open loops or reopens after a close-without-picks; "Tanpa hadiah" is not remembered; lost bundles leave prizes in the cart.** Task 10 `spinAutoOpenTarget` table test; Task 9 `extra spins append`, `picks <= due`; Task 8 `invalidPhysicalPromotionIds spin`.
5. **Kartu Stok `opening + in - out = closing` breaks, or the Hadiah bucket double-counts,** with prize sale/refund/void rows. Hadiah Promo keeps counting a returned prize. Task 5 `spin_kartu_stok_equation`; Task 6 `spin_report_net_of_returns`.

## Rulings (Claude, 2026-12-04; owner can overrule)

| # | Ruling | Cost if wrong |
|---|---|---|
| R1 | `order_items.reward_promotion_id uuid NULL`, **no FK**, like `bundle_promotion_id` (`0090_order_item_bundles.sql:13`). Written only when a resolver confirmed the promotion row exists: a valid buy-X-get-Y line, a valid or offline-kept bundle line, any kept spin line. | A deleted promo leaves a dangling id; the read side LEFT JOINs. |
| R2 | Offline warning code `spin_wheel_invalid` (new `ViolationSpinWheelInvalid`). Online refusals keep `ViolationRewardInvalid`, which has an existing message. | A raw code in the order's warning tooltip (`Orders.tsx:297`), as today. |
| R3 | An offline-kept prize keeps its **client** price (never change a collected total). Its grant uses `RewardPrice` = client price, `RewardValue` = max(0, catalog full price − price). Catalog name and price are used when found, else the line's own name and price. | Value slightly off for a prize whose variant is gone. |
| R4 | Two spin promos in one sale each count **all** bundles independently. Their refund groups merge (union) into the smaller key. | Two campaigns give double prizes, as configured. |
| R5 | Spins below the recorded prize units: the whole spin promo and its prize lines are removed (as buy-X-get-Y, `promotionFulfillment.ts:143-146`); the prompt row then shows again. | The cashier re-picks instead of losing just the excess. |
| R6 (Q1) | Spin promos are direct only: `codeOnly` refused on save (`Spin Wheel tidak bisa hanya via kode`); the Backoffice code form does not offer spin promos as a link. | A code can't trigger a spin. |
| R7 (Q2) | Hadiah Promo nets returns only through `reward_promotion_id`; older orders count gross. | Old test data overstates returned prizes. |
| R8 | Kartu Stok identifies a prize row by joining `stock_movements.ref_line` (order item id for sale, refund and void rows; `ledger_hooks.go:35,114`, `void.go:455`) to the order item, then its promotion's type. No new movement column. | One indexed lookup per row in the summary. |
| R9 | A deleted spin promo behaves as today for buy-X-get-Y (offline line dropped). Rule: switch off, don't delete. A promo with grants cannot be deleted anyway (FK in `0039_promo_reward_grants.sql:5`). | Stock drift only if a grant-less promo is deleted while tablets are offline. |

---

### Task 1: Migration 0115 and the promo config end to end (write, read, OpenAPI, types) — **Opus review required**

**Files:**
- Create: `backend/internal/db/migrations/0115_promo_spin_wheel.sql`
- Modify: `backend/internal/write/promotion.go`:
  - `SpinWheelConfigInput`, `validateSpinWheel` near `:138-191`;
  - the `Promotion` struct `:195-223`;
  - `CreatePromotion` `:225-292` (validation plus INSERT `$24`);
  - `UpdatePromotion` `:294-365` (validation plus UPDATE `$25`);
  - `defaultBundleDiscountCombinable` `:173-179` becomes `defaultCombinable`.
- Modify: `backend/internal/read/promotions.go:25` (`'spinWheelConfig',spin_wheel_config`)
- Modify: `backend/api/openapi.yaml`:
  - type enums at `:1724` and `:3714`;
  - `Promotion.spinWheelConfig` after `:1756` and `PromotionInput.spinWheelConfig` after `:3746`;
  - new schemas `SpinWheelConfig`, `SpinWheelPrize`.
- Regenerate: `backend/internal/api/api.gen.go`, `packages/api/src/schema.d.ts`
- Test: `backend/internal/write/promotion_spin_wheel_test.go`; BN subtest `spin_promo_roundtrip` in a new `backend/internal/handlers/spin_wheel_integration_test.go` (`spinWheelSubtests`, called from `TestBundlesPostgres` like `bundleSaleSubtests`)

**Interfaces:**
- Produces (SQL):
  ```sql
  SET LOCAL lock_timeout = '5s';
  ALTER TABLE promotions DROP CONSTRAINT promotions_type_check;
  ALTER TABLE promotions ADD CONSTRAINT promotions_type_check
    CHECK (type IN ('percentage','fixed','bogo','buy_x_get_y','tiered','bundle','bundle_discount','spin_wheel'));
  ALTER TABLE promotions ADD COLUMN spin_wheel_config jsonb;
  ALTER TABLE order_items ADD COLUMN reward_promotion_id uuid;   -- R1: no FK
  ```
- Produces (Go):
  ```go
  type SpinWheelPrizeInput struct { ProductID string `json:"productId"`; VariantSize string `json:"variantSize"` }
  type SpinWheelConfigInput struct { BundlesPerSpin int `json:"bundlesPerSpin"`; Prizes []SpinWheelPrizeInput `json:"prizes"` }
  func validateSpinWheel(p Promotion) error
  func defaultCombinable(p Promotion) Promotion // bundle_discount: nil -> true (unchanged); spin_wheel: always true
  ```
  `validateSpinWheel` messages (all `apperr.Rejected`), in this order:
  - nil config → `Spin Wheel butuh pengaturan hadiah`;
  - `BundlesPerSpin` outside 1..20 → `Bundel per putaran harus 1–20`;
  - no prizes → `Spin Wheel butuh minimal 1 hadiah`;
  - blank productId or variantSize → `Hadiah harus produk dan ukuran`;
  - duplicate (productId, variantSize) → `Hadiah spin wheel duplikat`;
  - `CodeOnly` → `Spin Wheel tidak bisa hanya via kode`.

  Like buy-X-get-Y, it runs whether the promo is active or not. `spin_wheel_config` is written only when `Type == "spin_wheel"`, else NULL (same shape as `bundleDiscount` at `:273-277`).
- Produces (API):
  - `SpinWheelPrize {productId string, variantSize string}`, both required;
  - `SpinWheelConfig {bundlesPerSpin integer minimum 1 maximum 20, prizes array minItems 1 of SpinWheelPrize}`, both required;
  - `spinWheelConfig: allOf:[$ref SpinWheelConfig], nullable: true` on `Promotion` and `PromotionInput`.

- [ ] **Step 1: Failing tests.**
  - `TestValidateSpinWheel` (table): `{2, [P1/30ml]}` ok; `{0,…}` and `{21,…}` give the range message; `{2, []}` gives the minimum message; `{2, [P1/30ml, P1/30ml]}` gives duplicate; `{2, [P1/""]}` gives product-and-size; `CodeOnly:true` gives the code-only message.
  - `TestDefaultCombinableSpinWheel`: spin_wheel with `Combinable:&false` ends `true`; spin_wheel with nil ends `true`; bundle_discount with `&false` stays `false`.
  - BN `spin_promo_roundtrip`:
    - `CreatePromotion{Type:"spin_wheel", MinPurchase:&500000, SpinWheelConfig:{2,[P1/30ml,P2/50ml]}, Combinable:&false}`;
    - `read.Promotions` returns `type:"spin_wheel"`, `combinable:true`, `spinWheelConfig.bundlesPerSpin == 2`, two prizes in order, `minPurchase == 500000`;
    - `UpdatePromotion` with `isActive:false` and the same body keeps the config;
    - `UPDATE promotions SET type='nope'` → SQLSTATE 23514;
    - `order_items.reward_promotion_id` exists and is nullable (`information_schema.columns`).
- [ ] **Step 2: Run, expect FAIL.** `cd backend && go test ./internal/write/ -run 'SpinWheel|DefaultCombinable'`; BN gate.
- [ ] **Step 3: Implement** the migration, write, read, OpenAPI, then regenerate both.
- [ ] **Step 4: Run, expect PASS.** Full backend gate, BN gate, `go run ./cmd/codegen -check`, `corepack pnpm gen:check`, `corepack pnpm typecheck:ci`. Typecheck may fail on exhaustive `Promotion['type']` maps; fix only those maps (add the `spin_wheel` key), no behaviour.
- [ ] **Step 5: Commit.** `git commit -m "feat(promotions): spin_wheel type and config (migration 0115)"`

### Task 2: Go spin counter, kind, always-combinable, shared spins fixture — **Opus review required**

**Files:**
- Create: `backend/internal/service/spinwheel.go`; `backend/internal/service/spinwheel_test.go`; `backend/internal/service/testdata/spin_wheel_spins_golden.json`
- Modify: `backend/internal/service/pricing.go`:
  - const `DiscountSpinWheel` beside `:79-83`;
  - explicit early `return 0` in `calcPromotionDiscount` beside the bundle_discount return `:547-550`;
  - `PromoSpec.SpinWheel` field `:346-357`.
- Modify: `backend/internal/service/promo_resolve.go`:
  - `parseSpinWheelConfig` beside `:97-106`;
  - `loadPromoSpec` SELECT `spin_wheel_config` `:119-130`, parse `:159-165`;
  - return `effectiveCombinable(spec.Kind, row.Combinable)` at `:173`.
- Modify: `backend/internal/service/combinability_golden_test.go` (map `source:"spin_wheel"` to `effectiveCombinable(DiscountSpinWheel, c)`, count 6 → 8); `backend/internal/service/testdata/combinability_golden.json` (+2 vectors)

**Interfaces:**
- Produces (Go):
  ```go
  const DiscountSpinWheel DiscountKind = "spin_wheel"
  type SpinWheelPrize struct { ProductID string `json:"productId"`; VariantSize string `json:"variantSize"` }
  type SpinWheelConfig struct { BundlesPerSpin int `json:"bundlesPerSpin"`; Prizes []SpinWheelPrize `json:"prizes"` }
  func parseSpinWheelConfig(raw []byte) (*SpinWheelConfig, error)              // nil/"null" -> (nil, nil)
  func countSaleBundles(items []OrderItem) int                                  // distinct BundleGroup>0 on !IsReward lines
  func spinWheelSpins(cfg *SpinWheelConfig, minPurchase *float64, subtotal float64, bundles int) int
  // 0 when cfg nil or BundlesPerSpin<1; 0 when minPurchase!=nil && *minPurchase>0 && subtotal < *minPurchase; else bundles/BundlesPerSpin
  func spinPrizeAllowed(cfg *SpinWheelConfig, productID, size string) bool       // exact (productId, variantSize)
  func effectiveCombinable(kind DiscountKind, stored bool) bool                   // stored || kind == DiscountSpinWheel
  ```
- Produces (fixture, also read by POS in Task 8): `[{ "name", "bundlesPerSpin", "minPurchase": number|null, "subtotal", "lines": [{"bundleGroup": int|null, "isReward": bool}], "spins" }]`. The 10 vectors:
  1. no bundles → 0
  2. 1 bundle, N 2 → 0
  3. 2 bundles (6 pieces, groups 1,2), N 2 → 1
  4. 5 bundles, N 2 → 2
  5. 3 bundles, N 1 → 3
  6. 4 bundles, min 1 000 000, subtotal 900 000 → 0
  7. same with subtotal 1 000 000 → 2
  8. 2 bundles + 3 loose lines + 1 reward line → 1
  9. bundlesPerSpin 0 → 0
  10. minPurchase 0 with subtotal 0 and 2 bundles, N 2 → 1
- Combinability vectors: `Spin Wheel stored exclusive + combinable promotion stack` (`spin_wheel` false, `promotion` true → allowed true); `Spin Wheel + exclusive promotion is refused` (`spin_wheel` false, `promotion` false → allowed false).

- [ ] **Step 1: Failing tests.**
  - `TestSpinWheelSpinsGolden` reads the fixture and builds `OrderItem{BundleGroup, IsReward}`; it expects exactly 10 cases.
  - `TestCountSaleBundlesDistinctGroups`.
  - `TestSpinPrizeAllowedExactVariant`: `P1/30ml` on list → true; `P1/50ml` → false; whole-product `P1` with size `""` → false.
  - `TestEffectiveCombinable`.
  - `TestCombinabilityGolden` with 8 cases.
- [ ] **Step 2: Pin test (expected PASS on today's code):** `TestCalcPromotionDiscountSpinWheelIsZero`. `PromoSpec{Kind:"spin_wheel", Value:50}` on a 100 000 cart gives `PromoDiscount == 0`. The current fall-through already returns 0 (`pricing.go:597-607`). The explicit return guards a future value field.
- [ ] **Step 3: Run, expect FAIL** (the new symbols are undefined). `cd backend && go test ./internal/service/ -run 'SpinWheel|CountSaleBundles|EffectiveCombinable|CombinabilityGolden'`
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run, expect PASS** (full backend gate).
- [ ] **Step 6: Commit.** `git commit -m "feat(promotions): spin count, Rp0 pricing and always-combinable rule"`

### Task 3: Server sale path for prize lines — **Opus review required**

**Files:**
- Modify: `backend/internal/service/order.go`:
  - `OrderItem` server-internal fields `:78-83` (`spinPrize bool`, `rewardPromoOK bool`);
  - the pre-pass call before `resolveRewardLines` `:446`;
  - the new pass after `resolveSetBundles` `:478-489`, before `rewardGrants = append(...)` `:490`;
  - INSERT `:812-821` gains `reward_promotion_id` `$19`.
- Modify: `backend/internal/service/rewards.go`:
  - `resolveRewardLines` skips `it.spinPrize` lines at the top of the loop `:110-114`;
  - sets `it.rewardPromoOK = true` where a line is honoured `:170-175`;
  - `resolveBundleLines` sets it on found bundle lines (valid `:308`, offline-kept `:281-290`).
- Modify: `backend/internal/service/spinwheel.go` (the resolver), `backend/internal/service/promo_validate.go:24-37` (`ViolationSpinWheelInvalid`)
- Test: `backend/internal/service/spinwheel_resolve_test.go` (pure parts); BN subtests in `spin_wheel_integration_test.go`

**Interfaces:**
- Produces (Go):
  ```go
  const ViolationSpinWheelInvalid PromoViolation = "spin_wheel_invalid"
  // markSpinWheelLines sets it.spinPrize on every IsReward line whose RewardPromotionID names a promotions row of type
  // spin_wheel, active or not (Review Focus 1). One query: SELECT id::text FROM promotions WHERE id::text = ANY($1) AND type='spin_wheel'
  // (text compare: a malformed client id must not raise 22P02).
  func markSpinWheelLines(ctx context.Context, tx pgx.Tx, items []OrderItem) error
  // resolveSpinWheelLines validates spin prize lines AFTER resolveSetBundles (it counts the groups that step kept).
  func (s *OrderService) resolveSpinWheelLines(ctx context.Context, tx pgx.Tx, in *CreateOrderInput, ec PromoEvalContext) ([]write.RewardGrantRow, string, error)
  func (it OrderItem) rewardPromotionColumn() any // nullStr(RewardPromotionID) when IsReward && (spinPrize || rewardPromoOK), else nil
  ```
- **Resolver rules**, per spin promo id among `spinPrize` lines:
  - Load with `loadPromoSpec(ctx, tx, id, ec)` (the real context, not empty). Missing, inactive, any violation, or a nil config gives `spins = 0`.
  - Otherwise `spins = spinWheelSpins(spec.SpinWheel, nil, 0, countSaleBundles(in.Items))`. The minimum spend is already in the violations, computed on the same `promoSubtotal` (`order.go:391-402`).
  - A line is valid when `spinPrizeAllowed`, `loadRewardCatalog` finds the variant (`rewards.go:36-52`), and `honoured + qty <= spins`.
  - Valid line: `Price = 0`, `Subtotal = 0`, `group = &refundGroupInfo{kind: "spin", promoID: id}`, and one grant per unit with `{FullPrice: cat.fullPrice, RewardPrice: 0, RewardValue: cat.fullPrice}`.
  - Invalid and online: `&ErrDiscountRejected{Violations: []PromoViolation{ViolationRewardInvalid}}`.
  - Invalid and offline: keep the line at its client price, set `group` (so it refunds with the bundles), write grants per R3, warn `ViolationSpinWheelInvalid`.
  - "Tanpa hadiah" leaves no line, so there is nothing to do.
- **Wiring in `createOrderCore`:** the warn reason joins `discountWarnReason` exactly like `setBundleWarn` (`:482-489`); the grants are appended to `rewardGrants` before `:490`.

- [ ] **Step 1: Failing tests.** BN fixture: Champ bundles as in `bundleSaleSubtests`; spin promo S `{N 2, prizes [P1/30ml]}`; P1/30ml outlet stock 5. Every subtest sets its own stock first. Subtests:
  - `spin_online_ok`: 2 bundles + prize qty 1, price 0. Expect 201; prize `order_items.price == 0`, `subtotal == 0`, `reward_promotion_id == S`; 1 grant with `reward_price 0` and `reward_value` = the P1/30ml variant price; P1/30ml stock 5 → 4; `orders.discount_warning == false`.
  - `spin_online_client_price_forced_zero`: the prize sent at price 5000. The stored line is 0 and `orders.total` equals the same sale without the prize.
  - `spin_online_too_many_prizes_422`: 2 bundles and prize qty 2 → 422 with `reward_invalid`; no order row, no grant, stock unchanged.
  - `spin_online_not_on_list_422`: prize P2/50ml → 422.
  - `spin_online_below_min_422`: S with min 10 000 000, promo not in `promotionIds` → 422 `reward_invalid`.
  - `spin_offline_zero_spins_keeps_prize`: 1 bundle and the prize, sent through `/sync/batch`. Expect: the sale is stored, the line is kept, 1 grant, stock −1, `discount_warning_reason LIKE '%spin_wheel_invalid%'`.
  - `spin_offline_inactive_keeps_prize`: `UPDATE promotions SET is_active=false` on S, then the same offline sale with 2 bundles → kept, grant, warning (today: dropped).
  - `spin_offline_stripped_bundles_zero_spins`: an offline sale with malformed bundle fields (as in `setbundle_resolve.go:171-180`) → bundles stripped, prize kept and flagged.
  - `bxgy_line_stores_reward_promotion_id`: an existing buy-X-get-Y prize sale has `reward_promotion_id` set.
  - Pure test `TestRewardPromotionColumn` (table over spinPrize / rewardPromoOK / IsReward).
- [ ] **Step 2: Run, expect FAIL** (BN gate).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS:** BN gate and the full backend gate. Reviewer check: BXGY-only and bundle-only orders give the same totals, grants and refund groups as before (now that `reward_promotion_id` is written on their lines). Then, one at a time, the gates touching the sale path, unchanged: `--only BN`, plus whichever `GATES` entries name `TestPromoAutoApplyPostgres` / `TestPromoLinkedParityPostgres` / refund lines. List them with `grep -n Promo scripts/ci/postgres_gate.py`.
- [ ] **Step 5: Commit.** `git commit -m "feat(sales): validate spin wheel prize lines server-side"`

### Task 4: Refund groups (Go and TS twin) — **Opus review required**

**Files:**
- Modify: `backend/internal/service/allocate.go`:
  - `refundGroupInfo.kind` comment `:361` adds `"spin"`;
  - `refundGroups` `:380-455`;
  - `paidLineInGroup` `:457-472`.
- Modify: `apps/pos/src/cashier/saleLineData.ts:90-148` (`GroupInfo.kind`, `refundGroups`, `paidLineInGroup`)
- Create: `backend/internal/service/testdata/spin_refund_groups_golden.json`; `apps/pos/src/cashier/saleLineData.spin.test.ts`
- Test: `backend/internal/service/allocate_test.go` (`TestRefundGroupsSpinGolden`); BN subtest `spin_refund_all_or_nothing`

**Interfaces:**
- **Rule (both sides):** a spin group's paid members are **every bundle line** (`BundleGroup > 0` / `bundleGroup != null`) and nothing else.
  - In the matching loop (Go `:421-433`), a bundle line matches only `spin` groups and a non-bundle line never matches a `spin` group.
  - A matched bundle line takes `keyOf(...)`, replacing its `set:<n>`. An unmatched bundle line keeps `set:<n>`.
  - Union-find merges two spin promos into one key (R4).
  - TS: `cart.forEach` at `:139-146` drops the `it.bundleGroup == null` guard for spin matches only.
  - TS group discovery `:113-120` accepts `promo.type === 'spin_wheel'` with kind `'spin'`.
- Produces (fixture): `[{ "name", "promos": [{"id","type"}], "lines": [{"productId","variantSize","bundleGroup":int|null,"isReward":bool,"rewardPromotionId":string|null}], "groups": [string|null] }]`. The 5 vectors:
  1. 3 bundles + 1 prize of S: all 10 lines `spin:S:1`.
  2. Bundles only: `set:1`, `set:2` unchanged.
  3. Two spin promos S1 < S2 with a prize each: all lines `spin:S1:1`.
  4. Spin + buy-X-get-Y on loose lines: the buy-X-get-Y group stays separate.
  5. A spin prize with no bundles (offline-kept): the prize alone `spin:S:1`.

- [ ] **Step 1: Failing tests.**
  - Go `TestRefundGroupsSpinGolden` builds `OrderItem` with `group` set on prizes, as the resolver does.
  - TS `saleLineData.spin.test.ts` reads the same file (path as `combinabilityParity.test.ts`) and calls `refundGroups(cart, promoById)`.
  - BN `spin_refund_all_or_nothing`, on the `spin_online_ok` shape plus a third bundle:
    - refunding one bundle's three pieces → `ErrRefundGroupSplit`;
    - refunding the prize alone → same;
    - refunding all ten lines → ok, P1/30ml stock back +1 (refund movement), grant rows unchanged (count 1).
- [ ] **Step 2: Run, expect FAIL** (Go test, `corepack pnpm --filter @mandalika/pos test -- saleLineData`, BN).
- [ ] **Step 3: Implement** both twins.
- [ ] **Step 4: Run, expect PASS.** Existing `TestRefundGroupsSetBundles` / `TestPlanRefundSetBundleWholeOnly` (`setbundle_promo_test.go:62-87`) unchanged.
- [ ] **Step 5: Commit.** `git commit -m "feat(refunds): spin wheel group returns all bundles and prizes together"`

### Task 5: Kartu Stok read side — **Opus review required**

**Files:**
- Modify: `backend/internal/read/movements.go`:
  - add a `spinPrizeSQL` constant;
  - the chip filter `:108-113` uses the widened Hadiah predicate;
  - `movementSelect` `:122` adds a column `isSpinPrize` after the giveaway column (`isGiveaway` stays giveaway-key only);
  - `movementSummaryCTE` `:309` `giveaway` uses the widened predicate.
- Modify: the `StockMovement` Go row struct and scan in the same file
- Modify: `backend/api/openapi.yaml` (`StockMovement.isSpinPrize` beside `isGiveaway` at `:4077`); regenerate
- Modify: `apps/backoffice/src/screens/inventory/StockCard.tsx:399`; `apps/backoffice/src/lib/labels/ledger.ts:25` (hint `Barang hadiah per penjualan dan hadiah spin wheel`)
- Test: BN subtest `spin_kartu_stok_equation`; `apps/backoffice/src/screens/inventory/StockCard.test.tsx` (or the existing StockCard test file)

**Interfaces:**
- Produces (SQL fragment). No `%` inside, because it is spliced into a `fmt.Sprintf` template at `:309`. A CASE guards the uuid cast so other kinds' `ref_line` never reaches `::uuid`:
  ```go
  const spinPrizeSQL = `EXISTS (SELECT 1 FROM order_items oi JOIN promotions pr ON pr.id = oi.reward_promotion_id
    WHERE pr.type = 'spin_wheel' AND oi.id = CASE WHEN m.kind IN ('sale','refund','void')
      AND m.ref_line ~ '^[0-9a-fA-F-]{36}$' THEN m.ref_line::uuid END)`
  ```
  Hadiah predicate = `(<existing giveaway LIKEs> OR ` + spinPrizeSQL + `)`. `ledger.BucketOf` is unchanged: it already sends `Giveaway` rows to Hadiah whatever the kind (`ledger/bucket.go:59-61`).
- Produces (API): `isSpinPrize: { type: boolean, description: "Derived: the row is a spin wheel prize unit (sale, refund or void of an order line whose reward promotion is spin_wheel). Never sent to the ERP." }`.
- Produces (UI): `m.isSpinPrize ? <StatusBadge tone="reward" label="Hadiah spin wheel" /> : m.isGiveaway && <StatusBadge … label="Hadiah" />`.

- [ ] **Step 1: Failing tests.** BN `spin_kartu_stok_equation`: after a spin sale and its full refund (Task 4 shape), for P1/30ml at the outlet:
  - two rows `isSpinPrize == true` (sale −1, refund +1); bundle pieces `false`;
  - the summary row has Hadiah `0` (−1 + 1), Penjualan excluding the prize, and `opening + in − out == closing`;
  - the Hadiah chip filter (`Giveaway=&true`) returns both prize rows; `Giveaway=&false` excludes them;
  - Vitest: a movement with `isSpinPrize` renders `Hadiah spin wheel`, never `Hadiah` alone.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** and regenerate.
- [ ] **Step 4: Run, expect PASS.** Time the Pergerakan summary for one outlet over a month on the local DB before and after (report-SQL speed lesson). Note both timings in the commit body; an increase over 30% goes to the reviewer.
- [ ] **Step 5: Commit.** `git commit -m "feat(inventory): Kartu Stok labels spin wheel prizes (Hadiah)"`

### Task 6: Hadiah Promo report — type, filter, net of returns — **Opus review required**

**Files:**
- Modify: `backend/internal/read/promo_reports.go:34-117` (`GrantReportFilters.PromotionType`; one shared net CTE; placeholders `$6` type, `$7` limit, `$8` offset)
- Modify: `backend/internal/handlers/handlers.go:546-570` (read `promotionType`; `""|buy_x_get_y|bundle|spin_wheel`, else 400 `promotionType tidak dikenal`; `scope(r)` stays exactly as `:552-556`)
- Modify: `backend/api/openapi.yaml`:
  - `/api/v1/promo-reward-grants` parameter `promotionType` (enum) at `:5999-6004`;
  - `promotionType: string` on `PromoRewardGrantGroup` `:1359-1372` and `PromoGrantBreakdown` `:1373-1382`;
  - then regenerate.
- Modify: `apps/backoffice/src/screens/reports/PromoGrantsTab.tsx`: a `Jenis` FilterBar.Select (URL key `jenis`) beside `:117-128`; a `Jenis` column with the `PROMOTION_TYPE` label; Per Promosi rows `:93-97` show the type.
- Test: BN subtest `spin_report_net_of_returns`; `apps/backoffice/src/screens/reports/PromoGrantsTab.test.tsx`

**Interfaces:**
- Produces (SQL shape; every query of the function reads it):
  ```sql
  WITH gg AS (SELECT g.order_id, g.promotion_id, p.name AS promotion_name, p.type AS promotion_type, g.product_id,
                     g.product_name, g.variant_size, o.order_number, o.created_at, COUNT(*) AS gross,
                     SUM(g.reward_value) AS value, MAX(g.full_price) AS full_price
              FROM promo_reward_grants g
              JOIN orders o ON o.id = g.order_id AND o.status IN ('completed','partially_refunded')
              JOIN promotions p ON p.id = g.promotion_id
              WHERE <existing $1..$5> AND ($6 = '' OR p.type = $6)
              GROUP BY 1,2,3,4,5,6,7,8,9),
  ret AS (SELECT oi.order_id, oi.reward_promotion_id, oi.product_id, oi.variant_size, SUM(ri.quantity) AS returned
          FROM order_refund_items ri JOIN order_items oi ON oi.id = ri.order_item_id
          WHERE oi.reward_promotion_id IS NOT NULL GROUP BY 1,2,3,4),
  net AS (SELECT gg.*, gg.gross - LEAST(gg.gross, COALESCE(ret.returned,0)) AS units,
                 round(gg.value * (gg.gross - LEAST(gg.gross, COALESCE(ret.returned,0))) / gg.gross, 2) AS net_value
          FROM gg LEFT JOIN ret ON ret.order_id=gg.order_id AND ret.reward_promotion_id=gg.promotion_id
                               AND ret.product_id=gg.product_id AND ret.variant_size=gg.variant_size)
  SELECT … FROM net WHERE units > 0 …
  ```
  - `totalItems` = SUM(units); `totalValue` = SUM(net_value); `totalOrders` = COUNT(DISTINCT order_id).
  - Breakdowns and the page are grouped from `net`.
  - Fully refunded and voided orders stay out through the status filter (unchanged).
  - Older rows (R7) have no `ret` match and count gross.
- Produces (UI): options `Semua` (''), `BXGY` (buy_x_get_y), `Bundle` (bundle), `Spin Wheel` (spin_wheel).

- [ ] **Step 1: Failing tests.** BN `spin_report_net_of_returns`:
  - Order A has 2 prizes of S on one line (4 bundles, N 2) and one buy-X-get-Y prize. Order B has 1 prize of S.
  - Refund A's spin group entirely, so A becomes `refunded` and drops out.
  - A third order C has 2 S prizes plus a separate partial refund of 1 buy-X-get-Y prize unit on a buy-X-get-Y order D (qty 2 prize line).
  - Expect: S `totalItems` = B 1 + C 2 = 3; D's row quantity 1 and value halved; `promotionType=spin_wheel` gives only S rows; `promotionType=nope` gives 400; an admin with `?outletId=` and a cashier at another outlet get the same scoping as before (copy the assertions of `business_date_integration_test.go`).
  - Vitest: selecting `Spin Wheel` calls `listPromoRewardGrants` with `promotionType: 'spin_wheel'`; the `Jenis` column shows `Spin Wheel`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** and regenerate.
- [ ] **Step 4: Run, expect PASS** (BN gate, backend gate, Backoffice tests, typecheck).
- [ ] **Step 5: Commit.** `git commit -m "feat(reports): Hadiah Promo by promo type, net of returned prizes"`

### Task 7: ERP and Backoffice void-replace pins (no production code expected) — **Opus review required**

**Files:**
- Test: `backend/internal/integration/erp/payload_test.go` (beside `:262-298`); `backend/internal/service/void_replace_promos_test.go`

- [ ] **Step 1: Pin tests (expected PASS).**
  - `TestBuildDocumentSpinPrizeLineIsZeroPricedWithoutFlag`: a `sale` movement with `DedupeKey "sale:<item>"`, `RefLine <item>`, and `OrderInfo.LinePrice{<item>: 0}` gives a document line price 0 and no flags (exactly the `giveaway` test's assertions, minus the key).
  - `TestMarkRewardLinesIgnoresSpinGroup`: lines grouped `spin:S:1` with a grant of S leave `IsReward` false and return the grant in `unrecovered`.
  - `TestPromoRewardsHoldFalseForSpin` (pure part, via a fake spec kind): `spin_wheel` is not buy-X-get-Y or bundle, so it is broken.

  These pin that a Backoffice replacement turns a prize into a plain Rp 0 line flagged `promo_not_reproduced`. Backoffice refuses bundle orders anyway (`void_replace.go:339-341`).
- [ ] **Step 2: Run, expect PASS.** If either fails, stop and report; do not change engine code to pass.
- [ ] **Step 3: Commit.** `git commit -m "test: pin ERP Rp0 spin prize line and Backoffice void-replace fallback"`

### Task 8: POS engine (pricing pin, spins twin, combinable, gate, guards) — **Opus review required**

**Files:**
- Create: `apps/pos/src/cashier/spinWheel.ts`; `apps/pos/src/cashier/spinWheel.test.ts`
- Modify:
  - `apps/pos/src/cashier/pricing.ts:277`: `if (promo.type === 'spin_wheel') return 0` beside bundle_discount;
  - `apps/pos/src/cashier/promoEligibility.ts:9-55`: `'spin'` precondition, label, `isEffectivelyCombinable`;
  - `apps/pos/src/cashier/state/cashierReducer.ts:200-204`, `:606-609`;
  - `apps/pos/src/cashier/promotionFulfillment.ts:37-38`, `:134-150` (`invalidPhysicalPromotionIds`);
  - `apps/pos/src/cashier/confirmGuard.ts:48-63`, `:126-132`;
  - `apps/pos/src/cashier/autoPromos.ts:294`, `:319-320`.
- Modify: `apps/pos/src/cashier/combinabilityParity.test.ts` (`Item.source` adds `'spin_wheel'`; count 8)

**Interfaces:**
- Produces (TS):
  ```ts
  export function countSaleBundles(cart: readonly CartItem[]): number            // distinct bundleGroup != null on !isReward lines
  export function spinWheelBundleSpins(promo: Pick<Promotion, 'spinWheelConfig'>, cart: readonly CartItem[]): number
  export function spinWheelSpins(promo: Pick<Promotion, 'spinWheelConfig' | 'minPurchase'>, cart: readonly CartItem[], subtotal: number): number
  export function spinWheelOptions(promo: Pick<Promotion, 'spinWheelConfig'>, products: readonly Product[]): BXGYRewardOption[] // net 0, missing/inactive variants skipped, list order
  export function spinPrizeUnits(cart: readonly CartItem[], promoId: string): number
  export const isEffectivelyCombinable = (p: Pick<Promotion, 'type' | 'combinable'>): boolean => p.type === 'spin_wheel' || p.combinable === true
  ```
- `unmetCartPrecondition`: `spin_wheel` → `spinWheelBundleSpins(promo, candidateCart) < 1 ? 'spin' : null`. The minimum spend stays in `validatePromo` gating, which shows the minimum-spend hint. `unmetPreconditionLabel('spin')` = `Syarat spin wheel belum terpenuhi`.
- `invalidPhysicalPromotionIds`: a spin promo is invalid when `spinWheelSpins(...) < 1` (subtotal = cart subtotal) and it has prize units, or when units > spins (R5).
- `findInvalidPromos`: same condition gives reason `syarat spin wheel belum terpenuhi`, `stripRewards: true`.
- **Every combinable read** listed above uses `isEffectivelyCombinable` for promotions. Codes keep `c.combinable`.

- [ ] **Step 1: Failing tests.**
  - `spinWheel.test.ts` reads `backend/internal/service/testdata/spin_wheel_spins_golden.json`, expects 10 cases, and `spinWheelSpins` matches every `spins`.
  - `spinWheelOptions` skips an inactive variant.
  - `isEffectivelyCombinable({type:'spin_wheel', combinable:false})` is true.
  - The reducer `APPLY_PROMOTION` of a spin with stored `combinable:false` after a combinable percentage promo keeps both.
  - `invalidPhysicalPromotionIds` flags a spin with 2 prize units and 1 spin.
  - `findInvalidPromos` drops a spin with prizes when bundles fell to 1 (N 2).
  - Combinability parity has 8 cases.
- [ ] **Step 2: Pin (expected PASS):** `calcPromoDiscount({type:'spin_wheel', value:50, …}, cart, 100000) === 0`.
- [ ] **Step 3: Run, expect FAIL.** `corepack pnpm --filter @mandalika/pos test -- spinWheel combinabilityParity confirmGuard promotionFulfillment`
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run, expect PASS**, plus `promoParity.test.ts` unchanged (26) and typecheck.
- [ ] **Step 6: Commit.** `git commit -m "feat(pos): spin wheel counting, gate and always-combinable rule"`

### Task 9: POS picker, fulfilment, restore, refund label — **Opus review required**

**Files:**
- Modify:
  - `apps/pos/src/cashier/promotionFulfillment.ts:16-22` (plan variant), `:61-130` (spin branch before the toggle at `:66`);
  - `apps/pos/src/cashier/state/cashierReducer.ts`: `CashierState` `:55-60` `spinAnswered: Record<string, number>`, initial `:181`, `CART_CLEAR` `:497`;
  - `apps/pos/src/cashier/promotionEffects.ts:10-20` (clear `spinAnswered[id]`);
  - `apps/pos/src/cashier/BxgyRewardModal.tsx:35-62`;
  - `apps/pos/src/cashier/AdjustmentDrawer.tsx` (pass `spin` to the modal);
  - `apps/pos/src/cashier/heldRestore.ts:113-115`;
  - `apps/pos/src/cashier/void/voidReplacement.ts:46-49`;
  - `apps/pos/src/cashier/RefundDialog.tsx:122`;
  - `apps/pos/src/cashier/PromoPanel.tsx:47-79` (rule label).
- Test: `promotionFulfillment.test.ts`, `BxgyRewardModal.test.tsx`, `heldRestore.test.ts`, `void/voidReplacement.test.ts`

**Interfaces:**
- Produces (TS):
  ```ts
  | { kind: 'bxgy-picker'; owner; promo; options: BXGYRewardOption[]; due: number; spin?: { spins: number; answered: number } }
  interface BxgyRewardModalProps { /* existing */ allowFewer?: boolean; title?: string }
  ```
- **Spin branch** (`promo.type === 'spin_wheel'`, either owner kind):
  - `spins = spinWheelSpins(promo, base.cart, subtotal)`; `options = spinWheelOptions(...)`; `answered = state.spinAnswered[promo.id] ?? 0` when applied, else 0.
  - Applied and `spins <= answered` → `toggle`. `spins < 1` or no options → `none`.
  - With no choice → always `bxgy-picker` with `due = spins - answered` and `spin` set. It never auto-`ready`, even with one option and one spin, because "Tanpa hadiah" must be offered.
  - With choice `{kind:'bxgy', picks}`: `picks.length <= due` else `none`. Picks merge into existing prize lines of the same variant (quantity add, price 0, `isReward`, `rewardPromotionId`). `spinAnswered[promo.id] = spins`. The promo is installed if not applied. Zero picks are valid.
- **Modal:** `canConfirm = allowFewer ? picks.length <= due : picks.length === due`. When `allowFewer && remaining > 0`, a secondary button `Tanpa hadiah` confirms the current picks. The title is `title ?? existing`. The drawer passes `title={`Hadiah Spin Wheel · ${due} putaran`}`, `allowFewer`.
- **Restore:** `heldRestore` builds the choice when `isSeparateSetBxgy(mech) || mech.type === 'spin_wheel'`. `promoOfGroup` regex becomes `/^(?:bxgy|bundle|spin):([^:]+):\d+$/`. `RefundDialog` label: `set:` gives `Bundle (refund bersama)`, `spin:` gives `Spin wheel (refund bersama)`, else `Paket (refund bersama)`.
- **PromoPanel rule label:** `Spin Wheel · 1 putaran per ${N} bundel`, plus the existing `· Min. …`.

- [ ] **Step 1: Failing tests.**
  - The plan for an unapplied spin with 2 spins and 1 option is `bxgy-picker` with `due 2`.
  - Choice with 1 pick installs 1 prize line at price 0 and `spinAnswered[S] == 2`.
  - Choice with 0 picks installs the promo, no line.
  - Choice with 3 picks on due 2 gives `none`.
  - Applied with answered 2 when the cart grows to 3 spins gives a picker with `due 1`; a pick then merges (qty 2 on the same variant).
  - Applied with spins ≤ answered gives `toggle`.
  - `REMOVE_PROMOTION` clears the lines and `spinAnswered`.
  - Modal with `allowFewer`, due 2: `Tanpa hadiah` with 1 pick calls `onConfirm` with 1 pick; an out-of-stock prize button is disabled.
  - Held restore of a spin with 1 pick reinstalls it.
  - `heldOrderFromVoidedOrder` with a `spin:S:1` Rp 0 line gives `rewardPicks[S]` length 1 and `promotions` containing S; `loyaltyDropped` is false.
  - The RefundDialog label.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** (POS tests and typecheck).
- [ ] **Step 5: Commit.** `git commit -m "feat(pos): spin wheel prize picker with Tanpa hadiah"`

### Task 10: POS auto-open and prompt row — **Opus review required**

**Files:**
- Modify:
  - `apps/pos/src/cashier/autoPromos.ts:52` (`AutoPromptReason` adds `'spin'`), `:189-191` (a spin picker plan gives a `'spin'` prompt), `:282-331` (also prompt applied spin promos with `autoApply` and spins > answered);
  - `apps/pos/src/cashier/state/cashierReducer.ts` (`spinAutoOpened: Record<string, number>`, action `SPIN_AUTO_OPENED`, cleared on `CART_CLEAR`);
  - `apps/pos/src/cashier/promoCopy.ts:25-27`;
  - `apps/pos/src/cashier/CashierScreen.tsx:708-714` (`'spin'` routes like `'pick-gift'`), after `:807` (the auto-open effect).
- Create: `apps/pos/src/cashier/spinAutoOpen.ts` + test

**Interfaces:**
- Produces (TS):
  ```ts
  /** The spin promo whose pop-up should open by itself now, or null. Pure. */
  export function spinAutoOpenTarget(state: CashierState, promotions: readonly Promotion[], ctx: AutoPromoContext): { promotionId: string; spins: number } | null
  // candidate: isActive && autoApply && !codeOnly && type 'spin_wheel' && validatePromo ok && spins >= 1
  //            && spins > max(state.spinAnswered[id] ?? 0, state.spinAutoOpened[id] ?? 0); oldest first (byAge)
  | { type: 'SPIN_AUTO_OPENED'; promotionId: string; spins: number }
  ```
- **Screen:** when `autoAllowed && !pendingFulfillment` and the target is non-null, dispatch `SPIN_AUTO_OPENED`, then `handleAutoPrompt(target.promotionId)`. Closing the picker records nothing more, so the pop-up stays closed until spins rise (spec 5.3: "closing it without picks leaves the promo tappable").
- **Prompt copy:** `'spin'` gives `Promo ${name} berlaku · Catat hadiah spin wheel`.

- [ ] **Step 1: Failing tests** (`spinAutoOpen.test.ts`, a table):
  - 0 spins → null;
  - 1 spin, never opened → `{S, 1}`;
  - after `SPIN_AUTO_OPENED{S,1}` with no picks → null;
  - cart grows to 2 spins → `{S, 2}`;
  - after confirming 2 → null;
  - `autoApply:false` → null;
  - below minimum spend → null;
  - `CART_CLEAR` resets.
  - Reconcile emits a `'spin'` prompt for an unapplied auto spin and for an applied one with spins > answered, and `changed === false` on a re-run (idempotence).
  - `autoPromptLabel` for `'spin'`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS**, plus the existing `autoPromos.test.ts` and `autoPromoRun` tests unchanged.
- [ ] **Step 5: Commit.** `git commit -m "feat(pos): spin wheel pop-up opens itself when auto-apply is on"`

### Task 11: Backoffice promo form — **Opus review required** (save checks, forced combinable, code-only refusal)

**Files:**
- Modify: `apps/backoffice/src/screens/promotions/promotionForm.ts`:
  - `PROMO_FIELD` `:19-30` adds `spinWheel`;
  - `DEFAULT_SPIN_WHEEL`;
  - `promotionToInput` `:64-90` adds `spinWheelConfig: p.spinWheelConfig ?? null`;
  - `selectPromoType` `:96-106`: spin gives the default config, `combinable: true`, `codeOnly: false`, `value: 0`;
  - save checks.
  
  `duplicateInput` `:109` and the list's status switch (`useStatusToggle.ts`) inherit through `promotionToInput`.
- Create: `apps/backoffice/src/screens/promotions/SpinWheelFields.tsx`
- Modify:
  - `PromoTypeFields.tsx:19-27` (type option `Spin Wheel`), its body (render `SpinWheelFields`);
  - `PromoFormSlideOver.tsx:147-149` (hide `Bisa dikombinasikan…` and `Hanya via kode` for spin; minimum spend stays);
  - `promoDisplay.ts:26` (summary);
  - `apps/backoffice/src/lib/labels/promotion.ts:11-19` (`spin_wheel: { label: 'Spin Wheel', tone: 'promo' }`);
  - the code form's promotion link picker (`CodeFormSlideOver.tsx`) excludes `type === 'spin_wheel'` (R6).
- Test: `promotionSpinWheel.test.ts`, `promotionRoundTrip.test.ts`

**Interfaces:**
- `SpinWheelFields`:
  - `Input` `Bundel per putaran` (number, 1–20, default 2, id `PROMO_FIELD.spinWheel`);
  - `Field` `Hadiah` with `ProductVariantPicker` (`customers/ProductVariantPicker.tsx`), the same picker as the buy-X-get-Y get list (`PromoTypeFields.tsx:124`).
  
  Keys convert with `spinPrizesFromKeys(keys, products)`: `pid|size` gives one prize; a whole-product `pid` expands to every variant of that product. `spinPrizeKeys(prizes)` goes back to `pid|size`.
- **Save checks** (mirror Task 1): `Pilih minimal 1 hadiah.`; `Bundel per putaran harus 1–20.`

- [ ] **Step 1: Failing tests.**
  - `promotionToInput` keeps `spinWheelConfig`.
  - `duplicateInput` keeps it with `isActive:false`.
  - `selectPromoType(f,'spin_wheel')` gives combinable true and default `{2, []}`.
  - Save with no prize gives the prize message; N 21 gives the range message.
  - `spinPrizesFromKeys(['p1'])` with variants 30ml and 50ml gives 2 prizes.
  - The labels map has `spin_wheel`.
  - Round-trip: a stored spin promo goes through edit-save unchanged (body deep-equals).
- [ ] **Step 2: Run, expect FAIL.** `corepack pnpm --filter @mandalika/backoffice test -- promotion`
- [ ] **Step 3: Implement** (Kertas & Emas components only).
- [ ] **Step 4: Run, expect PASS**, plus typecheck and `corepack pnpm --filter @mandalika/backoffice build`.
- [ ] **Step 5: Commit.** `git commit -m "feat(backoffice): Spin Wheel promotion form"`

### Task 12: Chromium scenarios, local walkthrough, docs — Haiku review; the controller views every screenshot

**Files:**
- Modify: `tests/browser/backoffice-promotions-scenarios.ts` (`spinWheelPromoForm`); `tests/browser/accepted.spec.ts`; `tests/browser/required-scenarios.json` (`BO-SPIN-WHEEL-FORM`, `BO-SPIN-WHEEL-GRANTS`, `POS-SPIN-WHEEL`)
- Modify: `tests/browser/pos-autopromo-scenarios.ts` (`spinWheelAutoOpen`); a reports scenario file beside the promotions one (`spinWheelGrants`)
- Create: `docs/qa/2026-12-04-spin-wheel-local.md` (+ ≤ 10 JPEG shots)
- Modify: the spec, appending "What was chosen" (R1–R9, the migration, the endpoints changed). **Not HANDOFF.md:** the release session updates it.

- [ ] **Step 1: Scenarios** (synthetic API with a stateful mock, as the existing files do):
  - **BO-SPIN-WHEEL-FORM:**
    - pick `Spin Wheel`;
    - no value field and no `Bisa dikombinasikan` switch is visible;
    - `Bundel per putaran` shows 2;
    - saving with no prize shows `Pilih minimal 1 hadiah.`;
    - pick 1 prize and save: exactly one POST with `type:'spin_wheel'`, `combinable:true`, `spinWheelConfig.bundlesPerSpin 2`, 1 prize;
    - the list switch off sends a PUT still carrying `spinWheelConfig`.
  - **BO-SPIN-WHEEL-GRANTS:** Hadiah Promo, filter `Spin Wheel`: the request carries `promotionType=spin_wheel`; the `Jenis` column shows `Spin Wheel`.
  - **POS-SPIN-WHEEL:**
    - an auto spin promo (N 2), add 2 bundles: the pop-up titled `Hadiah Spin Wheel · 1 putaran` opens by itself;
    - close it: no reopen;
    - add 2 more bundles: it reopens with `· 1 putaran` (extra spin);
    - pick 1 prize: a Rp 0 prize line;
    - `Tanpa hadiah` on the next spin adds no line.
- [ ] **Step 2: Run** `corepack pnpm browser:ci` alone → green.
- [ ] **Step 3: Local walkthrough** on the roletest stack (`.claude/launch.json`, compose `roletest`, localhost test accounts only, generated passwords kept in the scratchpad; never read `backend/.env` secrets):
  1. Create S (N 2, two prizes, min Rp 500 000, Terapkan otomatis on).
  2. Tablet web build: 4 bundles. The pop-up opens; pick 1 prize, then `Tanpa hadiah`; pay.
  3. Check prize stock −1; Kartu Stok shows `Hadiah spin wheel` with the order number; Hadiah Promo shows 1 Spin Wheel unit.
  4. Refund one bundle: refused. Refund the group: all bundles and the prize back; Hadiah Promo shows 0 for that order; Kartu Stok refund row labelled.
  5. Offline: go offline, sell 1 bundle with a cached prize, sync. The order is flagged `spin_wheel_invalid`, stock −1.

  Screenshots at 1366 and 1440: the spin form beside the buy-X-get-Y form, the pop-up beside the buy-X-get-Y pop-up, Kartu Stok, Hadiah Promo. Compare fonts, chip tones and spacing; fix drift before review.
- [ ] **Step 4: Docs** (QA file and the spec's "What was chosen").
- [ ] **Step 5: Commit.** `git commit -m "[CF-Pages-Skip] [skip ci] docs: spin wheel built, local walkthrough"`

## Review routing

- Tasks 1–10: Sonnet 5.5 (medium) implements; **Opus 5.5 (high) reviews each before the next starts.** They touch generated types, sale path, stock, refunds, rewards, pricing parity, offline outbox and optimistic cart.
- Task 11: Sonnet implements, Opus reviews (new save logic); the controller checks the form against Task 1's server rules.
- Task 12 Haiku findings are re-derived from source by the controller before acting on them.
- Task 12: Sonnet; the controller views every screenshot.
- Then a whole-branch Opus review and one fix wave.

## Release notes

- **Gates** on `gate/spin-wheel-promo` (a `--no-ff` merge commit onto `prod-hardening`; a `[skip ci]` tip makes no runs): dependency-security, JS/TS, backend, PostgreSQL (BN with the new subtests), Chromium. Pushes, deploys, the merge and the OTA need the owner's go-ahead.
- **Order:**
  1. Backend: migration 0115, additive; renumber if origin moved. Old Backoffice and tablets ignore the new fields.
  2. Backoffice (Cloudflare on push).
  3. POS OTA (`make ota-release`). No APK.
- **Old tablets (operating rule, no code):** a tablet without the OTA sees an unknown `spin_wheel` promo. Its engine prices it at Rp 0 and the gate lets the cashier tap it with no effect. Create spin promos only after every tablet runs the new OTA. Tablets on APK 2.2 cannot take OTAs (they already need 2.3 for bundles).
- **Rollback:** the previous backend revision. The old backend passes unknown-type prize lines through untouched (`rewards.go:130-133`) and prices the promo at Rp 0 (`pricing.go:597-607`), so sales go on. Prizes sold during a rollback get no grant row, no `reward_promotion_id` and no Kartu Stok label. **Switch spin wheel promos off before a rollback.** 0115 stays (additive).
