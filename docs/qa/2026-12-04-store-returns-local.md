# Store returns (Retur ke Gudang): local walkthrough and side-by-side check (2026-12-04)

Local stack only (roletest Postgres on :5433, database `mandalika_pos`, migrated to 0114, backend :8080, Backoffice :5174 under `vite dev`,
Chromium via Playwright at 1366 and 1440 px, light theme). Branch `claude/store-returns` at `66480ab1`. Four localhost-only test users with generated
passwords were created for the run (a clerk with `request_stock` at outlet QA MM BSD, a restricted Manajer approver with `manage_inventory` at the same outlet,
a "Semua Outlet" Manajer with `manage_inventory`, and an admin) and deleted afterwards; `receive_approver_roles` was set to `{manager}` for the run and
reset to `{}`. Nothing ran against run.app or pages.dev. Outlet A = QA MM BSD, warehouse = QA Gudang. SKUs: P1 Mandalika EDP Vanilla Musk 50ml
(outlet 30, warehouse 500), P2 Mandalika Body Mist Melati 100ml (outlet 25, warehouse 500).

Note: the clerk was a cashier-role user for the API walkthrough (the server only looks at the permission). A cashier cannot sign in to the Backoffice
("Akun ini akun kasir"), so for the screenshots the same user was switched to the manager role with the same single permission.

## Part A: walkthrough (API, with SQL evidence of stock, Dalam perjalanan and Kartu Stok)

| # | Step | Result |
|---|---|---|
| 1 | Clerk creates Retur 1: P1 qty 5 `Barang rusak`, P2 qty 4 `Alasan lainnya` with a note; submits | `Alasan lainnya` without a note: 400 `Alasan lainnya wajib diisi catatan.`; the same SKU twice: 400; create 201 RT-2026-00001, submit 200; no stock moved. |
| 2 | Approval | The clerk approving: 403 `missing permission: manage_inventory`. An admin who created and submitted a Retur and then approves it: 409 (four-eyes). The approver approves Retur 1: 200; stock still unchanged. |
| 3 | Send (clerk) | Outlet P1 30 to 25, P2 25 to 21; warehouse unchanged; Dalam perjalanan to the warehouse P1 5, P2 4; Kartu Stok at A: `transfer_out` -5 (30 to 25) and -4 (25 to 21), ref SJ-2026-00003. A second send: 409, nothing changes. |
| 4 | Plain transfer Terima / Batal | 409 `Transfer ini bagian dari Retur RT-2026-00001; pakai Retur ke Gudang.` for both; `GET /transfers/{id}` carries `storeReturn`. Stock unchanged. The Backoffice transfer detail shows the banner and hides Terima and Batalkan (`transfer-lock-1366.jpg`). |
| 5 | Check-in by the "Semua Outlet" Manajer, P1 3/1/1 of 5, P2 4/0/0 | Creator: 403; restricted approver: 403 `Hanya admin atau Manajer Semua Outlet yang bisa menerima retur.`; 3+1+0 of 5: 400 `Baik + Rusak + Hilang harus sama dengan jumlah dikirim (...: 5).`; 3/1/1 without a note: 400 `Catatan wajib diisi bila ada barang Rusak atau Hilang.`; none of these moved stock. Valid check-in 200: warehouse P1 500 to 504 (`transfer_in` +4) then 504 to 503 (`write_off` -1), P2 500 to 504, all under TT-2026-00002; outlet unchanged; Dalam perjalanan back to none. Transfer completed, discrepancy reason `Hilang (retur)`, P1 sent 5 / received 4 / difference -1. Second check-in: 409; plain Terima afterwards: 409; stock unchanged. |
| 6 | Cancel after send (Retur 3 = RT-2026-00003, P1 qty 2) | Send: outlet P1 25 to 23, in transit 2. The clerk cancelling: 403. The approver cancelling: 200; outlet P1 back to 25 (`transfer_cancel` +2, 23 to 25) once; in transit none. A second cancel: 403 `tidak berwenang` (not 409; no stock change). |
| 7 | Stok Keluar hint | Stok Masuk/Keluar new document, line direction Keluar, reason Rusak: the line shows the underlined link `Barang dikirim balik ke gudang? Pakai Retur ke Gudang.` to `#/retur-gudang/baru` (visible in `form-*.jpg` and `checkin-*.jpg`, lower half). |

ERP outbox after the run: the warehouse rows (`transfer_in`, `write_off`) are `pending` with `location_type='warehouse'`, held by the relay.
Retur history rows (`inventory_doc_events`, doc_type `store_return`): created 5, submitted 5, approved 3, sent 3, checked_in 1, cancelled 2.

Raw log of the run (stock before/after after each step):

```
## Step 0 baseline
  [baseline]
    outlet A: Mandalika Body Mist Melati 100ml | 25
    outlet A: Mandalika EDP Vanilla Musk 50ml | 30
    warehouse: Mandalika Body Mist Melati 100ml | 500
    warehouse: Mandalika EDP Vanilla Musk 50ml | 500
    in transit to warehouse: (none)

## Step 1 clerk creates and submits Retur 1
create with "Alasan lainnya" and no note -> 400 {"data":null,"error":"Alasan lainnya wajib diisi catatan."}
create with the same SKU twice -> 400 {"data":null,"error":"produk dengan ukuran yang sama muncul lebih dari sekali; gabungkan jumlahnya dalam satu baris"}
create -> 201 RT-2026-00001 draft
submit -> 200 RT-2026-00001 submitted
  [after submit (no stock moved)]
    outlet A: Mandalika Body Mist Melati 100ml | 25
    outlet A: Mandalika EDP Vanilla Musk 50ml | 30
    warehouse: Mandalika Body Mist Melati 100ml | 500
    warehouse: Mandalika EDP Vanilla Musk 50ml | 500
    in transit to warehouse: (none)

## Step 2 approval
clerk approves own Retur -> 403 {"data":null,"error":"missing permission: manage_inventory"}
admin creates R0 (to test self-approval by someone who may approve) -> 201 RT-2026-00002 draft
admin submits R0 -> 200 RT-2026-00002 submitted
admin approves own R0 -> 409 {"data":null,"error":"penyetuju tidak boleh orang yang membuat, menghitung, atau mengajukan dokumen ini"}
admin cancels R0 (creator, submitted) -> 200 RT-2026-00002 cancelled
approver approves Retur 1 -> 200 RT-2026-00001 approved
  [after approve (still no stock moved)]
    outlet A: Mandalika Body Mist Melati 100ml | 25
    outlet A: Mandalika EDP Vanilla Musk 50ml | 30
    warehouse: Mandalika Body Mist Melati 100ml | 500
    warehouse: Mandalika EDP Vanilla Musk 50ml | 500
    in transit to warehouse: (none)

## Step 3 send
clerk sends -> 200 RT-2026-00001 sent
  transfer: {"id":"61f6422c-b2e3-403d-9f81-3313be2de542","status":"in_transit","suratJalanNo":"SJ-2026-00003","transferNo":"TRF-00006"}
  [after send]
    outlet A: Mandalika Body Mist Melati 100ml | 21
    outlet A: Mandalika EDP Vanilla Musk 50ml | 25
    warehouse: Mandalika Body Mist Melati 100ml | 500
    warehouse: Mandalika EDP Vanilla Musk 50ml | 500
    in transit to warehouse: Mandalika Body Mist Melati 100ml | 4 ; Mandalika EDP Vanilla Musk 50ml | 5
send again -> 409 {"data":null,"error":"aksi tidak diizinkan dari status 'sent'"}
  [after repeated send (unchanged)]
    outlet A: Mandalika Body Mist Melati 100ml | 21
    outlet A: Mandalika EDP Vanilla Musk 50ml | 25
    warehouse: Mandalika Body Mist Melati 100ml | 500
    warehouse: Mandalika EDP Vanilla Musk 50ml | 500
    in transit to warehouse: Mandalika Body Mist Melati 100ml | 4 ; Mandalika EDP Vanilla Musk 50ml | 5
  Kartu Stok rows (after send): seq | location | kind | SKU | qty | before->after | ref | number
    159 | outlet | transfer_out | 202 50ml | -5 | 30->25 | transfer | SJ-2026-00003
    160 | outlet | transfer_out | 205 100ml | -4 | 25->21 | transfer | SJ-2026-00003

## Step 4 plain transfer actions refused
GET transfer storeReturn -> {"id":"2c687d26-3154-4b74-9494-525b8816e24d","number":"RT-2026-00001","status":"sent"}
plain Terima -> 409 {"data":null,"error":"Transfer ini bagian dari Retur RT-2026-00001; pakai Retur ke Gudang."}
plain Batal -> 409 {"data":null,"error":"Transfer ini bagian dari Retur RT-2026-00001; pakai Retur ke Gudang."}
  [after refused plain actions (unchanged)]
    outlet A: Mandalika Body Mist Melati 100ml | 21
    outlet A: Mandalika EDP Vanilla Musk 50ml | 25
    warehouse: Mandalika Body Mist Melati 100ml | 500
    warehouse: Mandalika EDP Vanilla Musk 50ml | 500
    in transit to warehouse: Mandalika Body Mist Melati 100ml | 4 ; Mandalika EDP Vanilla Musk 50ml | 5

## Step 5 check-in
clerk (creator) check-in -> 403 {"data":null,"error":"missing permission: manage_inventory"}
approver check-in (restricted manager) -> 403 {"data":null,"error":"Hanya admin atau Manajer Semua Outlet yang bisa menerima retur."}
Semua Outlet: 3+1+0 of 5 -> 400 {"data":null,"error":"Baik + Rusak + Hilang harus sama dengan jumlah dikirim (Mandalika EDP Vanilla Musk 50ml: 5)."}
Semua Outlet: 3/1/1 without note -> 400 {"data":null,"error":"Catatan wajib diisi bila ada barang Rusak atau Hilang."}
  [after refused check-ins (unchanged)]
    outlet A: Mandalika Body Mist Melati 100ml | 21
    outlet A: Mandalika EDP Vanilla Musk 50ml | 25
    warehouse: Mandalika Body Mist Melati 100ml | 500
    warehouse: Mandalika EDP Vanilla Musk 50ml | 500
    in transit to warehouse: Mandalika Body Mist Melati 100ml | 4 ; Mandalika EDP Vanilla Musk 50ml | 5
Semua Outlet: 3/1/1 with note -> 200 RT-2026-00001 checked_in
  [after check-in]
    outlet A: Mandalika Body Mist Melati 100ml | 21
    outlet A: Mandalika EDP Vanilla Musk 50ml | 25
    warehouse: Mandalika Body Mist Melati 100ml | 504
    warehouse: Mandalika EDP Vanilla Musk 50ml | 503
    in transit to warehouse: (none)
  Kartu Stok rows (check-in): seq | location | kind | SKU | qty | before->after | ref | number
    161 | warehouse | transfer_in | 202 50ml | 4 | 500->504 | transfer | TT-2026-00002
    162 | warehouse | transfer_in | 205 100ml | 4 | 500->504 | transfer | TT-2026-00002
    163 | warehouse | write_off | 202 50ml | -1 | 504->503 | transfer | TT-2026-00002
  transfer row: TRF-00006 | completed | SJ-2026-00003 | TT-2026-00002 | Hilang (retur)
  transfer items: Mandalika Body Mist Melati | 4 | 4 | 0 ; Mandalika EDP Vanilla Musk | 5 | 4 | -1
second check-in -> 409 {"data":null,"error":"aksi tidak diizinkan dari status 'checked_in'"}
plain Terima after check-in -> 409 {"data":null,"error":"Transfer ini bagian dari Retur RT-2026-00001; pakai Retur ke Gudang."}
  [after second check-in (unchanged)]
    outlet A: Mandalika Body Mist Melati 100ml | 21
    outlet A: Mandalika EDP Vanilla Musk 50ml | 25
    warehouse: Mandalika Body Mist Melati 100ml | 504
    warehouse: Mandalika EDP Vanilla Musk 50ml | 503
    in transit to warehouse: (none)

## Step 6 cancel after send (Retur 2)
create -> 201 RT-2026-00003 draft
approve -> 200 RT-2026-00003 approved
  [before send]
    outlet A: Mandalika Body Mist Melati 100ml | 21
    outlet A: Mandalika EDP Vanilla Musk 50ml | 25
    warehouse: Mandalika Body Mist Melati 100ml | 504
    warehouse: Mandalika EDP Vanilla Musk 50ml | 503
    in transit to warehouse: (none)
send -> 200 RT-2026-00003 sent
  [after send]
    outlet A: Mandalika Body Mist Melati 100ml | 21
    outlet A: Mandalika EDP Vanilla Musk 50ml | 23
    warehouse: Mandalika Body Mist Melati 100ml | 504
    warehouse: Mandalika EDP Vanilla Musk 50ml | 503
    in transit to warehouse: Mandalika EDP Vanilla Musk 50ml | 2
clerk cancels after send -> 403 {"data":null,"error":"tidak berwenang"}
approver cancels after send -> 200 RT-2026-00003 cancelled
  [after cancel]
    outlet A: Mandalika Body Mist Melati 100ml | 21
    outlet A: Mandalika EDP Vanilla Musk 50ml | 25
    warehouse: Mandalika Body Mist Melati 100ml | 504
    warehouse: Mandalika EDP Vanilla Musk 50ml | 503
    in transit to warehouse: (none)
  Kartu Stok rows (Retur 2): seq | location | kind | SKU | qty | before->after | ref | number
    164 | outlet | transfer_out | 202 50ml | -2 | 25->23 | transfer | SJ-2026-00004
    165 | outlet | transfer_cancel | 202 50ml | 2 | 23->25 | transfer | TRF-00007
cancel again -> 403 {"data":null,"error":"tidak berwenang"}
  [after repeated cancel (unchanged)]
    outlet A: Mandalika Body Mist Melati 100ml | 21
    outlet A: Mandalika EDP Vanilla Musk 50ml | 25
    warehouse: Mandalika Body Mist Melati 100ml | 504
    warehouse: Mandalika EDP Vanilla Musk 50ml | 503
    in transit to warehouse: (none)

## Left for screenshots
Retur 3 sent -> 200 RT-2026-00004 sent ; Retur 4 submitted (waiting approval)
```

## Part B: side by side (`docs/qa/2026-12-04-store-returns-shots/`)

Each image stacks the Retur screen on top and its reference below, same viewport. Fonts, header style, chip tones and spacing were compared.

| Shot | Reference below | Verdict |
|---|---|---|
| `list-1366.jpg`, `list-1440.jpg` | Permintaan Barang list | Same heading block, FilterBar (Cakupan, Status, plus a search box), card table, header style, mono number column. Drift: the Retur list uses `StatusBadge` (tinted chip with a dot) as Stok Masuk/Keluar does; Permintaan Barang still uses the older `Badge` without a dot, so Retur rows are about 4 px taller (49 vs 45). Left as is: the Retur screen follows the newer shared component. |
| `form-1366.jpg`, `form-1440.jpg` | Stok Masuk/Keluar form (one Keluar/Rusak line, with the Retur hint) | Same card radius, label weight, field style, line table header and trash icon. The Retur form has Gudang tujuan, Catatan, Cari produk / SKU, Produk select, Tambah, then Produk / Ukuran / Jumlah / Alasan / Catatan; "Alasan lainnya" shows the Catatan placeholder `Wajib`. Pass. |
| `detail-1366.jpg`, `detail-1440.jpg` | Permintaan Barang detail | Same stepper, status line, line table and Riwayat card. The chain has two more steps (Dikirim, Diterima gudang); the status chip is blue for Dikirim. Pass. |
| `checkin-1366.jpg`, `checkin-1440.jpg` | Stok Masuk/Keluar line table (below) | The "Terima di gudang" panel (Baik / Rusak / Hilang inputs, Catatan wajib bila ada Rusak atau Hilang, Terima di gudang) uses the same card, table header and input style as the line table. Pass. |
| `approvals-1366.jpg`, `approvals-1440.jpg` | (the queue itself) | The Retur row sits in the existing table with a `Retur ke Gudang` Jenis chip, the outlet, the requester and a red Selisih bersih -1 (the outlet loses the units). Pass. |
| `transfer-lock-1366.jpg` | (the transfer detail) | Banner `Bagian dari Retur RT-2026-00004. Terima dan batalkan lewat Retur ke Gudang.` with a Buka Retur button, no Terima or Batalkan. The transfer's own status chip is amber (the transfer label map) while the Retur's chip is blue; that is two different label maps, not drift. |

No horizontal overflow at 1366 or 1440 on any screen (document scrollWidth equals clientWidth). Drift fixed: none needed (no Backoffice code change in this task).

## Not verified

- A production build (this ran under `vite dev`), 1920 px, touch devices, dark theme (light only by rule).
- The Backoffice buttons were not clicked for approve, send and check-in (the API ran those steps; Chromium `browser:ci` covers the UI actions with a synthetic API). The check-in panel was filled but not submitted in the screenshot.
- A concurrent check-in race and the half-applied send window (covered by the Go and PostgreSQL SR tests, not by this run).
- A restricted Manajer with several covered outlets (covered in the Go tests only).
