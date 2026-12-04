# Jam Ramai, Bandingkan Periode, Riwayat Login: design spec

Status: APPROVED by the owner 2026-12-02 ("Approve spec"). Branch `claude/reports-loginhist`.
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
- **Net sales:** the sales of the period (status `completed`, `partially_refunded`, `refunded`; voids are
  `cancelled` and excluded), each at `total` minus all of its refunds, so a later refund lowers the period (and
  hour) it was sold in. This is `ReportSummary.totalSales`. **Correction (Opus plan review 2026-12-03):** it is NOT
  what the Ringkasan dashboard's "Penjualan" or Laporan Unduh's "Penjualan Bersih" show (those subtract refunds on the
  refund day, `netSales`); the two differ when a refund falls outside the period. **Owner 2026-12-03 ("Yes, build
  it"):** Jam Ramai uses this per-sale rule (footnote "Refund dikurangkan dari jam penjualannya."). For Bandingkan
  Periode the recommendation is Ringkasan's refund-day rule, so its numbers match Ringkasan; confirm when it is planned.
  **Owner 2026-12-03 ("Ringkasan rule"):** Bandingkan Periode uses Ringkasan's `netSales` (refunds on the refund day);
  its totals equal `ReportSummary.netSales` / `.totalOrders` for each period and outlet.
- **Transactions:** sales with status `completed` or `partially_refunded` (a fully refunded sale is not
  counted). This is exactly Ringkasan's "Transaksi" (`total_orders` in `read/reports.go`) and Performa
  Sales' count (checked in source 2026-12-02). **Rata-rata keranjang** = net sales / transactions
  (blank when 0).
- **Totals must equal Ringkasan** for the same period and outlet; a test pins net sales and transactions
  of both new reports against `ReportSummary` on the same fixture.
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
  `order_business_date`: `orders.client_created_at` if it lies within [`created_at` - 7 days,
  `created_at` + 5 minutes], else `created_at`. The zone is the outlet's current `outlets.timezone`
  **[CALL]**: zones almost never change; if one does, older hours shift by the zone difference while
  their business day (frozen at write time) stays. No stored hour column, no migration.
- **Day:** the weekday of the business day. A sale after midnight in a late shift stays on its business
  day and sits after 23, not before 08: a sale at 00:30 in Friday's shift is Friday, column "24"
  (hour = 24 + h when the capture's calendar day in the outlet zone is after the business day; footnote
  "24 = lewat tengah malam, masih shift hari itu"). Columns run continuously from the first to the last
  hour with any sale in the period (no gaps inside, no empty night around it).
- **Rata-rata per hari** (default) **[CALL]**: each cell's total divided by how many times that weekday
  occurs in the period (calendar days, not "days with sales"), so a month with five Fridays does not
  inflate Friday. Under Semua Outlet it is the chain's average per calendar day; an outlet opened
  mid-period lowers the averages of the days before it opened (pick a period after opening to avoid
  that). "Total" shows raw sums. Rata-rata keranjang is a ratio and is the same in both views. The
  Total row/column follow the same view.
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
- **Change:** Selisih = A - B; % = (A - B) / |B| (see the section 5 notes), shown as "baru" when B is 0 and A is not, blank when
  both are 0. Up is green, down is red (semantic colours from the theme).
- **Any two ranges are computed [CALL]:** each period shows its length in days; when the lengths differ
  a note says so ("Periode A 2 hari, Periode B 7 hari"); overlapping ranges are allowed with a note.
  Presets resolve in the browser to business-day dates like the other report pickers; the server
  takes plain dates.
- **Item terjual:** the sum of the per-product quantities (same rule as below), so the KPI and the
  product table agree.
- **Per produk:** follows Ringkasan's top-products rule (`prod` in `read/reports.go`): only sales with
  status `completed` / `partially_refunded` (fully refunded sales drop out, like the transaction count),
  grouped by product, quantity net of refunded units, revenue = line subtotal pro-rated for refunded
  units, a fully returned line of a part-refunded sale left out. Line amounts are not allocated across
  order-level discounts, so the product column can add up to more than net sales; the screen says
  "nilai baris, sebelum diskon transaksi". All products that sold in A or B, not only a top 10.
- **Per outlet:** every outlet in scope that sold in A or B; hidden when one outlet is selected.
- **Server:** one endpoint taking both ranges and the scope; returns totals, per-outlet and per-product
  rows for A and B. The A totals equal Ringkasan's for the same period and outlet (tested).

### Built behaviour worth knowing (Bandingkan Periode)

- **Refund note under the tiles:** besides "Refund dikurangkan pada hari refund, sama seperti Ringkasan." the tab
  says "Item terjual dan Per produk: unit yang direfund dikurangkan dari periode penjualannya." (the product rule takes
  partially refunded units off the sale's own period and leaves fully refunded sales out).
- **% change uses |B|:** % = (A - B) / |B|. A negative B (an outlet whose only activity in B was refunds) still reads
  "up" when A is higher; the sign of the change follows A - B, never the sign of B. B = 0 stays "baru" / blank as above.
- **"Hari yang sama bulan lalu" / "Tahun lalu" (owner call):** both ends of A move back one month (12 months for
  Tahun lalu) and each clamps to the target month's last day. B's end becomes the target month's LAST day only when A
  is whole months (A.from is day 1 AND A.to is the last day of its month). Examples: 1-30 Nov -> 1-31 Oct (whole
  months, so the end is Oct 31, not Oct 30); 28 Feb (one day) -> 28 Jan; 22-28 Feb -> 22-28 Jan; 29-31 Mar ->
  28 Feb (one day, both ends clamp to Feb 28).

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
| typed email | for rows without a matched account (`unknown_email`, `rate_limited`, `account_locked`, a lookup `server_error`), and only if it looks like a real address (no spaces, one `@`, a dotted domain ending in letters, at most 254 chars); otherwise "(bukan format email)", because people sometimes type their password in the email box and passwords like `Mandalika@2024` contain an `@` **[CALL; tightened after the Opus plan review 2026-12-02]** |
| app | Backoffice / POS / Lainnya, from the request's `Origin` header: the Capacitor origins (`https://localhost`, `capacitor://localhost`) are POS, the configured `CORS_ORIGINS` are Backoffice, anything else (scripts, tools) is Lainnya **[CALL]**. Works for old tablets too, no OTA needed. |
| terminal + outlet | POS only, after the OTA: the tablet sends its device id and bound outlet. The server keeps the outlet and shows the device code (the receipt-number code) only if that pair is registered in `pos_devices` **and** the account is known and covers that outlet **[CALL]**. Otherwise the row is "tidak terverifikasi" with no outlet. Device ids are not secrets, so to plant a row in an outlet's view someone would need a registered device id plus the email of a person covering that outlet; such a row is then a real attempt on that person's account, which that outlet's manager should see. |
| device | User-Agent, cut to 256 characters, shown as a short summary (browser + OS, or the Android model) |
| IP | `clientip.ClientIP(r)` only, the full address (never chi RealIP / raw headers) |

Never stored: passwords, password hashes, access or refresh tokens, refresh ids, the raw request body.
Not recorded **[CALL]**: requests the outer 10-per-minute-per-IP limiter blocks before the login code
(logging them would let an attacker fill the table), malformed bodies (no identity), token refreshes and
sign-outs (non-goal for now).

Failure rows are capped **[CALL]**, the way the 0102 lookup log caps its rate-limited rows:
- `rate_limited` / `account_locked`: the first 5 refusals per limiter key and window are written, the
  rest are not.
- All failure rows from one IP bucket: at most 30 per 15 minutes are written (unknown emails each get
  their own limiter key, so the per-key cap alone would not stop one IP cycling through made-up emails);
  beyond that a counter goes to the server log, not the table.
- All failure rows together: at most 500 per 15 minutes across every IP. The outer limiter and the per-IP
  cap are both keyed on the IP, and an attacker can rotate addresses cheaply (a proxy pool, IPv6), so only
  a global cap bounds the table: at most 48,000 failure rows a day in the worst case. During such a flood
  later failures are counted in the server log instead of the table.
- Successful sign-ins are always written. Failure rows that matched a real account (wrong password,
  password changed, server error with a known user) are never capped: they are bounded by the per-account
  lock (30 failures per 15 minutes per account). Only rows without a matched account are capped as above
  (changed during build 2026-12-02, ruling R3/R5).
(Corrected after the Opus plan review 2026-12-02: an earlier draft claimed the per-IP limits bounded the
total, which is false under address rotation.)

The Aplikasi label comes from the `Origin` header, which a script can fake. It is a hint, not proof;
access to rows never depends on it (managers' rows depend on the verified device + outlet pair).

**What the history cannot see** (shown as a note on the screen):
- Reopening the POS or the Backoffice with a saved session. A tablet stays signed in until someone taps
  sign out; app start renews the session with the refresh token, which is not a sign-in. The history
  has only sign-ins that typed a password and reached the server.
- A tablet that signs in while offline cannot sign in at all (sign-in needs the server), so there is
  nothing to miss there.
- A sign-in the server accepted but the tablet then refused (another account's sales still waiting to
  sync on that tablet, or the terminal setting failed to save) shows as Berhasil; the tablet signs that
  session straight out. Recording the tablet's refusal is a non-goal for now.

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
- Old rows are deleted at server start (one bounded batch of at most 5,000 rows, 30-second timeout, errors
  only logged) and at most once an hour when the list is opened, never on the sign-in path (changed
  during build 2026-12-02, ruling R3/R5). A backlog drains over the following runs. The list never shows
  rows older than the setting even before they are deleted.

### Release order (the one sharp edge)

The login endpoint rejects unknown body fields (`httpx.Decode` uses `DisallowUnknownFields`). A POS that
sends its device id to an older backend would get "invalid body" and could not sign in.
- Order: backend (migration + recording + list endpoint) -> Backoffice (screen + setting) -> POS OTA.
- The POS sends the device fields and, if the login answers 400 (the only 400 the login gives is the
  body check), retries once without them, so a later backend rollback can never lock cashiers out
  **[CALL]**. POS sign-in is online-only today, so there is no offline path to handle.
- The permission grants in the migration are idempotent (`ON CONFLICT DO NOTHING`, like 0104), so a
  renumbered migration is safe.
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
  adding a migration and an `app_settings` column with a Pengaturan field (`dead_stock_days`): take the
  next free migration number on `origin/prod-hardening` right before merging, and expect overlapping
  edits in the settings handler/read, the OpenAPI settings schema, generated types and the Pengaturan
  screen. Rebase onto whichever lands first and keep both fields.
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
