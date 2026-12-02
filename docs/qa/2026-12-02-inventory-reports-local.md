# Inventory reports: local walkthrough and dead-stock proof (2026-12-03)

Local stack only (roletest DB on :5433, backend :8080, Backoffice :5174, Chromium via Playwright, 1366 and 1440 px,
light theme). Branch `claude/inventory-reports`. Login used a localhost-only test admin created for this run;
nothing ran against run.app or pages.dev. The saved cut-off was 90 throughout except during check 4 (set to 45 and back).

## Part A: dead-stock proof with backdated data

Fixture: `docs/qa/2026-12-02-inventory-reports-deadstock-fixture.sql` (outlet `QA Stok Mati`, 8 variants, ledger rows
backdated relative to now; run once, see its header). "Now" is 2026-12-03, outlet zone Asia/Jakarta. Variant ids end
in the number shown.

| # | Variant | Ledger story | Expected (N=30 / N=90) | API result (N=30 / N=90) |
|---|---|---|---|---|
| 01 | QA Dead Lama | stocked 120 d ago, last sale 100 d ago | dead / dead | dead / dead, daysSinceSale 100 |
| 02 | QA Laku Baru | stocked 120 d ago, sale 10 d ago | not / not | not / not, 10 d, sold30 1 |
| 03 | QA Restock 45 Hari | ran out 100 d ago, restocked 45 d ago | dead / not (stocked-spell rule) | dead / not; list shows stockedSince 45 d ago |
| 04 | QA Belum Terjual (long name and SKU) | stocked 120 d ago, never sold | dead / dead, "Belum pernah terjual" | dead / dead, lastSoldAt null |
| 05 | QA Void Saja | the only sale (5 d ago) was voided | dead / dead, never sold | dead / dead, lastSoldAt null, sold30 0 |
| 06 | QA Giveaway | sale 100 d ago, giveaway item 5 d ago | not / not, last sold stays 100 d | not / not, daysSinceSale 100, sold30 1 |
| 07 | QA Stok Baru 20 Hari | first stocked 20 d ago, never sold | not / not (new stock) | not / not |
| 08 | QA Jual 45 Hari | sale 45 d ago | dead / not | dead / not |

Brief cases: (1) dead = 01, (2) sale inside N = 02, (3) restocked spell = 03, (4) never sold = 04, (5) void = 05 and
giveaway = 06 (both built; the giveaway counts as movement for the cut-off but not as "last sold").

Excerpts (token omitted), `GET /api/v1/inventory/stock-health?locationType=outlet&locationId=<QA outlet>&deadDays=N`:

```
deadDays=30  01 dead=true daysSinceSale=100 | 02 dead=false daysSinceSale=10 sold30=1 | 03 dead=true daysSinceSale=100
             04 dead=true lastSoldAt=null | 05 dead=true lastSoldAt=null sold30=0 | 06 dead=false daysSinceSale=100 sold30=1
             07 dead=false | 08 dead=true daysSinceSale=45
deadDays=90  01 true | 02 false | 03 false | 04 true | 05 true | 06 false | 07 false | 08 false
no deadDays  identical to 90 (the saved value)
```

`GET /api/v1/inventory/dead-stock?outletId=<QA outlet>&deadDays=N&limit=50`:

```
deadDays=30  meta.total 5, summary {outlets 1, units 52, variants 5}, savedDeadDays 90
             order: Belum Terjual (never sold) > Void Saja (never sold) > Dead Lama (100 d)
                    > Restock 45 Hari (100 d, stockedSince 2026-10-19) > Jual 45 Hari (45 d)
deadDays=90  meta.total 3, summary {outlets 1, units 38, variants 3}: Belum Terjual, Void Saja, Dead Lama
```

All eight rows match the expected column. Not covered here: refunds against a counted sale and sales at another outlet
(covered by the Go integration tests in `backend/internal/handlers/inventory_reports_*_test.go`).

## Part B: browser checklist (outlet view, 1366 px)

| # | Check | Result |
|---|---|---|
| 1 | Load: one getStockHealth request, no deadDays | PASS with a dev-mode note. The URL carries no deadDays. Two identical GETs fire in the same millisecond, but so does every polled query on the page (auth/refresh 2, outlets 3, location-stock 2, last-counted 2, settings/app 2): React StrictMode runs effects twice under `vite dev`. Not checked against a production build. |
| 2 | Toggle on, change picker: no "Tidak ada hasil" while refetching | PASS. Health request delayed 2 s, page text sampled every 80 ms (38 samples): never "Tidak ada hasil". 3 rows at 90 d, 5 rows at 30 d, as the API. |
| 3 | Health request fails | PASS. Request aborted: 8 rows stay, Hari persediaan and Dalam perjalanan show a dash, toggle disabled, no empty state. The picker is hidden while no saved value is known. |
| 4 | Saved 45: pick another value, 45 stays | PASS. Saved 45 through Pengaturan; picker started at 45 with options 30/45/60/90/180/365; after picking 180 the list still had 45; back to 45 worked. Saved value reset to 90 afterwards. |
| 5 | "Stok mati" chip after the name | PASS. The chip follows the name inline. In an extremely squeezed name column (long-name row) it wraps to "Stok / mati" on two lines; see concerns in the report. |
| 6 | No sideways scroll at 1366 | PASS for the page (document 1366 = 1366). The table's own `overflow-x-auto` wrapper scrolls 20 px (982 vs 962) only while the 47-character SKU row is present. Without that row, or with real SKUs (longest local SKU 12 characters), none. `break-all` on the SKU cell removes the scroll but squeezes every SKU to 6 characters per line, so it was reverted. |
| 7 | Warehouse: only "Dalam perjalanan" added | PASS. Headers Produk, Ukuran, SKU, Stok, Dalam perjalanan, Aksi; no toggle, picker or chip; the row with an inbound transfer shows 3. |
| Plus | Pengaturan card, Pergerakan Total, Daftar Stok | PASS. Pengaturan saves 45 and the DB holds 45. Pergerakan Total over 8 SKUs: Masuk +95, Penjualan -16, Refund +1, Hadiah -1, Saldo Akhir 79, "Sesuai", equal to the column sums of the eight rows. Daftar Stok: 3 rows at 90 d, summary "3 varian · 38 unit · 1 outlet", equal to the API. Outlet table shows Dalam perjalanan 6 on QA Laku Baru. |

## Part C: side by side (`docs/qa/2026-12-02-inventory-reports-shots/`)

| New screen | Existing reference | Verdict |
|---|---|---|
| `outlet-stok-1366.jpg`, `outlet-stok-1440.jpg` | `ref-ikhtisar-1366.jpg`, `ref-ikhtisar-1440.jpg` (same tab, matrix view) | Same fonts, card, header row, pill tabs and badge tones. DRIFT FIXED (round 0): the cut-off picker was a bare select; now `fieldClass w-28!`. DRIFT FIXED (round 1): the "Hanya stok mati" control was a bare native checkbox; it is now the shared `Switch` (size sm), the established toggle used on Produk, Promosi and Pelanggan. See the PAR note below. |
| `daftar-stok-1366.jpg`, `daftar-stok-1440.jpg` | `ref-pergerakan-1366.jpg`, `ref-pergerakan-1440.jpg` (FilterBar screens) | Pass. Same FilterBar pills, summary line, card table and pager. |
| `pergerakan-total-1366.jpg`, `pergerakan-total-1440.jpg` | `ref-pergerakan-1366.jpg`, `ref-pergerakan-1440.jpg` | Pass. Total row is bold, with the same number tones and header style. The existing table already scrolls sideways at 1366 (Saldo Akhir and Cek saldo cut off); unchanged. |
| `pengaturan-1366.jpg`, `pengaturan-1440.jpg` | the "Pengaturan shift" and "Persetujuan stok" cards in the same screenshots | Pass. Heading, radius and spacing match; the field is a bold label above an input where the neighbouring cards use a toggle row, which is expected for a number field. |

### PAR input and Aksi button (fix round 1)

Before: at 1366 the PAR input in the outlet table was squeezed to about 25 px (an empty pill) because the two new columns took its width
(`fieldClass` sets `w-full`, which beat `w-20`), and the Aksi button wrapped to two lines.
After: the PAR input is `w-20! min-w-20` (80 px, same `fieldClass py-1.5` style as on base commit 9ece8738) and shows its placeholder; the Aksi button
no longer wraps. Round 1 let the table wrapper scroll (catalog rows 1016 vs 962).

Round 2 (`fix(backoffice): fit the outlet stock table at 1366`): Hari persediaan now shows the rate and the last-sold text on two lines that can wrap,
and the "Stok mati" chip sits in a flex-wrap container as a non-wrapping unit (it drops under the name instead of breaking inside itself).
Measured scrollWidth / clientWidth (px): at 1366 short rows 962/962, catalog "24HOURS" rows 962/962, the "QA " set (with the 47-character SKU row) 992/962,
all 70 rows 1004/962 (only the test SKU scrolls); at 1440 every set 1035/1035. Aksi is fully visible, one line, on rows without the long SKU.
Round 3 (`fix(backoffice): no mid-word breaks in the outlet stock table`): SKU and the two Hari persediaan lines are `whitespace-nowrap`; because that
made the table 21-31 px too wide at 1366, the row action is icon-only below 1440 px (38 px, `aria-label` and `title` "Stok masuk/keluar") and shows the text from 1440 px.
Measured scrollWidth / clientWidth: 1366 "-50" set 962/962, catalog rows 962/962 (Aksi fully visible); 1440 "-50" and catalog 1035/1035 with the text button.
Sets containing the 47-character SKU scroll (1366: 1169/962; 1440: 1276/1035), as allowed.
`outlet-stok-*.jpg` use the search "-50" (seven short rows, no long SKU) to show the fit.
`ref-pergerakan-1440.jpg` is now a real top-of-page reference (it was a copy of the Total shot).

## Not verified

- A production build (check 1 without StrictMode), 1920 px, touch devices, dark theme (light only by rule).
- Refund and cross-outlet cases through the browser.
- CSV downloads (the buttons show "Unduh CSV · 3" and "· 8"); the files were not opened.
