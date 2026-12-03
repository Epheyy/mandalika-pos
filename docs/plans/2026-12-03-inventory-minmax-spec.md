# Inventory min/max (slice 2 of the post-Stock-In/Out order): design spec

Status: **APPROVED** by the owner 2026-12-03 ("Yes, approve it", relayed by the parent session). Slice 1 (reports without cost) is live
(backend `00254-vib`, Backoffice `aa08ee43`); its spec is `docs/plans/2026-12-02-inventory-reports-spec.md`.
Tags: **[OWNER]** = the owner decided; **[CLAUDE]** = my call, open to correction.

## 1. Why

Outlets run out of fast sellers and sit on too much of slow ones, and nobody can see either at a glance.
PAR already exists per outlet and product but only turns the stock number red. Slice 2 adds a maximum, two
lists (low stock, overstock) and a suggested quantity, so a manager sees what to ask the warehouse for and
how much, without a spreadsheet. The request itself is still made by hand in Permintaan Barang; a
separate logistics app will later plan deliveries (decision 2026-11-30).

## 2. Decisions

- **[OWNER 2026-12-03]** Option B: company-wide defaults for lead time, cover days and safety stock,
  editable in Pengaturan > Operasional, plus an optional lead-time override per outlet.
- **[OWNER 2026-12-03]** Defaults: lead time **3 days**, cover days **14**, safety stock **3 days of
  sales** ("yes propose them", then no changes).
- **[OWNER, task]** Max beside PAR; low-stock and overstock lists; suggested qty = avg daily sales x (lead
  time + cover days) + safety stock, held within min/max, minus on hand, in transit and outstanding;
  no create-request button; no cost anywhere; no PIN.

## 3. Goals, non-goals, anti-goals

Goals
- A **Maks** level per outlet and product size, beside PAR.
- **Stok rendah** and **Stok berlebih** lists in Stok Produk > Daftar Stok (next to Stok mati), each with
  CSV export.
- A **Saran** (suggested request qty) on the low-stock list.
- Lead time, cover days and safety stock as settings; lead time overridable per outlet.

Non-goals
- No button that creates a Permintaan Barang, no automatic requests.
- No min/max for warehouses (PAR is outlet-only today and stays so).
- No per-product lead time, no seasonality or trend, no supplier data.
- No change on the POS tablets.
- No feed to the logistics app yet (see section 9).

Anti-goals (would make this a failure even if it "works")
- A suggestion that counts the same stock twice, or not at all (a fulfilled request whose transfer is
  still a draft must not drop out of the count, so Saran never asks for it again).
- A suggestion below zero, or one that would push the outlet above its Maks.
- Changing what the existing red PAR badge means.
- Any money figure (value, cost, margin).

## 4. Approaches considered

- **A. Company-wide settings only.** Simplest; every outlet gets the same 3-day lead time, so far outlets
  (for example Makassar) are under-suggested.
- **B. Company-wide settings plus a per-outlet lead-time override (chosen [OWNER]).** One optional field
  on the outlet; blank means the company default. Cover days and safety stock stay company-wide.
- **C. Every number per outlet and product.** Most precise, far too much to maintain for 40 outlets x
  hundreds of variants. Dropped.

## 5. Definitions

All per outlet + product + variant size. Average daily sales and in transit are **exactly** slice 1's
definitions (`read.StockHealth`, spec 2026-12-02 section 5); slice 2 reuses them, never recomputes them
another way.

- **On hand:** `outlet_variant_stock.stock` (can be negative; treat below 0 as 0 in the formula).
- **Dalam perjalanan (in transit):** slice 1.
- **Diminta (outstanding) [CLAUDE, after the builder check]:** stock asked for but not yet on the road,
  counted once at every step (request -> draft transfer -> in transit -> on hand). It is the sum of:
  1. Permintaan Barang for that outlet in `submitted` or `approved`: `approved_qty` when set (approval
     sets it on every line, possibly 0), else `requested_qty`;
  2. **draft** transfers into that outlet (made from a fulfilled request or by hand): the draft's
     current line quantities, since a draft can be edited after fulfil
     (`write/requisition.go:17`, `write/requisition_repo.go:356`, `write/transfer.go:254-270`);
  3. fulfilled requests whose linked transfer was **cancelled** (they wait to be fulfilled again):
     `approved_qty`.
  Not counted: `draft`, `rejected`, `cancelled` requests, and fulfilled requests whose transfer is
  draft (counted in 2), in transit (counted as Dalam perjalanan) or received (in on hand).
- **Rata-rata jual/hari (avg daily sales):** slice 1.
- **Lead time (L):** the outlet's override when set, else `app_settings.lead_time_days`.
- **Cover days (C):** `app_settings.cover_days`.
- **Safety stock (S):** `app_settings.safety_days` x avg daily sales.
- **Min:** the PAR level when set **[CLAUDE]**; when PAR is blank, the reorder point
  `ceil(avg x (L + safety_days))` (what the outlet needs to last until a delivery arrives, plus the
  buffer). So the low-stock list is useful even before anyone types a PAR. A blank PAR with avg 0 has no
  min.
- **Maks:** the new per outlet + variant level; blank means no maximum.
- **Target:** `ceil(avg x (L + C) + S)`, then raised to Min and lowered to Maks when they are set.
- **Saran (suggested qty):** `max(0, Target - max(on hand, 0) - in transit - outstanding)`, whole units.
- **Stok rendah (low):** on hand <= Min. The existing red badge (on hand <= PAR) keeps its meaning; a
  variant with a computed min (no PAR) is listed but gets no badge **[CLAUDE]**.
- **Stok berlebih (overstock):** Maks set **and** on hand > Maks. "Lebih" = on hand - Maks.

Worked example (owner-facing): 2 sold a day, L 3, C 14, safety 3 days, PAR 10, Maks 50, on hand 8, 6 in
transit, 0 requested: Target = ceil(2 x 17 + 6) = 40, within 10..50; Saran = 40 - 8 - 6 = 26.

## 6. What the user sees

### Stok Produk > outlet stock table (LocationStockView)

- New **Maks** input right after PAR, same size and save behaviour (saved per row; blank clears).
- Saving PAR never clears Maks and the other way round. Maks below PAR is refused with
  "Maks harus sama atau lebih dari PAR." **[CLAUDE]**
- No Saran column here (the table was tuned to fit 1366 px in slice 1). If Maks does not fit at 1366 the
  owner decides which column gives way; nothing is dropped silently.

### Stok Produk > Daftar Stok

The list picker becomes **Stok mati | Stok rendah | Stok berlebih**; outlet filter, search, paging, CSV
and scope rules are the same as Stok mati (restricted Manajer: one covered outlet at a time).

```
Daftar Stok
[Stok rendah v]                Outlet [Semua outlet v]  [Cari...]  [Ekspor CSV]
42 varian · 23 outlet
Outlet Produk       Ukuran SKU     Stok Min      Dlm perj. Diminta Jual/hari Hari pers. Saran
BSD    Amber Oud    50ml   AO-50     3  10 (PAR)     6       0     2,0        1        31
MKS    Tester Musk  5ml    TM-5      0   3 (hitung)  0       0     0,4        0         8
```

- Stok rendah rows sorted by days of inventory, fewest first (runs out soonest), then Saran, largest
  first **[CLAUDE]**. "Min" shows "(PAR)" or "(hitung)" so a computed min is visible.
- Stok berlebih columns: Outlet, Produk, Ukuran, SKU, Stok, Maks, Lebih, Jual/hari, Hari persediaan;
  sorted by Lebih, largest first.
- Clicking a row opens Kartu Stok for that outlet and SKU (as Stok mati does).
- Summary line counts variants and outlets (and, for Stok rendah, total Saran units). No value.

### Pengaturan > Operasional

New card **Saran stok** (beside "Stok mati"), present-only saves like the dead-stock cut-off:
- Lead time (hari): 3, range 1-60.
- Hari cakupan: 14, range 1-90.
- Stok pengaman (hari jual): 3, range 0-30.

### Outlet form (Pengaturan > Lokasi > outlet)

Optional **Lead time (hari)** field, 1-60, placeholder "Default perusahaan: 3"; blank = company default.

## 7. Constraints

- Migration: next free number on origin at merge time (0113 today); additive only
  (`app_settings` three columns with defaults and CHECKs, `outlets.lead_time_days` NULL,
  `outlet_variant_stock.max_level` NULL). Old backend and old Backoffice must keep working against it.
- Every file that mentions `outlet_variant_stock` is classified in `stockSeqAllowlist`
  (`backend/internal/write/stockseq_guard_test.go`); run the full `go test ./...`, not just the package.
- Settings writes stay present-only (`settingsDiff.ts` `PRESENT_ONLY_KEYS`), so an older Backoffice save
  never resets them.
- Scope: existing `scope()` rules; a restricted Manajer never sees an uncovered outlet.
- Speed: each list under 1 s on the load-test DB (about 4.5x real volume), like Stok mati.
- Design: Backoffice "Kertas & Emas" tokens and components only, compared side by side at 1366 and 1440
  with Stok mati and the existing Pengaturan cards. Light theme only.
- No cost/value fields; no PIN; no POS change.

## 8. Left to the builder

- Whether Maks rides on the existing `SetOutletPar` endpoint (present-only fields) or a sibling endpoint,
  as long as PAR and Maks saves never clear each other.
- Query shape (extend `read.StockHealth` or a sibling read that calls it) as long as avg and in transit
  come from the slice 1 code.
- Avg comes from slice 1's unrounded `SoldLast30` / `SellingDays`, never from the rounded display
  value (`read/stock_health_calc.go:3-4`). How the lists filter, sort and total in SQL (or page in Go) is
  the builder's choice within the speed target.
- Maks must not bump the outlet content version the tablets watch (`write/warehouse.go:501`); tablets
  don't use it, so a Maks save must not make them re-pull the catalog.
- Outlet lead time is present-only: an outlet save that omits it (older Backoffice) leaves it as is;
  only an explicit null clears it (`write/outlet.go:40-46` overwrites every field today).
- Tests must pin: outlet live under 30 days; avg 0 with and without PAR; PAR above Maks refused; one
  request walked submitted -> approved -> fulfilled (draft) -> draft edited -> sent -> received, and a
  fulfilled request whose transfer is cancelled, with the units counted exactly once at every step;
  a hand-made draft transfer counted; negative on hand; Saran never above Maks - stock; outlet override
  vs company lead time; a restricted Manajer passing an uncovered outlet gets 403.

### What was chosen (built 2026-12-04)

- **Endpoints:** `PUT /inventory/outlet-max?id=<outlet>` (own endpoint on the no-bump transaction: `OutletPar.ParLevel` is a
  pointer, so riding on `setOutletPar` would clear PAR, and the PAR path bumps the content version) and
  `GET /inventory/stock-levels?kind=low|over` plus `GET /inventory/stock-levels/export` (CSV). The list is a sibling read
  (`read.StockLevels`) that calls slice 1's `StockHealth` for average and in transit. Settings keys `leadTimeDays`,
  `coverDays`, `safetyDays` on the app settings, `leadTimeDays` on the outlet; migration `0113_inventory_min_max.sql`.
- **Rulings R1-R13** (plan, "Rulings"): R1 own Maks endpoint; R2 PAR <= Maks enforced in the upsert (no DB CHECK), same message both
  ways; R3 a calculated Min is capped at Maks; R4 Stok rendah sorts days of inventory ascending (no sales last), then Saran
  descending, then names; Stok berlebih by Lebih descending; R5 keys come from `StockHealth`; R6 copy not in the spec
  (`Lead time harus 1-60 hari.`, `Hari cakupan harus 1-90 hari.`, `Stok pengaman harus 0-30 hari.`, `Maks harus 0 atau lebih.`,
  `kind harus low atau over`); R7 full-word headers, abbreviate only if 1366 overflows (the owner picks); R8 `Jual/hari` one
  decimal, `Hari persediaan` reuses slice 1's label; R9 CSV names and columns (`stok-rendah.csv`, `stok-berlebih.csv`);
  R10 a row click opens Kartu Stok over the last 30 days; R11 `PUT /inventory/outlet-par` gets the same outlet-coverage check as Maks;
  R12 inactive products stay listed, as in Stok mati; R13 the section 6 mock rows corrected to the section 5 formula (31, `3 (hitung)`).
- **Owner's layout choice (2026-12-04, "SKU under product name"):** Daftar Stok drops the separate SKU column in all three lists and shows the SKU as a muted monospace sub-line under the product name; this keeps Stok rendah (11 columns) inside 1366 with realistic data.
- **Owner's layout choice (2026-12-03, "Stack PAR and Maks"):** one column "PAR / Maks" in the outlet stock table, PAR input on top and
  Maks below with small labels, instead of a new column (a new column overflowed 1366 by 104 px).
- **Speed (target 1 s):** the lists run `StockHealth` with `SkipProbes` yes (the dead-stock probes are not needed here); the over
  list pre-filters keys with `OverMaxOnly` (Maks set and stock above it) before computing health; the sales CTE has a static
  `occurred_at >= now - 31 days` bound so the ledger index is used. Warm 0.3-0.7 s on the load DB; the cold first call is 1.0-5.5 s
  (`docs/qa/2026-12-03-inventory-minmax-explain.md`).
- **T7-B:** the export button keeps the shared label "Unduh CSV" (as on Stok mati) instead of "Ekspor CSV".

## 9. Should these levels feed the logistics app? (note, no build now)

Probably yes, later: PAR, Maks and Saran are what a delivery planner needs per outlet. The natural link is
the logistics app **reading** our list endpoint (or a small export) rather than POS pushing requests, so
POS stays the source of stock levels and the logistics app owns deliveries. Decide when that app's API
exists; nothing in this slice blocks either direction.

## 10. Release shape

Backend first (migration, new fields ignored by the old Backoffice), then Backoffice. No OTA.
Rollback: previous backend revision (the migration is additive).
