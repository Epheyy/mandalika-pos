# Jam Ramai, Bandingkan Periode, Riwayat Login: design spec

Status: draft for owner approval (2026-12-02). Branch `claude/reports-loginhist`.
Owner on 2026-12-02: picked these three extras after the auditor's mock-up review, then "go with your
calls and write the spec". Every **[CALL]** below is Claude's call, open to correction.

## 1. Why

- **Jam Ramai (peak hours):** see when customers buy (hour of day x day of week) to plan staffing,
  opening hours and promos. The Dashboard only shows "today by hour", and on the viewer's browser clock.
- **Bandingkan Periode (period comparison):** answer "are we doing better than last month / last year,
  and which outlets and products moved?" without exporting two reports into a spreadsheet.
- **Riwayat Login (login history):** an audit trail of who signed in to the Backoffice and the tablets,
  when, from where, and the failed attempts. Nothing records sign-ins today.

Success: the owner opens each screen on the live Backoffice and the numbers match the existing reports
for the same period and outlet; every sign-in attempt after release shows up in Riwayat Login.

## 2. Order and shape

Three slices, each its own branch, PR, gates and release go-ahead:

1. **Riwayat Login** first **[CALL]**: history only starts on release day, so every day it waits is lost;
   the two reports work on data that already exists whenever they land. Backend + Backoffice + a small
   POS OTA. One migration.
2. **Jam Ramai**: backend read endpoint + Laporan tab. No migration, no POS.
3. **Bandingkan Periode**: backend read endpoint + Laporan tab. No migration, no POS.

## 3. Rules shared by the two reports

- **Business day:** a sale belongs to its shift's opening day (`orders.business_date`, stamped by the
  0059 trigger in the outlet's time zone). Date pickers pick business days, as in every report.
- **Net sales (same as Ringkasan and Performa Sales):** the sales of the period (status `completed`,
  `partially_refunded`, `refunded`; voids are `cancelled` and excluded), each at `total` minus all of its
  refunds. So a later refund lowers the period it was sold in, exactly like Ringkasan today.
- **Transactions:** sales with status `completed` or `partially_refunded` (a fully refunded sale is not
  counted, as in Performa Sales). **Rata-rata keranjang** = net sales / transactions (blank when 0).
- **Outlets:** the app's existing outlet switcher (one outlet or Semua Outlet) and the existing server
  `scope()` rules (coverage, `?outletId=all`). No new multi-outlet picker **[CALL]**.
- **Permission:** `view_reports`, like the other Laporan tabs.
- **Export:** CSV and Excel from the screen with the existing `lib/csvUtils.ts` helpers.
- **Look:** Kertas & Emas light theme only, Indonesian copy, same layout as the existing report tabs
  (Performa Sales is the reference); compared side by side with a neighbouring tab before release.

## 4. Slice 2: Jam Ramai (Laporan > "Jam Ramai")

```
Periode [4 minggu terakhir v]  [dari] - [sampai]     Ukuran: (Transaksi) Penjualan bersih  Rata-rata keranjang
Tampilan: (Rata-rata per hari) Total                                              [Unduh CSV] [Unduh Excel]

Tersibuk: Sabtu 19:00-20:00 - rata-rata 14 transaksi, Rp 6,2 jt

          08  09  10  11  12  13  14  15  16  17  18  19  20  21  22 | Total
Senin      .   1   3   4   6   5   4   4   5   7   9  11  10   6   2 |  ..
...  (cell shade = value, darker gold = busier; hover shows all three measures)
Minggu     ...
Total     ...

Per jam:   Jam | Transaksi | Penjualan bersih | Rata-rata keranjang | % penjualan
Per hari:  Hari | Transaksi | Penjualan bersih | Rata-rata keranjang | % penjualan
```

- **Hour:** the sale's capture time in its outlet's time zone, using the same clock rule as
  `order_business_date` (device time if within [server time - 7 days, + 5 minutes], else server time).
- **Day:** the weekday of the business day. A sale at 00:30 in Friday's late shift is Friday, hour 00
  (footnote under the grid). Columns show only hours that had any sale in the period (no empty night).
- **Rata-rata per hari** (default) **[CALL]**: each cell's total divided by how many times that weekday
  occurs in the period, so a month with five Fridays does not inflate Friday. "Total" shows raw sums.
  Rata-rata keranjang is a ratio and is the same in both views.
- **Periode presets [CALL]:** 7 hari terakhir, 4 minggu terakhir (default, every weekday 4 times),
  Bulan ini, Bulan lalu, Pilih sendiri. Max 366 days.
- **Server:** one endpoint returns (weekday, hour) cells with transactions and net sales for the scope,
  plus the weekday occurrence counts. Aggregation is done in SQL in the outlet's zone; the browser never
  buckets by its own clock. Existing indexes `orders(outlet_id, business_date)` / `(business_date)` serve it.
- Empty period: the existing empty state ("Belum ada penjualan pada periode ini").

## 5. Slice 3: Bandingkan Periode (Laporan > "Bandingkan Periode")

```
Periode A [Bulan ini s.d. hari ini v] 1-2 Des 2026     vs     Periode B [Hari yang sama bulan lalu v] 1-2 Nov 2026

[Penjualan bersih]   [Transaksi]   [Rata-rata keranjang]   [Item terjual]
 A Rp 41,2 jt         A 318         A Rp 129.600            A 402
 B Rp 37,9 jt         B 301         B Rp 125.900            B 388
 +8,7% (green)        +5,6%         +2,9%                   +3,6%

Per outlet (only with Semua Outlet):  Outlet | Penjualan A | Penjualan B | Selisih | % | Transaksi A | B | Keranjang A | B
Per produk:  [cari produk]  Urutkan: Naik terbesar / Turun terbesar / Penjualan A
             Produk | Qty A | Qty B | Penjualan A | Penjualan B | Selisih | %        (first 50, "Tampilkan semua")
                                                                               [Unduh CSV] [Unduh Excel]
```

- **Periode A presets:** Hari ini, Kemarin, 7 hari terakhir, Bulan ini s.d. hari ini (default),
  Bulan lalu, Pilih sendiri.
- **Periode B choices [CALL]:** "Periode sebelumnya" (same length right before A, the Dashboard's
  `prevInterval` rule), "Hari yang sama bulan lalu" (default; Dec 1-2 vs Nov 1-2, a fair month-to-date
  comparison; days past the end of a shorter month are clamped), "Tahun lalu" (same dates a year back),
  "Pilih sendiri". Both periods max 366 days.
- **Change:** Selisih = A - B; % = (A - B) / B, shown as "baru" when B is 0 and A is not, blank when
  both are 0. Up is green, down is red (semantic colours from the theme).
- **Per produk:** follows Ringkasan's top-products rule exactly: grouped by product, quantity net of
  refunded units, revenue = line subtotal pro-rated for refunded units (line amounts, not allocated
  across order-level discounts, documented on screen as "nilai baris"). All products that sold in A or B.
- **Per outlet:** every outlet in scope that sold in A or B; hidden when one outlet is selected.
- **Server:** one endpoint taking both ranges and the scope; returns totals, per-outlet and per-product
  rows for A and B. The A totals equal Ringkasan's for the same period and outlet (tested).

## 6. Slice 1: Riwayat Login (Sistem > "Riwayat Login")

### What is recorded

One row per sign-in attempt that reaches the login code (`POST /api/v1/auth/login`; the Backoffice and
the POS both use it):

| Field | Source |
|---|---|
| time | server time |
| result | Berhasil / Gagal |
| reason (failures) | `wrong_password` "Password salah", `unknown_email` "Email tidak terdaftar", `rate_limited` "Terlalu banyak percobaan" (5-minute IP+email limit), `account_locked` "Akun dikunci sementara" (30 failures in 15 minutes), `password_changed` "Password baru saja diubah" (a reset raced the sign-in), `server_error` "Gangguan server" |
| account | user id + display name and email snapshots (no foreign keys, like the 0102 lookup log, so rows outlive a deleted user) |
| typed email | for `unknown_email` only, and only if it looks like an email (one `@`, no spaces, at most 254 chars); otherwise "(bukan format email)", because people sometimes type their password in the email box **[CALL]** |
| app | Backoffice / POS / Lainnya, from the request's `Origin` header: the Capacitor origins (`https://localhost`, `capacitor://localhost`) are POS, the configured `CORS_ORIGINS` are Backoffice, anything else (scripts, tools) is Lainnya **[CALL]**. Works for old tablets too, no OTA needed. |
| terminal + outlet | POS only, after the OTA: the tablet sends its device id and bound outlet; the server keeps them only if that pair is registered in `pos_devices`, and then shows the device code (e.g. the receipt-number code) and the outlet. Unregistered or unverified pairs are stored as "tidak terverifikasi" with no outlet, so nobody can plant rows in another outlet's view. |
| device | User-Agent, cut to 256 characters, shown as a short summary (browser + OS, or the Android model) |
| IP | `clientip.ClientIP(r)` only (never chi RealIP / raw headers) |

Never stored: passwords, password hashes, access or refresh tokens, refresh ids, the raw request body.
Not recorded **[CALL]**: requests the outer 10-per-minute-per-IP limiter blocks before the login code
(logging them would let an attacker fill the table), malformed bodies (no identity), token refreshes and
sign-outs (non-goal for now).

### Behaviour of the sign-in itself

- What the person sees does not change: same status codes, same "invalid email or password" for both
  wrong password and unknown email. Telling those two apart happens only inside the server (a wrapped
  error that still `errors.Is(ErrNotFound)`).
- The row is written after the outcome is decided, before the response, with a short timeout. If the
  write fails, the sign-in still succeeds or fails exactly as it would have; the failure is logged
  (`slog`) **[CALL: availability over audit completeness]**.

### Who sees what

- New permission `view_login_history` "Lihat Riwayat Login" (admin always has it).
- Granted in the migration to current managers and manager-named custom roles, and ticked by default
  for new Manajer accounts, the way 0104 handled Kelola Sales **[CALL]**.
- **Admin:** every row. **Manajer with the permission:** only POS rows whose verified outlet is in their
  coverage (a Semua Outlet manager: every POS row with a verified outlet). Backoffice rows, rows without
  a verified outlet and unknown-email rows are admin only **[CALL]**. The server enforces this; the
  Backoffice only hides.

### The screen

Sistem > **Riwayat Login**, laid out like "Log Pencarian Outlet Lain" (the closest existing log screen):

```
Periode [7 hari terakhir v]  Hasil [Semua v]  Aplikasi [Semua v]  Outlet [Semua v]  [cari email / nama / IP]
                                                                                    [Unduh CSV] [Unduh Excel]
Waktu            | Akun                | Hasil                  | Aplikasi | Outlet / Terminal | Perangkat        | IP
02 Des 14:05:11  | Rey SPV (rey@...)   | Berhasil               | POS      | BSD / BSD-02      | Android 13 (SM-X)| 36.x.x.x
02 Des 14:04:50  | rey@...             | Gagal - Password salah | POS      | BSD / BSD-02      | ...              | ...
```

Newest first, paged like the other lists; export takes the whole filtered set (server cap 10,000 rows,
with a note when capped). Retention note under the table: "Riwayat disimpan 180 hari."

### Retention

- `app_settings.login_history_days`, default **180** days, allowed 30-730, edited in
  Pengaturan > Operasional by an **admin only** (others see it read-only) **[CALL: 180 days covers a
  half-year audit look-back; admin-only so nobody else can shorten the trail]**.
- Old rows are deleted in small batches from the sign-in path at most once an hour per server instance
  (Cloud Run has no reliable background ticker; the refresh-token sweep set that precedent). The list
  never shows rows older than the setting even before they are deleted.

### Release order (the one sharp edge)

The login endpoint rejects unknown body fields (`httpx.Decode` uses `DisallowUnknownFields`). A POS that
sends its device id to an older backend would get "invalid body" and could not sign in.
- Order: backend (migration + recording + list endpoint) -> Backoffice (screen + setting) -> POS OTA.
- The POS sends the device fields and, if the answer is exactly 400 "invalid body", retries once without
  them, so a later backend rollback can never lock cashiers out **[CALL]**.
- The backend alone already records app, account, result, reason, device summary and IP for every
  tablet and browser; the OTA only adds terminal + outlet.

## 7. Approaches considered

- **Jam Ramai.** (A, picked) server aggregation by weekday x hour in each outlet's zone. (B) send raw
  sales to the browser and bucket there, as the Dashboard does: wrong clock for WITA/WIT outlets and
  heavy for a month of 40 outlets. (C) an hourly roll-up table: premature at ~600 sales/day.
- **Bandingkan Periode.** (A, picked) one endpoint taking two ranges. (B) call Ringkasan twice from the
  browser: it has no per-outlet split and only a top-N product list. (C) a generic "compare any report"
  framework: more than asked.
- **Riwayat Login.** (A, picked) a dedicated table written by the login handler. (B) query Cloud
  Logging from the Backoffice: no query path from the app, retention owned by GCP, IP trust unclear.
  (C) a general audit table for all events: broader than asked; can follow later.

## 8. Goals, non-goals, anti-goals

- **Goals:** the three screens above, numbers matching the existing reports, every sign-in attempt that
  reaches the login code recorded with the right IP.
- **Non-goals:** sign-outs and token refreshes in the history; a "last sign-in" column on Pengguna;
  alerts on repeated failures; fixing the Dashboard's browser-clock hourly chart; product-size breakdown
  in the comparison; multi-select outlets; cost or margin figures.
- **Anti-goals:** any change to what a person sees when signing in; any secret in the table; any way
  for a manager to see another outlet's or the Backoffice's sign-ins; report totals that disagree with
  Ringkasan for the same period and outlet.

## 9. Constraints

- Client IP only from `internal/clientip`; never chi `RealIP` (a test guards it).
- The auth slice needs an Opus review (auth + client-IP trust), per AGENTS.md.
- One migration (slice 1): `login_events` table + indexes on time and (outlet, time), the
  `app_settings.login_history_days` column, the permission grants. The inventory-reports session is also
  adding a migration: take the next free number on `origin/prod-hardening` right before merging.
- New top-level tests in `internal/api` / `internal/codegen` must be listed in
  `scripts/ci/codegen_gate.py`.
- Any `package.json` change ships with `pnpm-lock.yaml`.

## 10. Known gap found while designing (not in scope)

`Store.Authenticate` returns early for an unknown email without hashing a password, so an unknown email
answers measurably faster than a wrong password (email enumeration by timing). Pre-existing; worth a
small separate fix (verify against a dummy hash).

## 11. Left to the builder

Endpoint names and shapes, SQL, component split, chart vs CSS-grid heatmap, paging size, exact copy
for empty states and the footnotes (Indonesian), the user-agent summary parser, the purge batch size.
