# Inventory min/max: local walkthrough and side-by-side check (2026-12-03/04)

Local stack only (roletest Postgres on :5433, database `mandalika_pos`, backend :8080, Backoffice :5174, Chromium via Playwright at 1366 and
1440 px, light theme). Branch `claude/inventory-minmax`. Two localhost-only test admins with a generated password were created for the run
and deleted afterwards; nothing ran against run.app or pages.dev. Fixture: `docs/qa/2026-12-03-inventory-minmax-fixture.sql` (two outlets,
11 products with realistic names, ledger backdated from now(); "QA MM BSD" has 29 selling days, "QA MM Bali" 10). The fixture sets no PAR,
Maks or settings; the walkthrough does.

## Part A: walkthrough

Defaults at the start: Lead time 3, Hari cakupan 14, Stok pengaman 3.

| # | Step | Evidence |
|---|---|---|
| 1 | Saran stok settings through Pengaturan > Operasional: 4 / 21 / 2, Simpan perubahan | `PUT /settings/app` `{leadTimeDays:4, coverDays:21, safetyDays:2}` -> 200. Amber Oud BSD (sold 58 in 29 days, on hand 8): Min 12, Target 54, Saran 46. Restored to 3 / 14 / 3: Min 12, Target 40, Saran 32 (the spec worked example Target 40). |
| 2 | PAR / Maks through the outlet stock table (Vanilla Musk, BSD) | PAR 10 -> `PUT /inventory/outlet-par` 200; Maks 5 under PAR 10: no request, red message `Maks harus sama atau lebih dari PAR.`, the box returns to empty; Maks 25 -> `PUT /inventory/outlet-max` 200; PAR 30 over Maks 25: the same message, PAR returns to 10. |
| 3 | The same refusals straight at the API (server side) | `PUT outlet-max` maxLevel 5 with PAR 10 -> 400 `{"error":"Maks harus sama atau lebih dari PAR."}`; `PUT outlet-par` parLevel 30 with Maks 25 -> 400, the same message. Afterwards PAR 10 / Maks 25 unchanged. |
| 4 | More PAR / Maks by API | BSD: Rose Santal PAR 5 + Maks 20, Kamboja PAR 4, Melati Maks 20, Sandalwood Maks 30, Citrus Noir Maks 60; Bali: Vanilla Maks 15, Hair Mist Maks 5. All 200. |
| 5 | Outlet lead time override: Edit outlet QA MM Bali, Lead time (hari) 7 | Placeholder `Default perusahaan: 3`. `PUT /outlets/<id>` with `leadTimeDays: 7` -> 200. Bali Amber Oud (sold 20 in 10 days, on hand 2): Min 20, Target 48, Saran 46, row `leadTimeDays` 7; BSD rows keep 3. |
| 6 | One Permintaan Barang, BSD Amber Oud (on hand 8, Target 40), read on Stok rendah after every step | below |

Step 6, submitted by admin 1, approved, fulfilled and edited by admin 2 (the requester cannot approve):

| After | Dalam perjalanan | Diminta | Stok | Saran |
|---|---|---|---|---|
| baseline | 0 | 0 | 8 | 32 |
| draft PB for 20 (created) | 0 | 0 | 8 | 32 |
| submitted | 0 | 20 | 8 | 12 |
| approved 15 of 20 | 0 | 15 | 8 | 17 |
| fulfilled (draft transfer TRF-00003, 15) | 0 | 15 | 8 | 17 |
| draft transfer edited to 12 | 0 | 12 | 8 | 20 |
| sent | 12 | 0 | 8 | 20 |
| received 12 | 0 | 0 | 20 | off the list (20 > Min 12) |

The 15 units are never counted twice (PB and its draft transfer), and the in-transit 12 leave Diminta the moment the transfer is sent.
Not walked here (covered by `inventory_reports_minmax_test.go`): a fulfilled PB whose transfer was cancelled and re-fulfilled, a hand-made
draft transfer, rejected and cancelled PBs.

State used for the screenshots: Amber Oud BSD with a submitted PB for 10; Hair Mist BSD with 6 in transit; Amber Oud Bali with a draft transfer
of 20 (Diminta 20); the outlet "QA Stok Mati" from slice 1 was switched off while shooting and switched back on.

## Part B: side by side (`docs/qa/2026-12-03-inventory-minmax-shots/`)

Every new screen is shown beside the existing element it should match, same viewport.

| Shot | Reference in the same image | Verdict |
|---|---|---|
| `daftar-stok-1366.jpg`, `daftar-stok-1440.jpg` | Stok rendah and Stok berlebih above the existing Stok mati | Same pill tabs, FilterBar, summary line, card table, header style (small caps grey), bold product, mono SKU, number tones. No drift in style. DENSITY note below. |
| `stok-rendah-nama-panjang-1366.jpg` | (worst case, OLD layout with a SKU column; superseded) a 76-character name | Taken before the owner moved the SKU under the product name (2026-12-04); kept for history only. Current worst case (104-char name + 64-char SKU without spaces) overflows and clips Saran; realistic data fits, see daftar-stok-1366/1440.jpg. |
| `pengaturan-1366.jpg`, `pengaturan-1440.jpg` | Persetujuan stok and Stok mati cards above Saran stok | Same card radius, heading, label weight, input and hint style. Pass. |
| `form-outlet-1366.jpg`, `form-outlet-1440.jpg` | Zona Waktu above Lead time (hari) | Same bold label, input radius and hint style. Pass. |
| `par-maks-1366.jpg`, `par-maks-1440.jpg` | slice 1's outlet table (PAR alone) below | PAR and Maks stack with small grey labels; same input style as before. Pass. |
| `maks-ditolak-1366.jpg` | (the refusal) | Red message above the table, the box returns to the saved value. |

Drift fixed: none needed (no Backoffice code change in this task).

### Notes for the owner

- **Daftar Stok density (owner's choice 2026-12-04: SKU under the product name in all three lists):** the shared `identityColumns` no longer has a SKU
  column; the SKU is a muted monospace sub-line (`text-xs text-gray-500`, no wrap) under the bold product name, `—` when empty. CSV exports keep their `sku`
  column; search still matches the SKU. Re-measured on the mocked harness (4 rows, names of 28-31 characters, SKUs like `MDL-EDP-AMBR-50`, outlets like
  `Mandalika Grand Indonesia`, Pondok Indah Mall 2, Bintaro Xchange): table scrollWidth/clientWidth 1009/1009 at 1366 and 1083/1083 at 1440 for Stok mati,
  Stok rendah and Stok berlebih; the Saran header's right edge equals the box edge (fully visible, no clipping). Row heights at 1366: Stok mati 81, Stok rendah 85,
  Stok berlebih 61; at 1440: Stok mati 65-81, Stok rendah 81, Stok berlebih 61. Worst case (104-character name with spaces, 64-character SKU without
  spaces): Stok mati fits (1009/1009, 1083/1083), Stok berlebih 1043/1009 at 1366 (fits at 1440), **Stok rendah 1246 px in 1009 / 1083 (Saran clipped at both widths)**;
  rows 84-100 px. Realistic data does not reach that.
- **Stacked PAR / Maks** makes the outlet-table rows about 150 px tall (they were about 60 with PAR alone). It fits: scrollWidth/clientWidth
  961/961 at 1366 and 1035/1035 at 1440 for every search tried (Mandalika, Flamboyan, Performance, -50, -100). A deliberately long 27-character
  SKU (`MDL-LTD-EXT-AMBR-ROYALE-100`) pushed the table to 985-996 / 961 at 1366 (sideways scroll, Aksi clipped); a 17-character SKU fits. Slice 1 saw the same with a 47-character SKU.
- Daftar Stok lists: no horizontal scroll, document width equals the viewport at 1366 and 1440.

## Not verified

- A production build (this ran under `vite dev`), 1920 px, touch devices, dark theme (light only by rule).
- CSV files were not opened in this run (covered by the Go tests and the Chromium test).
- The cold first call of Stok rendah on real hardware (see the speed note, `docs/qa/2026-12-03-inventory-minmax-explain.md`).
- A restricted Manajer in the browser (covered by `levels_http_scope` in the Go tests).
