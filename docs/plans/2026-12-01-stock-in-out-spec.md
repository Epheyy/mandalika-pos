# Stock In/Out (Stok Masuk/Keluar) at outlets: design spec

Status: APPROVED by the owner 2026-12-01 ("Approve the spec"). Owner picked approach A (one screen) on 2026-12-01.
Owner answers are marked **[OWNER 2026-12-01]**; calls Claude made are marked **[CLAUDE]**.

## 1. Why

The owner asked (2026-11-24): if there is a "Barang Masuk" there should be a "Barang Keluar", meshed
into one "Stock In/Out"; and where should opening stock be entered when the POS feeds the ERP.

Today stock leaves an outlet for non-sale reasons only through Penyesuaian (one product per request,
sent to the ERP as a plain `adjust`), stock arrives only through Barang Masuk, and opening stock has no
screen at all. Staff need one clear place per outlet to record stock coming in and going out, with a
reason, and the ERP must receive each movement once, as the right kind, never entered twice.

Success: an outlet supervisor records factory deliveries, warranty replacements, damage, expiry, loss,
testers, gifts and input corrections on one document; the ERP books each as receipt / write_off /
adjust; each outlet goes live with its opening stock from a shelf count, once.

## 2. Decisions already made (owner)

- 2026-10-21: the ERP is the catalogue master and stock-ledger source of truth; the POS keeps live
  outlet stock and sends every movement to the ERP (relay ON since 2026-11-24).
- 2026-11-30: no supplier stock-in in the POS (ERP purchase orders buy raw materials only; finished
  goods come from production). No cost (HPP) fields: cost belongs to an upcoming ERP accounting module.
- 2026-11-30: a separate logistics app will later replace requisitions, transfers, warehouse receiving
  and delivery orders. Stock In/Out is scoped to OUTLETS. Warehouse screens stay as they are.
- 2026-11-30: keep approval on adjustments; no PIN on discounts, refunds or deletion approvals.
- 2026-11-30: allow backdating, with a window, never before the last approved count, recomputed
  stock-card balances, and a rule for movements already sent to the ERP.
- 2026-11-30: take from the auditor mock-up its standard reason list, Excel line import, barcode scan,
  printable count/adjust sheet and a "last counted" view.
- 2026-12-01: outlets go live one at a time; each outlet's opening stock is the shelf count from its
  stock opname on its go-live day.
- 2026-12-01: approach A, one Stok Masuk/Keluar document per outlet.
- 2026-12-01: factory deliveries to an outlet are recorded ONLY in the POS (no ERP-side transfer into
  the outlet), so the POS `receipt` is the ERP's only record of them.
- 2026-12-01: approval for Out lines and corrections only; no PIN on any Backoffice stock approval;
  backdate window 7 days.
- Standing: no discount gate, one shared outlet shift, light "Kertas & Emas" theme, no dark theme.

## 3. Goals, non-goals, anti-goals

Goals
- One Backoffice document per outlet with In and Out lines, a reason per line, a note, draft then
  submit, approval per the rule in 5.3, and posting to the stock ledger and the ERP outbox.
- Each reason maps to exactly one ledger/ERP kind (5.2). Out-of-stock reasons finally reach the ERP as
  `write_off`, not `adjust`.
- Opening stock = a Stok Opname marked "Opname go-live", posted as ledger kind `opening`, once per
  outlet (section 6).
- A written go-live checklist per outlet (section 7).
- Later phases: backdating (section 8), Excel line import, barcode scan, printable sheet, "last
  counted" view (section 9).

Non-goals
- Supplier purchasing, purchase orders, cost/HPP, stock value.
- Warehouse stock in/out (warehouses keep today's Barang Masuk and Penyesuaian slide-overs until the
  logistics app replaces them).
- Transfers, requisitions, store-to-warehouse returns (separate items on the list).
- Any change on the POS tablet. This is Backoffice + backend only.
- Reading ERP stock as POS opening stock (rejected: the ERP contract zeroes the outlet at cutover and
  refuses manual adjustments after it; the go-live count is the source).

Anti-goals (a failure even if it "works")
- The same physical movement reaching the ERP twice, or opening stock entered in both systems.
- A document that half-posts (some lines applied, others not).
- A second, competing path to `opening` (e.g. a free "Stok awal" reason next to the go-live opname).
- Weakening an existing stock, approval or outbox guard to make the new screen fit.
- Cost fields sneaking in from the mock-up.

## 4. Constraints (verified in code, 2026-11-30, HEAD b54d6257)

- Ledger (`backend/internal/ledger/ledger.go`): kinds sale, refund, transfer_out/in/cancel, receipt,
  adjust, count, opening, write_off, void. A movement is always written as a Document (Key, Kind,
  Location, RefType, RefID, OccurredAt, Lines with a global DedupeKey); `Record` / `RecordDeltas`.
  Max 200 lines per document (auto-split into parts). One `erp_outbox` row per document part, in the
  same transaction, `document_id` = UUIDv5 of the key, outbox `kind` = ledger kind.
- Nothing writes `write_off` today; `opening` is written only by the one-off `cmd/ledger-backfill`.
- ERP (`erp-flamboyan` docs/integration/README.md, origin/main): accepts all ten kinds; sign rules
  write_off <= 0, receipt >= 0, adjust/count/opening any sign; line `reason` is stored as info only
  (the ERP books every movement under the document kind); location must be an outlet; `occurred_at`
  at most 6 months back and 24 h ahead.
- Relay (`integration/erp/relay.go`, `classify.go`): documents for an outlet the ERP has not assigned
  to our client are HELD and retried every 5 minutes, then delivered once the ERP admin assigns the
  outlet. A document older than 6 months dies.
- Adjustment requests (`write/inventory_approval.go`, mig 0072): one product per request, absolute new
  quantity, approval by `receive_approver_roles` + outlet coverage, approver re-enters own receive PIN
  (`VerifyInventoryApprover`), requester cannot approve their own request.
- Barang Masuk (`write/warehouse.go` goodsReceiptWork, migs 0015/0022/0076): multi-line, outlet or
  warehouse, `source` supply|warranty ("Penggantian garansi"), optional unit cost, no approval. It is
  today the ONLY way finished goods (and opening stock) enter POS stock.
- Stok Opname (`write/stockcount.go`, `stockcount_approval.go`): delta = counted minus frozen/baseline
  qty, ledger kind `count`, variance approval when `inventory_approval_required` is on.
- Every write stamps `occurred_at = now()`; `qty_before/qty_after` are stored at insert; the Kartu Stok
  orders by `seq` (`read/movements.go:152`). Backdating therefore changes the stock-card model.

## 5. Phase 1: the Stok Masuk/Keluar document

### 5.1 What staff see

Backoffice > Inventori > outlet > tab **Stok Masuk/Keluar** (replaces the outlet's "Barang Masuk"
entry point; the warehouse keeps it).

```
Stok Masuk/Keluar - MANDALIKA BSD                          [+ Dokumen baru]
No.            Tanggal    Status              Baris  Masuk  Keluar  Dibuat oleh
SMK.BSD.0012   1 Des      Menunggu persetujuan  3     +24     -2    Rina
SMK.BSD.0011   30 Nov     Diposting             1      0      -1    Rina

Dokumen baru
 Catatan dokumen [...............]
 Produk (cari nama, SKU atau barcode)        Stok kini  Arah     Qty  Alasan              Catatan
 HOLLY SWEET 110ml EDP                        12        Masuk    +24  Kiriman pabrik/gudang
 HOLLY SWEET 2ml                              30        Keluar    -2  Rusak                pecah
                                       [Batal] [Simpan draf] [Kirim]
```

- Lines: product + size, direction (Masuk / Keluar), whole-number quantity > 0, reason (from the list
  for that direction), optional line note (required when the reason is Lainnya).
- "Stok kini" is shown for reference; the post applies DELTAS, so concurrent sales never get
  overwritten.
- Draft: saved, editable, no stock effect. Kirim: posts directly or waits for approval (5.3).
- No cost fields. No date field in phase 1 (phase 2 adds it).

### 5.2 Reasons and what reaches the ERP

| Direction | Reason (label) | Code | Ledger / ERP kind |
|---|---|---|---|
| Masuk | Kiriman pabrik/gudang | factory_delivery | receipt |
| Masuk | Penggantian garansi | warranty | receipt |
| Masuk | Ditemukan | found | adjust (+) |
| Masuk | Salah input | data_entry | adjust (+) |
| Masuk | Lainnya | other | adjust (+) |
| Keluar | Rusak | damaged | write_off |
| Keluar | Kedaluwarsa | expired | write_off |
| Keluar | Hilang | lost | write_off |
| Keluar | Tester / sampel / display | tester_sample | write_off |
| Keluar | Hadiah / promosi | gift_promo | write_off |
| Keluar | Salah input | data_entry | adjust (-) |
| Keluar | Lainnya | other | write_off |

- **[CLAUDE]** "Kiriman pabrik/gudang" is today's Barang Masuk `supply` renamed to what it is (factory
  output reaching the outlet); the free-text supplier field is not offered. It stays until the logistics
  app's delivery orders replace it.
- **[CLAUDE]** "Hadiah / promosi" is for stock given away OUTSIDE a sale (events, influencers). An item
  given with a sale is already taken out by the per-sale giveaway; the screen shows a one-line hint so
  staff never record the same item twice.
- **[CLAUDE]** "Selisih opname" and "Stok awal" are NOT reasons here: counts belong to Stok Opname and
  opening stock to the go-live opname (section 6), one path each.
- The reason code and line note are kept in the POS (reports, stock card). The ERP only sees the kind.

### 5.3 Approval

- **[OWNER 2026-12-01]** When `inventory_approval_required` is on, In lines with reason Kiriman
  pabrik/gudang or Penggantian garansi post without approval (as Barang Masuk does today); every other
  line needs approval. A document with any such line waits as a whole. When the setting is off, Kirim
  posts at once.
- Approver: same rule as adjustment requests (admin, or a role in `receive_approver_roles` that covers
  the outlet); the requester can never approve their own document; reject needs a note; the requester
  can cancel while pending.
- **[OWNER 2026-12-01]** No PIN on any Backoffice stock approval: Stok Masuk/Keluar, and the existing
  adjustment-request and stock-count approvals lose their PIN re-entry (`VerifyInventoryApprover`'s PIN
  step) in phase 1. Being logged in as an approver who covers the outlet is the proof; self-approval
  stays blocked; the approver re-check (role, coverage, revocation) stays. **[CLAUDE]** Out of scope:
  the tablet's Terima Transfer supervisor approval (a different flow on a shared device) keeps its PIN.
- Pending documents appear in Persetujuan Stok next to adjustment requests and counts.

### 5.4 Posting rules

- Posting happens in ONE transaction: lines are grouped by kind (receipt / write_off / adjust) and
  written as up to three ledger documents with keys `stockio:<docId>:<kind>`, `RefType
  stock_io`, `RefID` docId, line dedupe keys `stockio:<docId>:<lineId>`. Either all apply or none.
- Each ledger document creates its outbox row as today; the ERP receives one document per kind.
- Re-posting is impossible: status moves draft -> pending_approval -> posted (or rejected /
  cancelled) under a row lock; the ledger dedupe keys make a retry a no-op.
- Out lines may take stock below zero (POS stock can lag; the ERP allows negative GOOD stock); the
  screen warns when a line exceeds "Stok kini". **[CLAUDE]**
- Quantities are applied as deltas with `RecordDeltas` (no absolute set).
- Phase 1 `occurred_at` = the moment the document posts (on Kirim, or on approval), because that is
  when stock changes; the requester, submit time, approver and approval time are all kept on the
  document. Phase 2 adds the transaction date. **[CLAUDE]**
- The ERP takes `adjust`, `receipt` and `write_off` documents from our client after cutover: the
  cutover only stops adjustments typed in the ERP's own screens. All kinds are signed deltas.
- Permission: `manage_inventory` to create, submit and cancel (the "supervisor" in section 1 is anyone
  with it at that outlet); approval as 5.3, visible in Persetujuan Stok to every approver covering the
  outlet, as today. Outlet scope follows multi-outlet coverage.
- Document number: prefix `SMK` (doc sequence), e.g. `SMK.<outlet code>.<n>`. **[CLAUDE]**

### 5.5 What happens to today's screens

- Outlet: the GoodsIn and Adjust slide-overs on LocationStockView and the Kartu Stok are replaced by
  links into Stok Masuk/Keluar (prefilled with the product). The direct "set to qty" adjust and the
  single-product adjustment request are no longer offered for outlets in the UI. **[CLAUDE]** The
  existing endpoints stay (warehouses use them; removing them is a breaking API change); phase 1 does
  not add a server-side block for outlets.
- Warehouse: unchanged.
- History: existing goods receipts and adjustment requests stay readable; pending adjustment requests
  stay approvable until handled. No data migration of old documents.

## 6. Opening stock: the go-live opname

- Stok Opname gets a type: **Biasa** (today) or **Go-live**. A go-live count is created like any count
  (sheet, CSV import, submit, approval when on) but, when it completes, its deltas are written as ledger
  kind `opening` (ERP `opening`) instead of `count`.
- One completed go-live count per outlet. Creating a second is refused with a clear message.
- The delta logic, freeze/baseline handling and sales during the count are exactly the existing count
  logic (counted minus frozen/baseline qty), so the POS stock after completion equals the shelf count.
  **[CLAUDE]** No special path for go-live beyond the ledger kind.
- The variance is counted minus the POS stock at that moment: the whole opening stock on a clean
  outlet. With approval on, a supervisor confirms it.
- When a go-live count is created, the screen warns if the outlet already has stock movements or ERP
  documents not yet delivered, and links to the checklist (section 7). It does not block. **[CLAUDE]**
- ERP effect: with the outlet zeroed in the ERP before go-live (checklist), every POS movement plus the
  opening document makes ERP stock equal POS stock.

## 7. Go-live checklist per outlet (documented, not automated in phase 1)

1. POS: the outlet has no test sales or stock movements that should not reach the ERP. If it has,
   clear them before step 3 (they are held in the outbox and would be sent once the ERP takes the
   outlet over). This holds whether real go-live runs on a fresh database or the current one; the
   go-live count's warning (section 6) shows what is there.
2. ERP admin: zero the outlet's FG stock (QTY 0 import) and assign the outlet to the POS client
   ("Outlet stok").
3. Outlet staff: shelf count -> Stok Opname type Go-live -> submit -> supervisor approves.
4. Check the ERP outbox for that outlet (all delivered), then compare `GET /outlets/{code}/stock` with
   POS stock per product.
5. Start selling.

## 8. Phase 2: backdating

- The document gets a **Tanggal transaksi** (default today). A past date is allowed within a window of
  **7 days [OWNER 2026-12-01]**, and never on or before the outlet's last completed
  stock count (`stock_counts.completed_at`, go-live included). The server enforces both.
- A backdated document always needs approval, whatever its lines. **[CLAUDE]**
- Ledger: the movements carry `occurred_at` = the transaction date (start of day Asia/Jakarta plus the
  recorded time of day **[CLAUDE]**); `recorded_at` stays the real time. Existing movements are never
  edited. The ERP receives the old `occurred_at` (it accepts up to 6 months and rolls later months
  forward), so a movement already sent stays as it is and the new one corrects from its date.
- **Kartu Stok: keep H2 [OWNER 2026-12-01].** The Kartu Stok and the movement summaries stay by time
  recorded and `seq`, with the stored `qty_before/qty_after` balances; closed periods never move. A backdated
  row shows on the day it was posted, with its own (past) transaction time and the existing "Tercatat
  terlambat" badge. (This replaces the earlier idea of sorting by `occurred_at` and recomputing balances.)
- Further rules **[CLAUDE, plan 2026-12-01]**: days are the outlet's own zone (WIB/WITA/WIT), not fixed
  Asia/Jakarta; a document dated today is never backdated; the floor also covers a count still open
  (in progress or awaiting approval: nothing on or before its start day); submit re-checks the window and
  the floor, and approve re-checks the floor.
- The floor at the last count is what keeps counts right: a count's delta was computed against stock
  at that time, so nothing may be inserted before it.
- A backdated document the ERP refuses (for example older than its 6-month limit) dies in the outbox
  and shows in the existing ERP outbox screen like any other dead document; the window keeps this
  from happening in practice.
- Opus review required (stock ledger + ERP relay surface).

## 9. Phase 3: entry helpers and "last counted"

Built 2026-12-02 on branch claude/stock-io-phase3 (plan docs/plans/2026-12-02-stock-in-out-phase3-plan.md); not released yet.

- Excel/CSV line import into a draft (columns: SKU or barcode, arah, qty, alasan, catatan), with a
  review step before saving, reusing the Stok Opname CSV pattern.
- Barcode scan: the product search accepts a scanner's keyboard input (scan + Enter adds or increments
  the line).
- Printable sheet: a print view of a draft or of the outlet's stock list (product, size, stock kini,
  empty "fisik" column) for counting and adjusting by hand.
- "Terakhir dihitung": per outlet and product, the date of the last completed count and days since.

## 10. Testing expectations

- Backend: reason -> kind mapping (table-driven); all-or-nothing post; dedupe on retry; approval rules
  (self-approve refused, coverage, cancel, reject note); the go-live count writes `opening` and only
  once per outlet; outbox rows per kind with correct signs (write_off negative, receipt positive).
- Postgres integration test for the post path and the go-live count (existing postgres gate set).
- Backoffice: form validation, reason lists per direction, approval queue rows, stock-card labels.
- Phase 2: stock card ordering and running balance with a backdated row; floor and window refusals.

## 11. Left to the builder

Table and column names, the exact API shape (OpenAPI first, generated types), the doc-sequence
mechanics, where the hint and warnings sit on the screen, the split into tasks, and how the old outlet
slide-overs are retired, all within the rules above.
