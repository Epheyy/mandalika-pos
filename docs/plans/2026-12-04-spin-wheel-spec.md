# Spin wheel promotion (item 5 of the owner's POS order from the auditor mock-up): design spec

Status: **APPROVED** by the owner 2026-12-04 ("Approve the spec", typed in the spin wheel session).
Tags: **[OWNER]** = the owner decided; **[CLAUDE]** = my call, open to correction.

## 1. Why

The auditor's mock-up has a spin wheel promo. The owner wants it as a promotion, not a new feature
area: at the counter a qualifying customer spins a physical wheel, and the cashier records on the tablet
which prize product the customer won. The prize leaves stock, and both the stock card (Kartu Stok) and
the promo prize report (Hadiah Promo) show it as a spin-wheel prize, so the owner can see what the
campaign gave away. It must reuse the existing buy-X-get-Y prize path (reward picker, reward lines,
`promo_reward_grants`) instead of a parallel system.

## 2. Decisions

- **[OWNER 2026-11-30]** The spin wheel is a promotion type. The wheel is physical; the tablet only
  records the prize product the cashier hands over. Labelled as a spin-wheel prize in Kartu Stok and
  Hadiah Promo. Reuse the BXGY reward picker and reward grants.
- **[OWNER 2026-12-04] No quotas** for now: no per-prize cap, no spins-per-day cap. The report shows how
  many of each prize went out.
- **[OWNER 2026-12-04] Spins come from bundles:** "one for every 2 bundles bought".
- **[OWNER 2026-12-04] Both settings per promo:** **Bundel per putaran** (bundles per spin, default 2) plus
  the promo's existing optional **minimum spend**. Spins = floor(bundles in the sale / N), and 0 when a
  minimum spend is set and not reached.
- **[OWNER 2026-12-04] Prize comes back on refund, all-or-nothing:** a refund of any of the sale's bundles
  returns all the sale's bundles plus the prizes together (5.5).
- **[OWNER 2026-12-04] Spin prompt:** when the promo's "Terapkan otomatis" is on, the prize pop-up opens by
  itself once the cart earns a spin; when off, the cashier taps the green promo (5.3).

## 3. Goals, non-goals, anti-goals

Goals
- Backoffice: create, edit, duplicate, switch on/off a **Spin Wheel** promo with its prize list, bundles per
  spin and optional minimum spend, plus everything promos already have (dates, active hours, outlets).
- Tablet: when the cart earns spins, the promo shows as available; one tap opens the existing prize pop-up
  to record one prize per spin (or fewer, see 5.3). Works offline.
- Server: re-checks the spin count, records one grant row per prize unit, decrements stock with the sale.
- Kartu Stok and Hadiah Promo show the prize as **Hadiah spin wheel**.

Non-goals
- No wheel drawn on the tablet, no random draw, no weights.
- No Rp / % off, voucher or "free vial" prizes: prizes are products (owner: "the cashier records the prize
  product").
- No quotas, no daily spin limit (owner).
- No ERP contract change.
- No native (APK) change: POS ships by OTA.

Anti-goals
- A cashier can never be blocked from finishing a sale because of the spin wheel.
- Never double-discount: the promo must not also reduce the bill (see 5.2).
- No PIN anywhere (standing rule).

## 4. The promo (Backoffice)

- New promo type value **`spin_wheel`**, label **Spin Wheel**. Migration **0115** widens the
  `promotions_type_check` (latest is 0091's list) and adds a nullable `spin_wheel_config jsonb`
  [CLAUDE]. Re-check the number on origin before merge.
- `spin_wheel_config`: `{ "bundlesPerSpin": N, "prizes": [ { "productId", "variantSize" } ] }`.
  - `bundlesPerSpin`: integer 1–20, default 2 [CLAUDE range].
  - `prizes`: 1 or more product variants, picked with the same product picker the BXGY "get" list uses.
    A prize is always free (Rp 0) [CLAUDE].
- Minimum spend uses the existing `promotions.min_purchase` (pre-discount subtotal, as `promo_validate`
  checks it today). Blank = no minimum.
- The form follows the gap-class lesson: the new config must be carried by the read JSON, the
  INSERT/UPDATE SQL, OpenAPI + regenerated types, and the edit, duplicate and on/off paths
  (`promotionToInput`, `duplicateInput` in `apps/backoffice/src/screens/promotions/promotionForm.ts`, and
  whatever the list's on/off switch sends). Save checks: at least one prize, N in range.
- The promo form shows no "value" field and no "Bisa digabung" switch for this type (see 5.2).
- A spin promo cannot be "Hanya via kode": save refuses it (`Spin Wheel tidak bisa hanya via kode`) and
  the discount-code form does not offer spin promos as a link target.
- All automatic bundles count; no product-line or size filter in v1 [CLAUDE: owner said "every 2 bundles
  bought"; Diskon Bundle-style line/size picks can come later].

## 5. Rules

### 5.1 Counting spins
- **Bundle count** = number of distinct `BundleGroup > 0` values on paid (non-reward) lines, i.e. the
  automatic bundles (large bottle + atomizer + 2ml). Fixed-price promos of type `bundle` (0041) do **not**
  count [CLAUDE]. The server counts from **its own** bundle grouping: today rewards resolve at
  `order.go:446`, before `resolveSetBundles` at `:478`, so spin resolution must run **after**
  `resolveSetBundles` and count the groups that step keeps (offline groups it keeps as captured count).
- `spins = minPurchase reached ? floor(bundleCount / bundlesPerSpin) : 0`.
- The usual promo checks still apply (active dates, active hours, outlet, on/off; promotions have no usage limit), and
  the **server runs them itself** for prize lines: today `rewards.go:93` loads the promo with an empty
  context and relies on the tablet also listing it in `promotionIds`.

### 5.2 Pricing and stacking
- The promo itself gives **no discount**: both engines (`calcPromotionDiscount` in Go `pricing.go`,
  `calcPromoDiscount` in TS `pricing.ts`) return 0 for `spin_wheel`, as they do for separate-set BXGY,
  because the POS sends the promo in `promotionIds` as well as on the prize lines.
- **Always combinable** [CLAUDE]: a spin wheel gives no discount, so it must never knock out a Diskon
  Bundle or another promo. The form hides the switch and saves `combinable = true`; the tablet's
  exclusive-promo hold-back (`autoPromos.ts:294`, `:311`) and the server's exclusivity check
  (`promo_resolve.go:239`, `:344`) treat `spin_wheel` as combinable whatever is stored.
- Prize lines are excluded from the bundle count and from the min-spend subtotal (they are Rp 0 anyway).

### 5.3 Tablet flow
- The promo appears in the promo panel; it is greyed with "Syarat spin wheel belum terpenuhi" (or the
  minimum-spend hint) until `spins >= 1`. Gate = spins, **not** discount > 0 (apply-gate lesson).
- **Auto-apply [OWNER]:** with "Terapkan otomatis" on, the pop-up opens by itself the first time the cart
  earns a spin (and again when it earns more); closing it without picks leaves the promo tappable. Today an
  auto promo saving Rp 0 is never installed (`autoPromos.ts:326`), so this is new reconcile work.
- Tapping it opens the existing `BxgyRewardModal` with the prize list and `due = spins`. Title/wording for
  spin ("Hadiah Spin Wheel · N putaran") [CLAUDE].
- The cashier picks one prize per spin. **"Tanpa hadiah"** lets the cashier confirm fewer prizes than
  spins (a wheel slot that wins nothing): the rule becomes `picks <= due`, for spin wheel only [CLAUDE].
- Out-of-stock prizes cannot be picked (existing modal rule: never more than the tablet's known stock,
  independent of `allowNegativeStock`).
- Prizes go on the bill as managed reward lines at Rp 0 (`isReward`, `rewardPromotionId`), one line per
  variant with `quantity = n`, exactly as BXGY reward lines.
- If the cart later loses bundles so `spins` drops below the recorded prizes, the existing auto-promo
  reconcile removes the spin promo and all its prize lines (the cashier re-picks) as it does for BXGY [CLAUDE; builder confirms the
  reconcile path covers the new type].

### 5.4 Server (sale path)
- `resolveRewardLines` gets a third partition for `spin_wheel` beside BXGY and bundle; entitlement per
  order = `spins`; a prize line is valid when its variant is in the prize list and the honoured total
  stays `<= spins`; price forced to 0.
- Invalid prize online -> whole order 422 (`ErrDiscountRejected{ViolationRewardInvalid}`, existing message).
- Invalid prize offline -> **keep the line and flag the order** (`discount_warning`, reason naming the spin
  wheel), as the bundle path does (`rewards.go:200-203`), not drop it as BXGY does [CLAUDE]: the customer
  already took the prize, so stock must still go down and the grant row is still written, or Kartu Stok
  drifts and Hadiah Promo misses it. Never change a collected total.
- "Tanpa hadiah" spins leave no record (no line, no grant) [CLAUDE].
- One `promo_reward_grants` row per prize unit (existing columns; `reward_price` 0, `reward_value` = full
  price).
- Stock leaves with the sale document like any sale line.

### 5.5 Refund and void
- Owner: the prize comes back with the bundles that earned it.
- How the existing code can do it: `refundGroups` gives each line **one** group key. Bundles already have
  their own all-or-nothing group `set:<n>` and are never matched to a promo group today
  (`allocate.go:384-388`, `:422`). The simple, conservative rule: **one group per spin wheel promo per
  order holding the prize lines and every bundle line in the sale**; that group key replaces the bundles'
  `set:<n>` keys (new code), so a refund returns all those bundles and the prizes together (all-or-nothing,
  as D-34 does for BXGY). Example: 3 bundles, 1 spin, a refund of one bundle must return all 3 bundles
  and the prize. **[OWNER 2026-12-04] confirmed** (the threshold alternative was declined).
- Refunded prizes go back into stock as refund rows; grant rows stay (immutable, as today).
- Void and void-with-replacement: `void_replace_promos.go` (`loadRewardGrantUnits`, `markRewardLines`,
  `rewardPromosStillHold`) must recognise `spin_wheel` so a replacement keeps or flags the prize exactly as
  it does for BXGY.

## 6. Kartu Stok and Hadiah Promo

- **Kartu Stok:** the prize unit's sale row (and its refund/void rows) reads **Hadiah spin wheel** with the
  order number. Label it on the **read side** only: do not change the ledger dedupe key or add a line flag
  (flags reach the ERP; the ERP payload keys the canvas-bag giveaway on `giveaway:`). `order_items` stores
  no reward flag or promo id today (`order.go:814-817`), so migration 0115 adds a nullable
  `order_items.reward_promotion_id`; sale/refund/void movement rows already point to the order item
  (`ledger_hooks.go:114`), so the read side joins item -> promotion type.
- The movement summary column: spin prizes count in the **Hadiah** bucket [CLAUDE]. Today that bucket and
  the Hadiah chip match `giveaway:%` keys only (`movements.go:110`, `:309`); both widen to include spin
  prize rows (the Hadiah chip then shows canvas bags and spin prizes), and opening + in - out = closing
  must still hold.
- **Hadiah Promo** report: spin prizes already appear (they are grant rows). Add the promo type so rows and
  the Per Promosi breakdown say "Spin Wheel", and a type filter (Semua / BXGY / Bundle / Spin Wheel)
  [CLAUDE]. Returned prizes: the report counts prize units **net of returned units**, for every promo type
  [CLAUDE: the owner wants "how many of each prize went out"; today a partially refunded order keeps
  counting a returned prize]. Fully refunded or voided orders still drop out.

## 7. ERP

- No ERP change: the prize goes out as a Rp 0 sale line through `LinePrice`, like the canvas bag. The ERP
  cannot tell it is a spin prize; that would need an ERP contract change (not in scope).

## 8. Release and compatibility

- Order: backend (0115, additive) -> Backoffice -> POS OTA. No APK.
- **Old tablets:** a tablet without the OTA sees an unknown `spin_wheel` promo: its engine gives Rp 0 and
  its gate lets the cashier tap it with no effect (harmless but confusing). Operating rule, like Diskon
  Bundle: **create spin wheel promos only after every tablet runs the new OTA.** Tablets on APK 2.2
  cannot take OTAs (already need 2.3 for bundles).
- **Rollback:** previous backend revision. Checked: the old backend passes unknown-type prize lines through
  untouched (`rewards.go:130-133`) and prices the promo at Rp 0 (`pricing.go:597-607`), so sales go on;
  prizes sold during a rollback get no grant row and no Kartu Stok label. Switch spin wheel promos off
  before a rollback.
- Gates: dependency-security, JS/TS, backend, PostgreSQL, Chromium on `gate/spin-wheel-promo`.

## 8a. Plan corrections (2026-12-04, from the code check while planning; owner: "Yes, build it")

- Promotions have no usage limit (only discount codes do), so 5.1 checks none.
- When spins drop below the recorded prizes, the whole spin promo and its prize lines are removed and the
  cashier re-picks (as BXGY today), not trimmed.
- Spin promos are direct only: no code-only spin, no code link (section 4).
- Two spin promos in one sale each count all the sale's bundles; their refund groups merge into one.
- Hadiah Promo nets returns through `order_items.reward_promotion_id`; orders before migration 0115 count
  prizes gross (test data only).
- `reward_promotion_id` is also written on BXGY and bundle prize lines; BXGY-only and bundle-only orders must
  keep the same totals, grants and refund groups as before.

## 9. Owner questions

None open. Answered 2026-12-04: refund all-or-nothing; pop-up opens by itself when auto-apply is on.

## 10. Left to the builder

- Exact file split, component names, OpenAPI shapes, test layout.
- How the read side identifies the prize movement row (join on grants/order items vs a new column).
- Wording of hints and labels beyond those above, in the "Kertas & Emas" light theme.

## 11. What was chosen (as built, 2026-12-04)

- **Migration 0115** (`0115_promo_spin_wheel.sql`, additive): widens `promotions_type_check` with `spin_wheel`, adds
  `promotions.spin_wheel_config jsonb NULL` and `order_items.reward_promotion_id uuid NULL` (no FK). Re-check the number
  on origin before merge.
- **Counting:** spins = floor(distinct paid bundle groups / `bundlesPerSpin`), 0 when `minPurchase` is set and not met.
  A prize line never counts as a bundle. Go (`service/spinwheel.go`) and the POS twin (`spinWheel.ts`) share
  `spin_wheel_spins_golden.json`.
- **Pricing/stacking:** a spin promo is always combinable (`write.defaultCombinable` forces it) and never code-only; it
  has no value and no code link (the discount-code write path refuses a spin `promotionId`).
- **Tablet:** with "Terapkan otomatis" on, the prize pop-up ("Hadiah Spin Wheel · N putaran") opens by itself once per
  spin count; closing it without picks does not reopen it until the cart earns more spins. "Tanpa hadiah" answers a
  spin with no line and no grant row. The confirmed spin is direct-owned (not an auto promo).
- **Sale path:** a prize line must be in the prize list and the honoured total must stay <= spins, priced Rp 0. Invalid
  online: whole order 422. Invalid offline: the line is kept and the order flagged (`discount_warning`, reason
  `spin_wheel_invalid`); stock still leaves and the grant row is still written.
- **Refund:** one refund group per spin promo per order (`spin:<promoId>:<n>`) holds every bundle line and the prizes. A
  refund of part of it is refused ("Barang promo paket/beli-gratis harus direfund bersamaan seluruhnya."); the whole
  group returns all bundles and the prize. Grant rows stay (immutable).
- **Backoffice void-and-fix (Batalkan & perbaiki) [F10]:** a replacement turns a spin prize into a plain Rp 0 line flagged
  `promo_not_reproduced`. Backoffice refuses orders with bundles (`service/void_replace.go`, "Transaksi dengan bundle tidak
  dapat diganti lewat Backoffice"), so only offline zero-bundle spin orders (a prize sold with an invalid or switched-off
  spin) can reach this.
- **Endpoints/OpenAPI:** `Promotion` and `PromotionInput` gain `type: spin_wheel` and `spinWheelConfig`
  (`SpinWheelConfig`, `SpinWheelPrize`); `GET /reports/promo-reward-grants` gains `promotionType` (400 outside
  buy_x_get_y, bundle, spin_wheel) and each row/breakdown carries `promotionType`; the stock movement row gains
  `isSpinPrize` (Kartu Stok label "Hadiah spin wheel", never sent to the ERP). Promotion POST/PUT and `/sync/batch`
  carry the new fields; no new route.
- **Release order and rollback:** backend (0115), then Backoffice, then POS OTA (no APK). Create spin promos only after
  every tablet runs the new OTA. Rollback = previous backend revision after switching spin promos off; 0115 stays.
