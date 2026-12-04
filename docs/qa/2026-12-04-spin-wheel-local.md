# Spin wheel promotion: local walkthrough and side-by-side check (2026-12-04)

Local stack only (roletest Postgres on :5433, database `mandalika_pos`, migrated to 0115 with `go run ./cmd/seed`, backend :8080, Backoffice
:5174 and POS :5173 under `vite dev`, Chromium via Playwright at 1366 and 1440 px, light theme). Branch `claude/spin-wheel-promo-32388c` at `fe6eca26`.
One localhost-only admin test user at outlet QA MM BSD with a generated password (kept in the session scratchpad, never printed) was created for the run
and deleted afterwards. Nothing ran against run.app or pages.dev. The tablet is the POS web build bound to QA MM BSD.

Test data: promotion **Spin Akhir Tahun QA** (S): Bundel per putaran 2, prizes Mandalika EDP Vanilla Musk 50ml and Mandalika Body Mist Melati 100ml,
Minimum Pembelian Rp 500.000, Terapkan otomatis on. Bundle = CHAMPION 120ml EXTRAIT DE PARFUM (Rp 1.500.000 with atomizer 10ml + vial 2ml). Stock rows for
the three CHAMPION pieces were added at the outlet (20 each). For the pop-up comparison a Beli 1 Gratis 1 QA promotion (buy Vanilla Musk, get Body Mist or
Amber Oud) was inserted. Both promotions were left inactive.

## Walkthrough (stock before and after each step; outlet QA MM BSD)

Stock key: C = each CHAMPION piece (120ml, 10ml, 2ml), V = Vanilla Musk 50ml, B = Body Mist Melati 100ml.

| # | Step | Stock before | Result | Stock after |
|---|---|---|---|---|
| 1 | Backoffice: create S (Tambah Promosi, Spin Wheel, N 2, two prizes, min Rp 500.000, Terapkan otomatis on) | C 20, V 23, B 18 | DB row: `type spin_wheel`, `combinable t`, `auto_apply t`, `min_purchase 500000`, `spin_wheel_config {"prizes": [{Vanilla 50ml}, {Body Mist 100ml}], "bundlesPerSpin": 2}`. The form shows no value field and no combinable switch. | unchanged |
| 2 | Tablet: 4 CHAMPION bundles in the cart | C 20, V 23, B 18 | "Hadiah Spin Wheel · 2 putaran" opens by itself. Pick 1 Vanilla Musk, then Tanpa hadiah: one Rp 0 Hadiah line. Total Rp 6.000.000, pay cash exact: order **QAMM-AC0001**, `completed`. | C 16, V 22, B 18 |
| 3 | Check the sale | C 16, V 22 | Prize stock -1 (23 to 22). Kartu Stok (Vanilla) shows `Penjualan QAMM-AC0001`, -1, saldo 22, tag **Hadiah spin wheel**. Hadiah Promo: 1 item, 1 transaction, Rp 450.000, `Spin Akhir Tahun QA` / `Spin Wheel`. `promo_reward_grants`: 1 row, reward_price 0, reward_value 450000. All 13 order lines share refund group `spin:<S>:1`. | unchanged |
| 4a | Refund one bundle (lines 1-3) via `POST /orders/{id}/refund` | C 16, V 22 | **Refused**, 400: `Barang promo paket/beli-gratis harus direfund bersamaan seluruhnya. Data tetap tersimpan. Jika uang sudah dikembalikan, jangan bayar ulang.` Nothing moved. | C 16, V 22 |
| 4b | Refund the whole group (all 13 lines) | C 16, V 22 | 201, order `refunded`. All four bundles and the prize returned. Hadiah Promo for the date: "Belum ada hadiah promo" (0 items, 0 transactions). Kartu Stok: new row `Refund` `QAMM-AC0001 · Refund ke-1`, +1, saldo 23, tag **Hadiah spin wheel**; the sale row keeps its tag (grant rows stay immutable). | C 20, V 23 |
| 5 | Offline: add 2 bundles, pop-up "· 1 putaran", pick Vanilla Musk, Terapkan; go offline ("Tidak ada internet · 1 tersimpan"); sell (cash, receipt shows the prize GRATIS); in Backoffice switch S **off**; go online and let the outbox sync | C 20, V 23 (server, before) | Queued as **QAMM-AC0002** while offline (server stock unchanged while queued). After sync: order `completed`, Rp 3.000.000, `discount_warning = true`, reason `not_found,spin_wheel_invalid` (not_found because S was switched off; spin_wheel_invalid is the expected flag), grant row written (Vanilla, reward_value 450000). The collected total is untouched. | C 18, V 22 (prize -1) |

Chromium gate (`corepack pnpm browser:ci`): 86 passed (the 83 existing plus BO-SPIN-WHEEL-FORM, BO-SPIN-WHEEL-GRANTS, POS-SPIN-WHEEL), no retries.

## Side by side (fonts, chip tones, spacing)

| Shot | What |
|---|---|
| `docs/plans/2026-12-04-spin-wheel/compare-form-1366.jpg`, `compare-form-1440.jpg` | Spin Wheel form (left) beside the Beli X, Gratis/Diskon Y form (right): same section headings, tile grid, grey config panel, input height, footer buttons. The spin form is shorter (no value, combinable or code-only controls). |
| `compare-popup-1366.jpg`, `compare-popup-1440.jpg` | "Hadiah Spin Wheel · 2 putaran" (left) beside "Pilih Hadiah" (right): same header icon and subtitle, teal status strip, option cards with Gratis chip and stepper, footer. The spin pop-up adds the middle "Tanpa hadiah" button; "Terapkan" is enabled with 0 picks there and disabled in the BXGY pop-up until a pick is made. |
| `kartu-stok-1366.jpg`, `kartu-stok-1440.jpg` | Kartu Stok of Vanilla Musk after steps 3 and 4 (table scrolled right so the Tanda column shows `Hadiah spin wheel`, the Refund row with its reason). |
| `hadiah-promo-1366.jpg`, `hadiah-promo-1440.jpg` | Hadiah Promo after step 3: Rp 450.000, 1 item, 1 transaction, Spin Wheel type. |
| `pos-cart-with-prize-1366.jpg` | The cart after pick 1 + Tanpa hadiah: the Hadiah line (Gratis) and the Spin Akhir Tahun QA promo row. |

No drift found: the spin surfaces reuse the existing form, tile and picker components, so fonts, chip tones and spacing match the BXGY ones.

## Observations (not fixed; product code was not touched)

1. In the Hadiah picker, ticking a product's "Pilih semua varian" box leaves the box looking unticked (the form stores the variants, so the row shows a
   "1 varian" / "N varian" tag instead of a ticked box and "semua varian"). The selection and the saved config are correct; only the box state differs
   from the BXGY pickers. Cosmetic.
2. In Kartu Stok at 1366 and 1440 the Tanda column (where `Hadiah spin wheel` sits) is to the right of the visible table and needs a horizontal scroll; the
   existing Hadiah badge behaves the same way.
