# Store-to-warehouse returns (Retur ke Gudang, slice 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Retur ke Gudang document. An outlet raises it, an approver approves it, and send moves the outlet's stock out once through an outlet → warehouse transfer. The warehouse then checks each line in as Baik / Rusak / Hilang. Baik becomes warehouse stock, Rusak is written off at the warehouse, and Hilang stays the transfer's shortfall.

**Architecture:** New tables `store_returns` / `store_return_lines` (migration 0114). The Retur owns one transfer (`store_returns.transfer_id`, unique):
- **Send:** creates the draft and sends it in the same transaction (`createTransferTx` + `sendTransfer`).
- **Check-in:** calls a transaction-scoped receive split out of `receiveTransfer` (`receiveTransferTx`, tablet behaviour unchanged). It then runs one new warehouse write-off helper (`writeOffReturnDamaged`, ledger kind `write_off`).
- **Cancel after send:** reuses `cancelTransfer`.
- **Generic endpoints:** `/transfers/{id}/receive` and `/cancel` refuse a Retur's transfer.
- **No new stock kind and no new location.** The ERP outbox gets the rows the transfer writers already make. The outlet `transfer_out` is sent. The warehouse rows are held by the relay.

**Tech Stack:** Go (chi, pgx), OpenAPI-first codegen (`go run ./cmd/codegen`, `openapi-typescript` → `packages/api`), PostgreSQL 18, React + Tailwind Backoffice, Vitest, Playwright (Chromium gate).

**Spec:** `docs/plans/2026-12-04-store-returns-spec.md` (APPROVED by the owner 2026-12-04). Plan drafted by an Opus planner, saved and ruled by the controller.

## Global Constraints

- **Reasons (verbatim labels, R2 codes):** `damaged` Barang rusak, `wrong_item` Salah kirim, `wrong_variant` Salah varian, `overstock` Overstock, `not_as_ordered` Barang tidak sesuai, `unsellable` Produk tidak layak jual, `defective` Produk cacat, `near_expiry` Mendekati kedaluwarsa, `other` Alasan lainnya. `other` requires a line note. The select shows them in this order.
- **Status chips (verbatim):** `draft` Draf, `submitted` Diajukan, `approved` Disetujui, `sent` Dikirim, `checked_in` Diterima gudang, `rejected` Ditolak, `cancelled` Dibatalkan.
- **Flow:** `draft → submitted → approved → sent → checked_in`. `rejected` comes only from submitted and needs a note. `cancelled` comes from draft / submitted / approved (by the creator) or from sent (by an approver, before check-in).
- **Roles:**
  - Create, edit and submit: `request_stock`, on the request's active outlet (`ctxOutlet`, like PB).
  - Approve and reject: admin, or a `receive_approver_roles` user who covers the outlet (`requireApprover`, read in the transaction). Never anyone in `touchedBy`. Approval is **always** required, whatever `inventory_approval_required` says.
  - Send: the creator on the Retur's outlet, or an approver.
  - Check-in: **admin or a Manajer with "Semua Outlet" only**, read from the DB in the transaction, never from the token. Never the Retur's creator, submitter, approver or sender.
- **Messages (verbatim):**
  - Generic transfer refusal: `Transfer ini bagian dari Retur RT-2026-00001; pakai Retur ke Gudang.` (format `Transfer ini bagian dari Retur %s; pakai Retur ke Gudang.`).
  - Stok Keluar hint: `Barang dikirim balik ke gudang? Pakai Retur ke Gudang.`
  - Check-in live sum: `harus sama dengan jumlah dikirim`.
  - Other copy is in R9.
- **Numbering:** `RT-<year>-<5 digits>` from `doc_sequences` kind `RT` through `nextDocNo`, no migration row (the kind has no CHECK; `0018_transfer_documents.sql:26`).
- **Ledger (spec §5.2, binding):**
  - Send: outlet `transfer_out −qty`.
  - Check-in at the warehouse: `transfer_in +(Baik+Rusak)`, then `write_off −Rusak`, in one transaction and in that order.
  - Hilang: never credited. It shows as the transfer's shortfall with discrepancy reason exactly `Hilang (retur)`.
  - Cancel after send: outlet `transfer_cancel +qty`.
  - Nothing is ever written off at the outlet for a Retur.
- **Present-only:** does not apply. Only new endpoints and bodies are added; no existing save body gains a field. `Transfer.storeReturn` is read-only and omitted when absent, so an old Backoffice save can never clear anything.
- No PIN anywhere. No cost, value or price field anywhere (API, screen, CSV). Light theme only, Kertas & Emas tokens and components, side by side with Permintaan Barang and Stok Masuk/Keluar at 1366 and 1440. Backoffice only: no POS change, no OTA, no APK.
- **Migration:** `0114_store_returns.sql` (latest on `origin/prod-hardening` is 0113 today). Re-check right before merge. Renumbering means renaming the file **and** the `docEventStoreReturnWiden` constant in `ledger/doc_events_guard_test.go` in the same commit. Start with `SET LOCAL lock_timeout = '5s';`. Additive only.
- **Doc-events CHECKs:** `inventory_doc_events` gets a doc_type CHECK widened with `'store_return'` **and** an action CHECK widened with `'sent','checked_in'` (0069 allows neither; R4). Each DROP/ADD pair has its own exact allowance in `doc_events_guard_test.go`.
- **Stock guards:**
  - Every Go file that mentions `outlet_variant_stock` is classified in `stockSeqAllowlist` (`write/stockseq_guard_test.go`). The new Retur files must not mention it; the outlet pre-check reads through `liveLocationStock` in `warehouse.go`.
  - `stockHelperCallers` changes (exact, sorted match): `addStockDelta` → `{"cancelTransfer", "receiveTransferTx"}`; new `receiveTransferTx` → `{"receiveTransfer"}` in Task 2, then `{"CheckInStoreReturnTx", "receiveTransfer"}` in Task 6; new `writeOffReturnDamaged` → `{"CheckInStoreReturnTx"}`.
  - Every backend verification runs the **full** `go test ./...` from `backend/` (the guards count SQL across files).
- **Bump order:** a transaction that moves outlet stock ends with the transfer writer's own `BumpStockSeq` as its last stock/version work. The Retur row and its event are written **before** `sendTransfer` / `cancelTransfer`, never after.
- **Lock order:** Retur row → transfer row → stock rows. The generic transfer paths read the Retur link with a plain `SELECT` after `loadTransfer` and never lock a Retur row.
- **Writes:** every Retur write requires `Idempotency-Key` (400 `header Idempotency-Key wajib` before the body is read) and runs through `keyedMutated` like PB. The stored outcome is the Retur read with `read.Scope{CrossAll: true}`.
- **ERP outbox:** warehouse rows are inserted `pending` and **held by the relay**. Tests assert that the row exists with `location_type='warehouse'` and that `erp.BuildDocument` returns a hold containing `ERP belum menerima dokumen gudang`. Never assert that the row is absent.
- **Codegen:** OpenAPI first, then `go run ./cmd/codegen` (from `backend/`) and `corepack pnpm --filter @mandalika/api gen`. `go run ./cmd/codegen -check` and `corepack pnpm gen:check` must pass. Optional objects are omitted, never `nullable` on a `$ref`.
- **Postgres gate:** a new gate `("SR", "TestStoreReturnsPostgres", 26493, "sr")` appended to `GATES` in `scripts/ci/postgres_gate.py` (26493 is free; IR is 26492, LH 26491). The test opens with `gatePool(t, "SR", 26493)`. Run: `python scripts/ci/postgres_gate.py --go-runner docker --only SR --output artifacts/postgres/sr.json`.
- No new top-level test in `internal/api` or `internal/codegen` (otherwise `scripts/ci/codegen_gate.py` CONTRACT/GUARD must list it). No `package.json` change expected (otherwise ship `pnpm-lock.yaml`).
- **Gates per task, as relevant:**
  - backend: `go vet ./...`, `gofmt -l .` (prints nothing);
  - Backoffice: `corepack pnpm --filter @mandalika/backoffice test`;
  - types: `corepack pnpm typecheck:ci`;
  - browser: `corepack pnpm browser:ci`, run alone, never in parallel with other gates.
- **Files:** UTF-8 without BOM, LF. Check new Go/TS files with `file <path>` after a subagent writes them (a subagent once saved Windows-1252).
- **Commits:** a Bash hook blocks `git commit` in a command containing ` -n`. `git add` and `git commit` are always separate steps.
- **Release:** backend first (migration and endpoints; the old Backoffice ignores them), then the Backoffice. No POS change, no OTA, no APK.

## Review Focus

1. **A unit counted twice or lost** across send → check-in (Baik / Rusak / Hilang) and send → cancel. At every step, outlet + warehouse + in transit + written off + missing stays equal to the start. The `qty_before/after` chain stays continuous across `transfer_in` then `write_off` on the same warehouse row, including a warehouse already negative. Task 6 `checkin_counted_once`, `checkin_negative_warehouse`; Task 5 `cancel_after_send_restores`.
2. **Tablet receive changed by the Tx split**: same stock, ledger, TT number, received_* columns and stock-seq bump. A same-key replay is a no-op; a different key is a competing receipt. Task 2 `receive_split_parity`, plus the RA, TR, SL, ST, OB, RQ gates unchanged.
3. **The generic transfer receive/cancel still acting on a Retur's transfer**, keyed and unkeyed, while the Retur's own check-in and cancel still pass. Task 3 `generic_receive_cancel_refused`.
4. **Check-in eligibility trusted from the token:**
   - a manager whose `all_outlets` was revoked after login is refused;
   - so are the creator, the approver, the sender and a restricted Manajer;
   - Baik + Rusak + Hilang ≠ sent is refused server-side.

   Task 6 `checkin_eligibility`, `checkin_four_eyes`, `checkin_sum_enforced`.
5. **Send half-applied when the outlet fell short after approval.** A Stok Keluar write-off posts between approve and send, so the second line is short. After the refused send there is no transfer row, no ledger row, no outbox row and no seq bump, and the Retur is still `approved`. Task 5 `send_short_nothing_applied`.

## Rulings (Claude, 2026-12-04; owner can overrule)

| # | Ruling | Cost if wrong |
|---|---|---|
| R1 | **One line per SKU per Retur:** `UNIQUE (return_id, product_id, variant_size)`. `validateItems` refuses duplicate product+size on a transfer, and `receivedPerLine` keys receive by product+size, so two reasons for one SKU cannot map onto one transfer. Same rule as PB (`0074`). | A mixed return of one SKU (e.g. 3 rusak + 2 overstock) needs two Retur documents. |
| R2 | Reason codes are English snake_case (Global Constraints), stored in a DB CHECK like `stock_io_lines`. They are ready to go out as `reason:<code>` flags later (spec §5.4). | Code renames later need a migration. |
| R3 | Names: tables `store_returns` / `store_return_lines`, doc_type `store_return`, endpoints under `/api/v1/inventory/store-returns`, gate `SR`, route `#/retur-gudang`. "store" keeps it apart from customer returns (A18). | Names only. |
| R4 | The 0069 action CHECK lacks `sent`/`checked_in`, so 0114 widens it too, with its own exact guard allowance. The alternative was reusing `fulfilled`/`applied`, which mislabels history and the four-eyes query. | One more guarded DDL pair in one migration. |
| R5 | **Write-off is an unconditional `−Rusak` on the warehouse row** that check-in just credited (`UPDATE … SET stock = stock − $4`, exactly one row). It has no `stock >= qty` guard: a warehouse already negative would otherwise refuse a check-in for units credited in the same transaction. The guard is structural: the only caller is pinned (`stockHelperCallers`), and Rusak ≤ sent is validated first. | A future misuse is caught only by the pin. |
| R6 | Write-off ledger document: `Key "write_off:return:<returnId>"`, `RefType "transfer"`, `RefID` the transfer id, `RefNumber` the TT number (as the `transfer_in` it follows), line `RefLine` the Retur line id, `DedupeKey "return_writeoff:<lineId>"`. Kartu Stok's existing `docRefOf` `transfer` case opens it. The transfer view links to its Retur. The spec says "under the SJ number"; today's transfer convention is SJ on `transfer_out` and TT on `transfer_in`, and this plan keeps it. | Kartu Stok shows TT, not SJ, on the warehouse rows. |
| R7 | **Send pre-checks each line** with `liveLocationStock` and refuses with the R9 short-stock message naming the SKU. `deductStockGuarded` stays the authority. A race after the pre-check returns its generic `stok tidak cukup untuk dikirim`. Either way the transaction rolls back. | Two messages for one condition. |
| R8 | **Visibility and routes.** Lists use `scope()` (`?outletId`, same rules as the other lists). Detail GET and write eligibility use these rules: detail is visible to an admin, a manager whose token coverage covers the outlet, or anyone else whose active outlet is the Retur's outlet; otherwise 404. Route groups: create/update/submit under `request_stock`; approve, reject and check-in under `manage_inventory`; send and cancel under the authenticated group, with the write layer deciding creator vs approver. Approve has the `invapprove` rate bucket. A restricted Manajer acting on another outlet gets 403 `tidak berwenang` (eligibility is checked before state, so state cannot be probed). | A role without `manage_inventory` but in `receive_approver_roles` cannot approve; same as Stok Masuk/Keluar today. |
| R9 | Copy the spec does not give (verbatim): `Alasan retur tidak valid.`; `Alasan lainnya wajib diisi catatan.`; `Gudang tujuan tidak ditemukan atau tidak aktif.`; `Catatan penolakan wajib diisi.`; short stock `Stok outlet tidak cukup untuk retur: %s %s tinggal %d, diretur %d. Tidak ada stok yang dipindahkan.` (product, size, live, qty); check-in role `Hanya admin atau Manajer Semua Outlet yang bisa menerima retur.` (403); check-in four-eyes `Pembuat, penyetuju atau pengirim retur tidak boleh menerima retur ini.` (409); `Setiap baris retur harus diisi tepat satu kali.`; `Jumlah Baik, Rusak dan Hilang tidak boleh negatif.`; `Baik + Rusak + Hilang harus sama dengan jumlah dikirim (%s %s: %d).`; `Catatan wajib diisi bila ada barang Rusak atau Hilang.`; rollback window `Transfer retur ini sudah tidak dalam perjalanan (status '%s'); periksa di Transfer.` (409); approve/reject self reuses `ErrApprovalSelf`. | Text. |
| R10 | Cancel before send: the **creator** only, on the Retur's outlet (spec "by the requester"). Cancel after send: an approver covering the outlet. Reject also applies `touchedBy` (spec "never the submitter"). | A colleague at the same outlet cannot withdraw someone else's draft. |
| R11 | The Rusak/Hilang note is **one document-level `checkInNote`**, required when any line has Rusak or Hilang > 0 (spec "a note line on the document"). | A per-line note is a small schema change later. |
| R12 | Line `product_id` has an FK to `products` (as PB's `stock_requisition_items`), so a product with a Retur line cannot be hard-deleted, like a PB line. Lines store Baik/Rusak/Hilang as `good_qty`/`damaged_qty`/`missing_qty`. | — |
| R13 | `Transfer` gains an optional `storeReturn {id, number, status}`, omitted when absent (pointer + `omitempty`; no nullable `$ref`). `TransferDetail` hides Terima and Batalkan when it is present and shows the link. `DocumentModal` (Kartu Stok) shows a `Retur` row with the link. | — |
| R14 | "Retur masuk" is a second tab of the Retur ke Gudang screen (`?tab=masuk`), shown only when `canCheckInReturns(user)` (admin, or manager with `allOutlets`, the same rule as `canEditCatalogue`). It lists `status=sent&outletId=all`. | Tab placement. |

---

### Task 1: Migration 0114, Retur model, doc-events guard, SR gate fixture

**Files:**
- Create: `backend/internal/db/migrations/0114_store_returns.sql`
- Modify: `backend/internal/ledger/doc_events_guard_test.go` (constant `docEventStoreReturnWiden`; allowance map becomes `map[string][]*regexp.Regexp`; test `TestDocEventsDDLAllowanceOfMigration0114IsExact`)
- Create: `backend/internal/write/store_return.go` (pure model), `backend/internal/write/store_return_test.go`
- Modify: `scripts/ci/postgres_gate.py` (`GATES` + `("SR", "TestStoreReturnsPostgres", 26493, "sr")`)
- Create: `backend/internal/handlers/store_returns_integration_test.go` (`TestStoreReturnsPostgres`, fixture + subtest `schema`)

**Interfaces:**
- Produces (SQL):
  ```sql
  SET LOCAL lock_timeout = '5s';
  CREATE TABLE store_returns (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    number text NOT NULL UNIQUE,                          -- doc_sequences kind 'RT'
    status text NOT NULL DEFAULT 'draft'
      CHECK (status IN ('draft','submitted','approved','sent','checked_in','rejected','cancelled')),
    outlet_id uuid NOT NULL REFERENCES outlets(id),
    warehouse_id uuid NOT NULL REFERENCES warehouses(id),
    note text,
    created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    submitted_by uuid, submitted_at timestamptz,
    decided_by uuid, decided_at timestamptz, decision_note text,
    sent_by uuid, sent_at timestamptz,
    transfer_id uuid UNIQUE REFERENCES transfers(id),
    checked_in_by uuid, checked_in_at timestamptz, check_in_note text,
    cancelled_by uuid, cancelled_at timestamptz,
    CHECK (status NOT IN ('sent','checked_in') OR transfer_id IS NOT NULL),
    CHECK (status <> 'rejected' OR length(btrim(coalesce(decision_note,''))) > 0)
  );
  CREATE INDEX store_returns_outlet ON store_returns (outlet_id, created_at DESC);
  CREATE INDEX store_returns_pending ON store_returns (sent_at) WHERE status = 'sent';
  CREATE TABLE store_return_lines (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    return_id uuid NOT NULL REFERENCES store_returns(id) ON DELETE CASCADE,
    position int NOT NULL CHECK (position >= 1),
    product_id uuid NOT NULL REFERENCES products(id), variant_size text NOT NULL,
    qty integer NOT NULL CHECK (qty > 0),
    reason_code text NOT NULL CHECK (reason_code IN ('damaged','wrong_item','wrong_variant','overstock',
      'not_as_ordered','unsellable','defective','near_expiry','other')),
    note text,
    CHECK (reason_code <> 'other' OR length(btrim(coalesce(note,''))) > 0),
    good_qty integer CHECK (good_qty >= 0), damaged_qty integer CHECK (damaged_qty >= 0), missing_qty integer CHECK (missing_qty >= 0),
    CHECK ((good_qty IS NULL AND damaged_qty IS NULL AND missing_qty IS NULL)
        OR (good_qty IS NOT NULL AND damaged_qty IS NOT NULL AND missing_qty IS NOT NULL
            AND good_qty + damaged_qty + missing_qty = qty)),
    UNIQUE (return_id, position),
    UNIQUE (return_id, product_id, variant_size)            -- R1
  );
  ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;
  ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check
    CHECK (doc_type IN ('stock_count','adjustment_request','requisition','outlet_giveaway','app_setting','stock_io','store_return'));
  ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_action_check;
  ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_action_check
    CHECK (action IN ('created','updated','submitted','approved','rejected','cancelled','applied','imported',
                      'fulfilled','refulfilled','sent','checked_in'));
  ```
  Each DROP is immediately followed by its ADD with nothing in between, as the guard requires. Header comment in the 0106 style, naming both allowances.
- Produces (guard): `docEventCheckPattern(constraint, column, inList string) *regexp.Regexp` (the existing `docTypeCheckPattern(inList)` becomes `docEventCheckPattern("inventory_doc_events_doc_type_check", "doc_type", inList)`). `docTypeWidenAllowance` becomes `map[string][]*regexp.Regexp`; 0072 and 0106 keep one pattern each; 0114 gets two (doc_type list + `'store_return'`, action list + `'sent'\s*,\s*'checked_in'`). `docEventFileViolation` strips every pattern of the file before `docEventViolation`.
- Produces (Go, `write/store_return.go`):
  ```go
  const docTypeStoreReturn = "store_return"
  var storeReturnReasons = map[string]string{"damaged": "Barang rusak", "wrong_item": "Salah kirim", "wrong_variant": "Salah varian",
      "overstock": "Overstock", "not_as_ordered": "Barang tidak sesuai", "unsellable": "Produk tidak layak jual",
      "defective": "Produk cacat", "near_expiry": "Mendekati kedaluwarsa", "other": "Alasan lainnya"}
  type StoreReturnLineInput struct { ProductID string `json:"productId"`; VariantSize string `json:"variantSize"`; Qty int `json:"qty"`; ReasonCode string `json:"reasonCode"`; Note string `json:"note"` }
  type StoreReturnInput struct { WarehouseID string `json:"warehouseId"`; Note string `json:"note"`; Lines []StoreReturnLineInput `json:"lines"` }
  type StoreReturnCheckInLine struct { LineID string `json:"lineId"`; GoodQty int `json:"goodQty"`; DamagedQty int `json:"damagedQty"`; MissingQty int `json:"missingQty"` }
  type StoreReturnCheckIn struct { Note string `json:"note"`; Lines []StoreReturnCheckInLine `json:"lines"` }
  type storeReturnLine struct { id, pid, size, productName string; qty int }
  type checkInQty struct{ good, damaged, missing int }
  func storeReturnTransition(from, action string) (string, error) // submit|approve|reject|send|cancel|check_in
  func validateStoreReturnInput(in StoreReturnInput) error
  func resolveCheckIn(lines []storeReturnLine, in StoreReturnCheckIn) (map[string]checkInQty, error)
  ```
  `storeReturnTransition`: submit draft→submitted; approve and reject submitted→approved/rejected; send approved→sent; cancel draft|submitted|approved|sent→cancelled; check_in sent→checked_in. Anything else returns `apperr.Wrap(apperr.Conflict, "aksi tidak diizinkan dari status '<from>'")` (same text as PB). `validateStoreReturnInput`: warehouse uuid, else `Gudang tujuan tidak ditemukan atau tidak aktif.`; lines through `validateItems` (≥1 line, qty > 0, duplicate SKU); each reason in the map, else `Alasan retur tidak valid.`; `other` needs a trimmed note, else `Alasan lainnya wajib diisi catatan.`; note ≤ `MaxRequisitionNoteRunes`; a line note ≤ 500 runes. All refusals are `apperr.Rejected` (400). `resolveCheckIn` applies the R9 messages in this order: unknown or duplicate or missing line → `Setiap baris retur harus diisi tepat satu kali.`; any negative → `Jumlah Baik, Rusak dan Hilang tidak boleh negatif.`; sum ≠ qty → the sum message with that line's product, size and qty; any Rusak/Hilang with a blank note → `Catatan wajib diisi bila ada barang Rusak atau Hilang.`

- [ ] **Step 1: Failing tests.**
  - `TestStoreReturnTransition`: the table of every (from, action) pair; allowed pairs return the target, all others return the Conflict error with the exact text.
  - `TestValidateStoreReturnInput`: no lines → `minimal satu item`; qty 0; a duplicate SKU; reason `foo` → `Alasan retur tidak valid.`; `other` with note `"  "` → `Alasan lainnya wajib diisi catatan.`; all nine codes accepted; a 1001-rune note refused.
  - `TestResolveCheckIn`: lines L1 qty 5, L2 qty 2. `{L1 3/1/1, L2 2/0/0}` with note `"pecah 1, hilang 1"` → ok. Same without a note → the note message. `{L1 3/1/0}` → the sum message `… (P1 M: 5)`. L1 twice → the once message. L2 missing → the once message. `−1` → the negative message. `{L1 5/0/0, L2 2/0/0}` with no note → ok.
  - `TestDocEventsDDLAllowanceOfMigration0114IsExact` (copy the 0106 test):
    - the exact two pairs are allowed in 0114;
    - the 0106 doc_type list in 0114 → violation;
    - the action pair alone without `'checked_in'` → violation;
    - either 0114 pair in another file → violation;
    - an extra `ADD COLUMN` → violation;
    - the 0072 and 0106 cases still pass.
  - SR `schema`: insert a line with `reason_code='foo'` → 23514; `other` with a blank note → 23514; `good+damaged+missing ≠ qty` → 23514; only `good_qty` set → 23514; two lines of one SKU → 23505; `status='sent'` with no transfer → 23514; `rejected` with a blank note → 23514; doc_type `store_return` with action `sent` and with `checked_in` inserts; action `shipped` → 23514. Use the `sqlState` helper from `stock_io_integration_test.go`.
- [ ] **Step 2: Run, expect FAIL.** `cd backend && go test ./internal/write/ -run 'StoreReturnTransition|ValidateStoreReturnInput|ResolveCheckIn' && go test ./internal/ledger/ -run DocEvents`; the SR gate.
- [ ] **Step 3: Implement.**
  - **Fixture**, copied from `TestStockIOPostgres`. Constants use the uuid block `00000000-0000-4000-8e00-…`. Outlets A and B; warehouse W; products P1 and P2 with sizes M and L; outlet stock 10 per key at A; warehouse stock 0. `receive_approver_roles='{manager}'`.
  - **Users:**
    - `adminU`, `admin2`;
    - `mgrAll`: manager, home A, `all_outlets=true`;
    - `mgrA`: manager covering A;
    - `mgrB`: manager covering B;
    - `clerkA`: cashier at A with `request_stock`.
  - **Tokens and router:** the routes of Tasks 3–7, registered as later tasks add them. Shared helpers: `exec`, `num`, `str`, `call`, `sqlState`.
  - **Shared-database rule for every later subtest:** the subtests share one database. A subtest that asserts stock figures first sets its own keys with a helper `setStock(loc, id, pid, size, qty)`, which upserts the outlet or warehouse row; or it uses products of its own. Never rely on a figure left by an earlier subtest. Any change to a user or to `app_settings` is restored in `t.Cleanup`.
- [ ] **Step 4: Run, expect PASS.** `cd backend && go test ./... && go vet ./... && gofmt -l .`, the SR gate, `python -m unittest scripts/ci/test_postgres_gate.py` (ports stay unique).
- [ ] **Step 5: Stage** the files above.
- [ ] **Step 6: Commit.** `git commit -m "feat(inventory): store return tables and model (migration 0114)"`

### Task 2: Transaction-scoped transfer receive (refactor, tablet unchanged) — **Opus review required**

**Files:**
- Modify: `backend/internal/write/transfer.go` (`receiveTransfer` → `inTx` + `receiveTransferTx`; `ReceiveMeta` gains an unexported field)
- Modify: `backend/internal/write/stockseq_guard_test.go` (`stockHelperCallers`: `addStockDelta` → `{"cancelTransfer", "receiveTransferTx"}`; add `"receiveTransferTx": {"receiveTransfer"}`. `TestStockSeqHelperCallersArePinned` requires an exact, sorted match, so Task 6 changes it to `{"CheckInStoreReturnTx", "receiveTransfer"}` when that caller appears.)
- Test (PG): `store_returns_integration_test.go` subtest `receive_split_parity`

**Interfaces:**
- Produces (Go):
  ```go
  type ReceiveMeta struct { /* existing fields unchanged */ viaReturn bool } // set only by CheckInStoreReturnTx
  func (r *Repo) receiveTransfer(ctx context.Context, id string, rcv TransferReceive, meta ReceiveMeta) error {
      return r.inTx(ctx, func(tx pgx.Tx) error { return receiveTransferTx(ctx, tx, id, rcv, meta) })
  }
  // receiveTransferTx is today's receive body inside the caller's transaction. It neither begins, commits nor retries.
  func receiveTransferTx(ctx context.Context, tx pgx.Tx, id string, rcv TransferReceive, meta ReceiveMeta) error
  ```
  The body moves verbatim, with two changes only:
  - The same-key replay branch `return tx.Commit(ctx)` becomes `return nil`: the transaction is read-only at that point, so `inTx` committing it is equivalent.
  - The trailing `return tx.Commit(ctx)` becomes `return nil`.

  `BumpStockSeq` stays the last call. `ReceiveTransfer` keeps `retryBusy`. No other behaviour changes in this task (the Retur refusal is Task 3).

- [ ] **Step 1: Characterization test** (passes on today's code; pins the behaviour the split must keep). SR `receive_split_parity`: a warehouse W → outlet A transfer of P1/M 4 and P2/L 3, created and sent with `CreateTransfer`/`SendTransfer`, then:
  - `ReceiveTransfer(ctx, tid, {Items: [P1/M 4, P2/L 2], DiscrepancyReason: "kurang 1"}, ReceiveMeta{ReceivedVia: "pos", IdempotencyKey: "k1"})`;
  - assert outlet A P1/M 14, P2/L 12;
  - `transfer_items.received_qty` 4 / 2, `difference` 0 / −1;
  - `status='completed'`, `received_via='pos'`, `received_idempotency_key='k1'`, `tanda_terima_no` like `TT-%`;
  - two `transfer_in` movements, P2/L flagged `variance` and `sent:3`;
  - one `erp_outbox` row `transfer_in:<tid>`;
  - A's `outlet_stock_seq` +1;
  - a replay with key `k1` → nil, and seq, TT, movement count and outbox count unchanged;
  - key `k2` → `apperr.CodeOf(err) == apperr.CompetingReceipt`;
  - no key on a completed transfer → `CompetingReceipt`.
- [ ] **Step 2: Run on today's code, expect PASS (the parity baseline).** This is a characterization test, so it is green before the refactor and must stay green after it. Record the run: `python scripts/ci/postgres_gate.py --go-runner docker --only SR --output artifacts/postgres/sr.json`.
- [ ] **Step 3: Implement** the split and the pin change.
- [ ] **Step 4: Run, expect PASS, unchanged.**
  - `cd backend && go test ./... && go vet ./... && gofmt -l .` (`TestStockSeqBumpIsTheLastWorkInEveryWriter`, `TestStockSeqHelperCallersArePinned`).
  - The SR gate, then one at a time: `--only RA`, `--only TR`, `--only SL`, `--only ST`, `--only OB`, `--only RQ`. All green, no test edited.
- [ ] **Step 5: Stage** `backend/internal/write/transfer.go backend/internal/write/stockseq_guard_test.go backend/internal/handlers/store_returns_integration_test.go`
- [ ] **Step 6: Commit.** `git commit -m "refactor(transfers): transaction-scoped receive (tablet behaviour unchanged)"`

### Task 3: Generic transfer receive/cancel refuse a Retur's transfer; transfer read carries the Retur

**Files:**
- Modify: `backend/internal/write/transfer.go` (`refuseReturnTransfer`; called in `receiveTransferTx` and `cancelTransfer`), `backend/internal/read/transfers.go` (`storeReturn` in `transferObj`)
- Modify: `backend/api/openapi.yaml` (`Transfer.storeReturn`, schema `StoreReturnRef`); regenerate `backend/internal/api/api.gen.go`, `packages/api/src/schema.d.ts`
- Test (PG): SR `generic_receive_cancel_refused`, `transfer_read_store_return`

**Interfaces:**
- Produces (Go):
  ```go
  // refuseReturnTransfer refuses a generic receive or cancel on a transfer a Retur owns. A plain read, never a lock:
  // the Retur paths lock the Retur row first, then the transfer, so locking it here would invert the order.
  func refuseReturnTransfer(ctx context.Context, tx pgx.Tx, transferID string) error
  // SELECT number FROM store_returns WHERE transfer_id=$1 → apperr.Wrap(apperr.Conflict,
  //   fmt.Errorf("Transfer ini bagian dari Retur %s; pakai Retur ke Gudang.", number)); no row → nil
  func (r *Repo) cancelTransfer(ctx context.Context, tx pgx.Tx, id, actor string, viaReturn bool) error // CancelTransfer/CancelTransferTx pass false
  ```
  In `receiveTransferTx`, right after `loadTransfer` and before the completed/replay branch: `if !meta.viaReturn { refuseReturnTransfer }`. In `cancelTransfer`, right after `loadTransfer`: `if !viaReturn { refuseReturnTransfer }`.
- Produces (API): `StoreReturnRef { id uuid, number string, status (the 7 statuses) }`, all required; `Transfer.storeReturn: $ref StoreReturnRef`, **not** required and not nullable. Description: "Present when a Retur ke Gudang owns this transfer; receive and cancel go through the Retur."
- Produces (SQL in `transferObj`): `'storeReturn', (SELECT json_build_object('id', sr.id, 'number', sr.number, 'status', sr.status) FROM store_returns sr WHERE sr.transfer_id = t.id)`. A JSON null unmarshals to a nil pointer, which `omitempty` drops on the way out.

- [ ] **Step 1: Failing tests.** Seed a Retur in `sent` straight in SQL (the Task 5 writer does not exist yet) with number `RT-SEED-0001`, outside the `doc_sequences` range so later generated numbers never collide. Link it to an `in_transit` A → W transfer made with `CreateTransfer`+`SendTransfer`.
  - **`generic_receive_cancel_refused`:**
    - over HTTP, `POST /transfers/{id}/receive` (admin) → 409 with exactly `Transfer ini bagian dari Retur RT-SEED-0001; pakai Retur ke Gudang.`;
    - `POST /transfers/{id}/cancel` with a key → the same 409, and without a key (unkeyed path) → the same 409;
    - `wr.ReceiveTransfer(…, ReceiveMeta{ReceivedVia:"pos", IdempotencyKey:"x"})` → Conflict with that text;
    - after all of these, the transfer is still `in_transit`, A's stock and seq are unchanged, and there are no new movements.
    - A plain transfer with no Retur still receives and cancels (regression).
  - **`transfer_read_store_return`:** `GET /transfers/{id}` carries `storeReturn {id, number "RT-SEED-0001", status "sent"}`; a plain transfer's JSON has **no** `storeReturn` key.
- [ ] **Step 2: Run** the SR gate → FAIL.
- [ ] **Step 3: Implement** OpenAPI and both codegens first, then the write and read changes.
- [ ] **Step 4: Run, expect PASS.** Full backend set, the SR gate, `--only RA` and `--only TR`, `go run ./cmd/codegen -check`, `corepack pnpm gen:check`, `corepack pnpm typecheck:ci`.
- [ ] **Step 5: Stage** the files above (both regenerated files included).
- [ ] **Step 6: Commit.** `git commit -m "feat(transfers): generic receive/cancel refuse a store return's transfer"`

### Task 4: Retur draft, submit, approve, reject and pre-send cancel (write + handlers)

**Files:**
- Create: `backend/internal/write/store_return_repo.go`
- Modify: `backend/internal/write/inventory_approval.go` (`touchedBy` gains `OR EXISTS (SELECT 1 FROM store_returns WHERE id=$1 AND (created_by=$2::uuid OR submitted_by=$2::uuid))`; comment lists the table)
- Create: `backend/internal/handlers/store_returns.go`; Modify: `backend/internal/server/server.go`
- Modify: `backend/api/openapi.yaml` (paths `POST /api/v1/inventory/store-returns` `createStoreReturn`, `PUT …/{id}` `updateStoreReturn`, `POST …/{id}/submit|approve|reject|cancel`; schemas `StoreReturnInput`, `StoreReturnLineInput`, `StoreReturnReasonCode`, `StoreReturn`, `StoreReturnLine`, `StoreReturnEvent`, `StoreReturnResponse`; approve body `InventoryApproveInput` is not reused, a new `StoreReturnDecisionInput { note? }`; reject body `InventoryRejectInput`; cancel body `InventoryCancelInput`; every write takes `RequiredWriteIdempotencyKey`); regenerate both; `packages/api/src/client.ts`
- Create: `backend/internal/read/store_return.go` (`StoreReturnOn` only; the list comes in Task 7)
- Test (PG): SR subtests below

**Interfaces:**
- Produces (Go, write; every method is inside the caller's transaction and writes one `inventory_doc_events` row through `insertDocEvent(ctx, tx, docTypeStoreReturn, id, action, actor, note, data)`):
  ```go
  func (r *Repo) CreateStoreReturnTx(ctx context.Context, tx pgx.Tx, outletID, actor string, in StoreReturnInput) (string, error)
  func (r *Repo) UpdateStoreReturnTx(ctx context.Context, tx pgx.Tx, id, outletID, actor string, in StoreReturnInput) error
  func (r *Repo) SubmitStoreReturnTx(ctx context.Context, tx pgx.Tx, id, outletID, actor string) error
  func (r *Repo) ApproveStoreReturnTx(ctx context.Context, tx pgx.Tx, id, actor, note string) error
  func (r *Repo) RejectStoreReturnTx(ctx context.Context, tx pgx.Tx, id, actor, note string) error
  func (r *Repo) CancelStoreReturnTx(ctx context.Context, tx pgx.Tx, id, viewerOutlet, actor, note string) error // pre-send branch here; sent branch in Task 5
  type storeReturnRow struct { status, number, outletID, warehouseID, createdBy string; transferID *string }
  func lockStoreReturn(ctx context.Context, tx pgx.Tx, id string) (storeReturnRow, error) // FOR UPDATE; !isUUID or no row → ErrNotFound
  func storeReturnLines(ctx context.Context, tx pgx.Tx, id string) ([]storeReturnLine, error) // ORDER BY product_id, variant_size, id
  ```
  - **Create:** validate; `checkVariantsExist`; warehouse active; `nextDocNo(ctx, tx, "RT", year)`; insert the row and the lines (position 1..n); event `created {number}`.
  - **Update:** `lockStoreReturn`; outlet mismatch → `ErrNotFound`; status `draft`; replace the lines; event `updated`.
  - **Submit:** draft only, outlet match; re-check variants; event `submitted`.
  - **Approve and reject:** `lockStoreReturn`, then `requireApprover(actor, outletID)` (eligibility first), then the transition, then `touchedBy` → `ErrApprovalSelf`, then the update (`decided_by`, `decided_at`, `decision_note`), then the event. Reject also needs a trimmed note (`Catatan penolakan wajib diisi.`).
  - **Cancel before send:** allowed only to `actor == created_by` with `viewerOutlet == outlet_id`, else 403 `tidak berwenang`; `cancelled_by`, `cancelled_at`; event `cancelled`.
  - **Approve ignores `inventory_approval_required`** (it never reads it).
- Produces (handlers): `CreateStoreReturn`, `UpdateStoreReturn`, `SubmitStoreReturn` use `outletWrite` (key + `ctxOutlet`, 400 `tidak ada outlet aktif`). `ApproveStoreReturn`, `RejectStoreReturn`, `CancelStoreReturn` use `requireIdempotencyKey`. All go through `keyedMutated` with `OpType "bo.store_return.<action>"`, `Outcome storeReturnOutcome(id)`, `OnErr stockIOErr(r)` (403/409 mapping). Routes per R8; approve uses `r.With(mw.RateLimit(c, "invapprove", 20, time.Minute))`.
- Produces (TS client): `createStoreReturn(input: StoreReturnInput, idempotencyKey: string)`, `updateStoreReturn(id, input, key)`, `submitStoreReturn(id, key)`, `approveStoreReturn(id, input: StoreReturnDecisionInput, key)`, `rejectStoreReturn(id, input: InventoryRejectInput, key)`, `cancelStoreReturn(id, input: InventoryCancelInput, key)`, each `Promise<StoreReturn>`.
- Produces (API `StoreReturn`):
  - required: `id`, `number`, `status`, `outletId`, `outletName`, `warehouseId`, `warehouseName`, `createdBy`, `createdAt`, `updatedAt`, `lineCount`, `totalQty`;
  - optional: `note`, `createdByName`, `submittedAt`, `decidedBy`, `decidedByName`, `decidedAt`, `decisionNote`, `sentBy`, `sentAt`, `transfer { id, transferNo, status, suratJalanNo?, tandaTerimaNo? }`, `checkedInBy`, `checkedInByName`, `checkedInAt`, `checkInNote`, `cancelledAt`, `lines`, `events`;
  - `StoreReturnLine`: required `id`, `position`, `productId`, `productName`, `variantSize`, `qty`, `reasonCode`; optional `sku`, `note`, `goodQty`, `damagedQty`, `missingQty`.

- [ ] **Step 1: Failing SR subtests** (HTTP through the real auth middleware):
  - `draft_create_numbered`: clerkA creates with P1/M 5 `damaged` and P2/L 2 `other` + note → 201, number matches `^RT-<year>-\d{5}$` with `<year>` from `time.Now().Year()` (never a literal; this is the first generated RT in the database, so it ends `00001`), status `draft`, positions 1 and 2, event `created`. A replay with the same key → the same id and no second row. No key → 400.
  - `draft_update_submit`: update replaces the lines (event `updated`). Submit → `submitted`. Update after submit → 409. mgrB (other outlet as `ctxOutlet`) updating → 404.
  - `approve_four_eyes_and_scope`:
    - clerkA approving their own → 403 (cashier is not an approver role);
    - mgrB → 403 `tidak berwenang`, and the Retur stays `submitted`;
    - a Retur created by mgrA and approved by mgrA → 409 `ErrApprovalSelf`;
    - mgrA approves clerkA's → `approved`, `decided_by` mgrA.
  - `approve_ignores_setting`: with `inventory_approval_required=false`, a submitted Retur is still `submitted` until approved, and submit moves no stock (A's stock and seq unchanged).
  - `reject_needs_note`: a blank note → 400 `Catatan penolakan wajib diisi.`; with a note → `rejected`, `decision_note` stored, event `rejected`.
  - `cancel_pre_send`: clerkA cancels their draft → `cancelled`; mgrA cancelling clerkA's approved Retur → 403; clerkA cancelling it → `cancelled`.
  - `doc_events_trail`: the actions, in id order, equal `created, updated, submitted, approved` for the walked Retur.
- [ ] **Step 2: Run** the SR gate → FAIL.
- [ ] **Step 3: Implement.** OpenAPI and codegen first, then write, read (`StoreReturnOn` with lines and events, same SQL style as `requisitionBase`/`requisitionDetailExtra`; `events` filtered `doc_type='store_return'`), handlers, routes, client.
- [ ] **Step 4: Run, expect PASS.** Full backend set (`TestStockSeqEveryStockWriterIsClassified`: the new files must not mention `outlet_variant_stock`), the SR gate, `--only AP` and `--only SIO` (`touchedBy` change), codegen checks, `corepack pnpm gen:check`, `corepack pnpm typecheck:ci`.
- [ ] **Step 5: Stage** the files above.
- [ ] **Step 6: Commit.** `git commit -m "feat(inventory): store return draft, submit, approve, reject"`

### Task 5: Send and cancel after send

**Files:**
- Modify: `backend/internal/write/store_return_repo.go` (`SendStoreReturnTx`; sent branch of `CancelStoreReturnTx`)
- Modify: `backend/internal/handlers/store_returns.go`, `backend/internal/server/server.go` (send and cancel in the authenticated group, R8)
- Modify: `backend/api/openapi.yaml` (`POST …/{id}/send` `sendStoreReturn`, no body, key required); regenerate; `client.ts` `sendStoreReturn(id, key): Promise<StoreReturn>`
- Test (PG): SR subtests below

**Interfaces:**
- Produces (Go):
  ```go
  func (r *Repo) SendStoreReturnTx(ctx context.Context, tx pgx.Tx, id, viewerOutlet, actor string) (transferID string, err error)
  ```
  **Transaction order (binding):**
  ```go
  q, e := lockStoreReturn(ctx, tx, id)                                   // 1. Retur row lock (lock order: Retur, transfer, stock)
  if !(sameUUID(actor, q.createdBy) && sameUUID(viewerOutlet, q.outletID)) {
      if e := requireApprover(ctx, tx, actor, q.outletID); e != nil { return "", e } // 2. creator on its outlet, or an approver
  }
  if _, e := storeReturnTransition(q.status, "send"); e != nil { return "", e } // 3. approved only
  lines, _ := storeReturnLines(ctx, tx, id)
  for _, l := range lines {                                               // 4. R7 pre-check, clear message, nothing written yet
      live, _ := liveLocationStock(ctx, tx, "outlet", q.outletID, l.pid, l.size)
      if live < l.qty { return "", apperr.Wrap(apperr.Rejected, fmt.Errorf(msgReturnShort, l.productName, l.size, live, l.qty)) }
  }
  // 5. warehouse still active, else "Gudang tujuan tidak ditemukan atau tidak aktif." (409)
  tid, _ := createTransferTx(ctx, tx, actor, TransferCreate{Source: {outlet, q.outletID}, Dest: {warehouse, q.warehouseID},
      Note: "Retur ke Gudang " + q.number, Items: lines as TransferItemInput})  // 6. the draft, inside this tx
  UPDATE store_returns SET status='sent', transfer_id=$2, sent_by=$3, sent_at=now(), updated_at=now() WHERE id=$1 // 7. Retur row
  insertDocEvent(…, "sent", actor, "", {"transferId": tid})               // 8. event
  return tid, r.sendTransfer(ctx, tx, tid, actor)                        // 9. LAST: guarded deduct, SJ, transfer_out ledger + outbox, version, BumpStockSeq
  ```
  Any error rolls the keyed transaction back, so a refused send leaves nothing behind (Review Focus 5).

  **Cancel after send** (`status == "sent"`): `requireApprover(actor, outletID)` (creator alone is not enough), then `UPDATE store_returns SET status='cancelled', cancelled_by, cancelled_at, decision_note=COALESCE(NULLIF(btrim($note),''), decision_note)`, then event `cancelled {transferId}`, then **last** `r.cancelTransfer(ctx, tx, *q.transferID, actor, true)`. If the transfer is no longer `in_transit` (rollback window, R9), `cancelTransfer` returns the transition error. Pre-check it instead with `SELECT status FROM transfers WHERE id=$1` (no lock; `cancelTransfer` locks next) and answer the R9 rollback message.

- [ ] **Step 1: Failing SR subtests.**
  - **`send_moves_once`:** clerkA sends an approved Retur (P1/M 5, P2/L 2):
    - 200, status `sent`, `transfer.suratJalanNo` like `SJ-%`;
    - A P1/M 5, P2/L 8;
    - `rd.InTransit(ctx, "warehouse", W)` = {P1/M: 5, P2/L: 2}; W stock unchanged;
    - two `transfer_out` movements at A (−5 10→5, −2 10→8, `ref_number` the SJ);
    - A's seq +1 exactly;
    - **the ERP outlet leg:** the `erp_outbox` row `transfer_out:<tid>` has `location_type='outlet'`, `ref_type='transfer'` and `ref_number` the SJ, and with A's `erp_code` and the variants' finished-goods codes set as in `erp_outbox_integration_test.go`, `erp.LoadBuildInput` + `erp.BuildDocument` returns hold `""`.
  - **`send_by_approver_and_refused`:** mgrA (approver, not creator) sends → ok; mgrB → 403; a cashier of B with `request_stock` → 403; sending a `submitted` Retur → 409.
  - **`send_short_nothing_applied`:**
    - approve a Retur of P1/M 2 + P2/L 9;
    - post a Stok Keluar `damaged` 3 of P2/L at A through the stock-io writers (approval off), so A P2/L is 7;
    - send → 400 with exactly `Stok outlet tidak cukup untuk retur: SR product 2 L tinggal 7, diretur 9. Tidak ada stok yang dipindahkan.`;
    - afterwards: no transfer row for A → W, `transfer_id` NULL, status `approved`, A P1/M and P2/L unchanged, seq unchanged, zero new movements and zero new outbox rows (count both before and after), no `sent` event.
  - **`cancel_after_send_restores`:**
    - mgrA cancels a sent Retur → `cancelled`;
    - A back to the pre-send figures; two `transfer_cancel` movements (+5 5→10, +2 8→10);
    - the transfer is `cancelled`; warehouse in transit 0; seq +1 for the cancel;
    - Σ movements of that transfer per key = 0;
    - clerkA (creator, not approver) cancelling a sent Retur → 403.
  - **`cancel_rollback_window`:** a sent Retur whose transfer was set `completed` in SQL (old-backend receive) → cancel 409 with the R9 rollback message, and nothing changes.
- [ ] **Step 2: Run** the SR gate → FAIL.
- [ ] **Step 3: Implement**, OpenAPI and codegen first.
- [ ] **Step 4: Run, expect PASS.** Full backend set, the SR gate, `--only TR`, `--only ST`, codegen checks, `corepack pnpm gen:check`.
- [ ] **Step 5: Stage** the files above.
- [ ] **Step 6: Commit.** `git commit -m "feat(inventory): store return send and cancel after send (stock leaves once)"`

### Task 6: Warehouse check-in (Baik / Rusak / Hilang) — **Opus review required**

**Files:**
- Create: `backend/internal/write/store_return_checkin.go` (`CheckInStoreReturnTx`, `storeReturnParticipant`, `requireCheckInRole`)
- Modify: `backend/internal/write/warehouse.go` (`writeOffReturnDamaged`)
- Modify: `backend/internal/write/stockseq_guard_test.go` (add `"writeOffReturnDamaged": {"CheckInStoreReturnTx"}`; change `receiveTransferTx` to `{"CheckInStoreReturnTx", "receiveTransfer"}`, sorted)
- Modify: `backend/internal/handlers/store_returns.go`, `server.go` (`POST …/{id}/check-in` in the `manage_inventory` group)
- Modify: `backend/api/openapi.yaml` (`checkInStoreReturn`, body `StoreReturnCheckInInput { note?, lines: [StoreReturnCheckInLine {lineId, goodQty, damagedQty, missingQty}] }`); regenerate; `client.ts` `checkInStoreReturn(id, input, key): Promise<StoreReturn>`
- Create: `backend/internal/handlers/store_returns_checkin_test.go` (`srCheckInSubtests`, called from `TestStoreReturnsPostgres`, keeps each file < 800 lines)

**Interfaces:**
- Produces (Go):
  ```go
  // requireCheckInRole: admin, or a manager covering every outlet, read with coverage.Load inside tx (never the token).
  func requireCheckInRole(ctx context.Context, tx pgx.Tx, userID string) error // else apperr Forbidden msgCheckInRole
  // storeReturnParticipant: created_by, submitted_by, decided_by or sent_by, or any store_return event by the actor with action
  // created|updated|submitted|approved|sent.
  func storeReturnParticipant(ctx context.Context, tx pgx.Tx, id, actor string) (bool, error)
  func (r *Repo) CheckInStoreReturnTx(ctx context.Context, tx pgx.Tx, id, actor string, in StoreReturnCheckIn) error
  type returnWriteOff struct{ lineID, pid, size string; qty int }
  // writeOffReturnDamaged (warehouse.go): per line, UPDATE warehouse_variant_stock SET stock = stock - $4 WHERE
  // warehouse_id=$1 AND product_id=$2 AND variant_size=$3 (exactly one row, else error; no stock >= guard, R5),
  // then ONE ledger.RecordDeltas document (kind write_off, LocWarehouse, R6). Called only by CheckInStoreReturnTx.
  func writeOffReturnDamaged(ctx context.Context, tx pgx.Tx, warehouseID, returnID, transferID, refNumber, actor string, lines []returnWriteOff) error
  ```
  **Check-in transaction order (binding):**
  ```go
  q, e := lockStoreReturn(ctx, tx, id)                                     // 1. Retur row (then transfer, then stock)
  if e := requireCheckInRole(ctx, tx, actor); e != nil { return e }        // 2. eligibility first (403), no state probe
  if _, e := storeReturnTransition(q.status, "check_in"); e != nil { return e } // 3. sent only (409)
  if took, e := storeReturnParticipant(ctx, tx, id, actor); e != nil { return e } else if took { return errCheckInSelf } // 4. 409
  var tst string // 5. rollback window: transfer must still be in_transit (plain read; receiveTransferTx locks it next)
  tx.QueryRow(ctx, `SELECT status FROM transfers WHERE id=$1`, *q.transferID).Scan(&tst); if tst != "in_transit" { return R9 rollback 409 }
  lines, _ := storeReturnLines(ctx, tx, id)
  qty, e := resolveCheckIn(lines, in)                                      // 6. Baik+Rusak+Hilang = sent, note rule (400)
  for each line: UPDATE store_return_lines SET good_qty, damaged_qty, missing_qty WHERE id // 7. Retur lines
  UPDATE store_returns SET status='checked_in', checked_in_by=$2, checked_in_at=now(), check_in_note=$3, updated_at=now() // 8.
  insertDocEvent(…, "checked_in", actor, in.Note, {"good": Σgood, "damaged": Σdamaged, "missing": Σmissing}) // 9.
  items := one TransferReceiveItem per line {pid, size, ReceivedQty: good+damaged}
  reason := ""; if Σmissing > 0 { reason = "Hilang (retur)" }
  if e := receiveTransferTx(ctx, tx, *q.transferID, TransferReceive{Items: items, DiscrepancyReason: reason},
      ReceiveMeta{ReceivedBy: actor, ReceivedVia: "backoffice", viaReturn: true}); e != nil { return e } // 10. transfer_in +(Baik+Rusak), TT
  var tt string; tx.QueryRow(ctx, `SELECT tanda_terima_no FROM transfers WHERE id=$1`, *q.transferID).Scan(&tt)
  return writeOffReturnDamaged(ctx, tx, q.warehouseID, id, *q.transferID, tt, actor, lines with damaged > 0 in line order) // 11. write_off −Rusak
  ```
  The destination is a warehouse, so neither step bumps a content version or a stock seq.

  **Counted-once ledger table** (fixture: A P1/M 10, P2/L 10; W P1/M 0, P2/L **−5**; Retur P1/M 5, P2/L 2; check-in P1/M Baik 3 Rusak 1 Hilang 1, P2/L Baik 1 Rusak 1 Hilang 0):

  | step | A P1/M | A P2/L | W P1/M | W P2/L | in transit to W | movements written (kind, location, qty, before→after) |
  |---|---|---|---|---|---|---|
  | start | 10 | 10 | 0 | −5 | 0 / 0 | – |
  | send | 5 | 8 | 0 | −5 | 5 / 2 | transfer_out A −5 (10→5), −2 (10→8) |
  | check-in | 5 | 8 | 3 | −4 | 0 / 0 | transfer_in W +4 (0→4, flags `variance`,`sent:5`), +2 (−5→−3); then write_off W −1 (4→3), −1 (−3→−4) |

  Per key: outlet drop = warehouse gain + written off + missing (P1/M 5 = 3+1+1; P2/L 2 = 1+1+0). Σ movements of the transfer = −(Rusak+Hilang) (P1/M −2, P2/L −1). `transfer_items` received 4 / 2, difference −1 / 0, `discrepancy_reason` `Hilang (retur)`.

- [ ] **Step 1: Failing SR subtests** (`srCheckInSubtests`).
  - **`checkin_counted_once`:** the table above, asserted at every row, including:
    - the before/after chain per W key is continuous (each movement's before = the previous after);
    - Retur `checked_in`, lines 3/1/1 and 1/1/0, `check_in_note` stored;
    - events end with `sent, checked_in`;
    - A's seq unchanged by check-in;
    - in transit to W is 0.
  - **`checkin_negative_warehouse`:** the P2/L row of the table on its own. W at −5 checks in Baik 1 Rusak 1 and lands at −4 with no refusal (R5).
  - **`checkin_outbox_held`:** `erp_outbox` rows `transfer_in:<tid>` and `write_off:return:<rid>` both exist with `location_type='warehouse'`, and `BuildDocument` gives a hold containing `ERP belum menerima dokumen gudang`. The send's outlet `transfer_out` row is still the only outlet row of this transfer.
  - **`checkin_eligibility`:**
    - mgrA (restricted, approver) → 403 `Hanya admin atau Manajer Semua Outlet yang bisa menerima retur.`;
    - clerkA → 403 (route permission or role);
    - mgrAll whose `users.all_outlets` was set false **after** their token was issued → 403 (restored to true in `t.Cleanup`, since `checkin_four_eyes` needs mgrAll);
    - after each refusal the Retur is `sent` and W is unchanged.
  - **`checkin_four_eyes`:**
    - Retur X approved by adminU and sent by admin2: check-in by adminU → 409 `Pembuat, penyetuju atau pengirim retur tidak boleh menerima retur ini.`; by admin2 → 409; by mgrAll → 200;
    - Retur Y created by mgrAll (active outlet A, `request_stock`), approved and sent by adminU: mgrAll → 409.
  - **`checkin_sum_enforced`:**
    - Baik+Rusak+Hilang 4 of 5 → 400 with the sum message; a missing line → 400; a negative → 400; Rusak 1 with a blank note → 400 note message;
    - after each refusal: status `sent`, the transfer `in_transit`, zero new movements;
    - a second check-in after success → 409 (`aksi tidak diizinkan dari status 'checked_in'`);
    - the generic `/transfers/{id}/receive` after check-in → 409 Retur text.
  - **`checkin_rollback_window`:** the transfer set `completed` in SQL → 409 R9 rollback message, and the Retur stays `sent`.
  - **`checkin_keyed_replay`:** the same Idempotency-Key and body → the same 200 body, still one TT number and no extra movements.
- [ ] **Step 2: Run** the SR gate → FAIL.
- [ ] **Step 3: Implement** (OpenAPI and codegen first). The handler `CheckInStoreReturn`: `requireIdempotencyKey`, `decodeWrite[write.StoreReturnCheckIn]`, `keyedMutated` with `OpType "bo.store_return.check_in"`.
- [ ] **Step 4: Run, expect PASS.**
  - `cd backend && go test ./... && go vet ./... && gofmt -l .`: `TestStockSeqHelperCallersArePinned`, `TestStockSeqStockSQLCountsArePinned` (no outlet SQL added, `warehouse.go` stays `{4,1}`), and the ledger `classifyStockWriters` check (`warehouse.go` records).
  - The SR gate, then `--only RA`, `--only TR`, `--only SL`, `--only OB` individually.
  - Codegen checks, `corepack pnpm gen:check`.
- [ ] **Step 5: Stage** the files above.
- [ ] **Step 6: Commit.** `git commit -m "feat(inventory): warehouse check-in of store returns (good, damaged, missing)"`

### Task 7: Lists, approval queue, OpenAPI read side, client

**Files:**
- Modify: `backend/internal/read/store_return.go` (`StoreReturns`), `backend/internal/read/inventory_approvals.go` (`store_return` branch of `approvalQueueSQL`; comment on `ApprovalFilter.Kind`)
- Modify: `backend/internal/handlers/store_returns.go` (`ListStoreReturns`, `GetStoreReturn`, `storeReturnAccess`, `storeReturnVisible`), `backend/internal/handlers/list_params.go:169` (`enumParam(…, "adjustment", "count", "stock_io", "store_return")`), `server.go` (GETs in the authenticated group, next to `/requisitions`)
- Modify: `backend/api/openapi.yaml` (`GET /api/v1/inventory/store-returns` `listStoreReturns` with `status`, `outletId`, `q`, `page`, `limit`; `GET …/{id}` `getStoreReturn`; `StoreReturnListResponse {data, meta}`; `ApprovalQueueItem.type` enum + `store_return`; the approvals `kind` param enum); regenerate; `client.ts` (`listStoreReturns(params?, opts?)`, `getStoreReturn(id, opts?)`, `ListStoreReturnsParams = Query<'listStoreReturns'>`)

**Interfaces:**
- Produces (Go):
  ```go
  type StoreReturnFilter struct { Status, Search string }
  func (r *Repo) StoreReturns(ctx context.Context, s Scope, f StoreReturnFilter, page, limit int) ([]api.StoreReturn, int, error)
  // WHERE ($1::boolean OR sr.outlet_id = NULLIF($2,'')::uuid) AND ($3='' OR sr.status=$3) AND ($4='' OR sr.number ILIKE '%'||$4||'%')
  // ORDER BY sr.created_at DESC, sr.id; summary object (no lines/events), lineCount and totalQty from the lines
  func (r *Repo) StoreReturn(ctx context.Context, id string) (api.StoreReturn, error) // CrossAll read; the handler applies storeReturnVisible
  func storeReturnAccess(r *http.Request) bool // manage_inventory or request_stock, else 403 "missing permission: request_stock"
  func storeReturnVisible(r *http.Request, outletID string) bool // R8: admin; manager whose token coverage covers it; else ctxOutlet match
  ```
  The queue branch:
  ```sql
  UNION ALL
  SELECT 'store_return'::text, sr.id, sr.number, 'outlet', sr.outlet_id, o.name,
         sr.submitted_by, u.display_name, COALESCE(sr.submitted_at, sr.created_at),
         (SELECT count(*) FROM store_return_lines l WHERE l.return_id=sr.id)::int,
         -COALESCE((SELECT sum(l.qty) FROM store_return_lines l WHERE l.return_id=sr.id),0)::int
    FROM store_returns sr LEFT JOIN outlets o ON o.id=sr.outlet_id LEFT JOIN users u ON u.id=sr.submitted_by
   WHERE sr.status='submitted' AND $3::boolean AND ($1::boolean OR sr.outlet_id = NULLIF($2,'')::uuid)
  ```
  Status `status` param is validated against the 7 statuses (400 `status tidak valid`); `outletId` follows `scope()` (junk → 400 `outletId tidak valid`, as `Requisitions` does).

- [ ] **Step 1: Failing SR subtests.**
  - **`list_scope`:**
    - admin `?outletId=all` → Retur of A and B;
    - mgrA `?outletId=<B>` → only A's (scope clamps);
    - mgrA detail of B's Retur → 404;
    - mgrB detail of A's → 404;
    - clerkA detail of A's → 200;
    - a token with neither permission → 403;
    - `?status=sent&outletId=all` (admin) → only sent ones;
    - `?q=00002` → that number only;
    - `?status=x` → 400.
  - **`queue_lists_store_return`:** a submitted Retur appears in `/inventory/approvals` with `type store_return`, `lines` 2, `netDelta` −7, `locationType outlet`. `?kind=store_return` → only it. `pendingCount` includes it. After approve it leaves the queue. mgrB does not see A's.
  - **`list_no_money`:** no JSON key of list or detail contains `cost`, `value`, `price` or `margin`.
- [ ] **Step 2: Run** the SR gate → FAIL.
- [ ] **Step 3: Implement**, OpenAPI and codegen first.
- [ ] **Step 4: Run, expect PASS.** Full backend set, the SR gate, `--only AP` and `--only SIO` (queue SQL), codegen checks, `corepack pnpm gen:check`, `corepack pnpm typecheck:ci`.
- [ ] **Step 5: Stage** the files above.
- [ ] **Step 6: Commit.** `git commit -m "feat(inventory): store return lists, detail and approval queue entry"`

### Task 8: Backoffice — Retur ke Gudang, Retur masuk, Persetujuan Stok, transfer and Stok Keluar hooks

**Files:**
- Create: `apps/backoffice/src/lib/labels/storeReturn.ts` (`STORE_RETURN_STATUS`, `STORE_RETURN_REASONS`)
- Create: `apps/backoffice/src/screens/storereturns/storeReturnRoute.ts` (+ `.test.ts`), `storeReturnForm.ts` (+ `.test.ts`), `storeReturnStatus.ts` (+ `.test.ts`), `StoreReturnList.tsx`, `StoreReturnForm.tsx`, `StoreReturnDetail.tsx` (exports `StoreReturnDetailBody`), `StoreReturnCheckIn.tsx`, `StoreReturnIncoming.tsx`
- Modify: `apps/backoffice/src/lib/router/routes.ts` (id `storeReturns`, path `retur-gudang`, label `Retur ke Gudang`, section `produk-stok`, icon `Undo2`, perm `request_stock`, right after `requisitions`), `apps/backoffice/src/lib/navAccess.ts` (+ test)
- Modify: `apps/backoffice/src/screens/approvals/approvalFilters.ts` (+ test), `ApprovalQueue.tsx` (option `{ value: 'store_return', label: 'Retur ke Gudang' }`), `ApprovalDetail.tsx`, `approvalActions.ts` (+ test)
- Modify: `apps/backoffice/src/screens/transfers/TransferDetail.tsx`; Create: `screens/transfers/transferReturn.ts` (+ test)
- Modify: `apps/backoffice/src/screens/inventory/DocumentModal.tsx` (transfer case: `Retur` row with the link)
- Modify: `apps/backoffice/src/screens/stockio/stockIoForm.ts` (+ test), `StockIoEditor.tsx` (hint under the reason select)

**Interfaces:**
- Consumes: the Task 4–7 client functions, `StoreReturn`, `StoreReturnRef`, `Transfer.storeReturn`.
- Produces (TS):
  - `STORE_RETURN_STATUS`: `draft` Draf neutral, `submitted` Diajukan warn, `approved` Disetujui info, `sent` Dikirim info, `checked_in` Diterima gudang ok, `rejected` Ditolak danger, `cancelled` Dibatalkan neutral.
  - `STORE_RETURN_REASONS: readonly { code: StoreReturnReasonCode; label: string }[]` in the Global Constraints order.
  - `EVENT_LABEL` adds `sent: 'Dikirim'`, `checked_in: 'Diterima gudang'`.
  - `StoreReturnView = list | create | detail(id) | edit(id)`; `storeReturnViewFromPath`, `storeReturnHash` (`#/retur-gudang`, `/baru`, `/<id>`, `/<id>/ubah`); list state `tab` (`outlet` default | `masuk`), `status`, `q`, `hal`, `per`, with junk falling back to the defaults.
  - `lineError(l: FormLine): string | null` (R9 texts); `buildStoreReturnBody(form): StoreReturnInput`; `checkInLineError(sent: number, v: {good, damaged, missing}): string | null` → `'harus sama dengan jumlah dikirim'` when the sum differs, `'tidak boleh negatif'` for a negative; `checkInNeedsNote(rows): boolean`; `buildCheckInBody(rows, note): StoreReturnCheckInInput`.
  - `storeReturnActions(r: StoreReturn, u: NavUser & { id: string }, activeOutletId: string | null): { edit, submit, approve, reject, send, cancel, checkIn: boolean }`, mirroring the server rules (UI only; the server decides).
  - `canSeeNav('storeReturns', …)` = `request_stock || manage_inventory`; `canCheckInReturns(user)` = admin, or manager with `allOutlets === true`.
  - `transferLockedByReturn(t: Transfer): boolean` (`!!t.storeReturn`).
  - `RETURN_HINT = 'Barang dikirim balik ke gudang? Pakai Retur ke Gudang.'`; `returnHint(direction, reasonCode): string | null` (out + `damaged`|`expired` → the hint).
- Copy (exact; Claude copy where the spec is silent):
  - title `Retur ke Gudang`; tabs `Retur outlet` / `Retur masuk`;
  - list columns `Nomor | Outlet | Gudang | Status | Baris | Jumlah | Dibuat`;
  - buttons `Buat Retur`, `Simpan draf`, `Ajukan`, `Setujui`, `Tolak`, `Kirim ke gudang`, `Batalkan`, `Terima di gudang`;
  - form fields `Gudang tujuan`, `Produk`, `Ukuran`, `Jumlah`, `Alasan`, `Catatan`;
  - check-in columns `Produk | Ukuran | Dikirim | Baik | Rusak | Hilang`; check-in note label `Catatan (wajib bila ada Rusak atau Hilang)`;
  - send confirm `Kirim <n> unit ke <gudang>? Stok outlet berkurang sekarang.`;
  - transfer banner `Bagian dari Retur <RT-…>. Terima dan batalkan lewat Retur ke Gudang.`;
  - empty states `Belum ada retur untuk filter ini.` / `Tidak ada retur yang menunggu diterima.`

- [ ] **Step 1: Failing Vitest.**
  - Route round-trips for every view, plus junk → list.
  - `lineError` for qty 0, `other` without a note, and no reason.
  - `buildStoreReturnBody` drops empty notes and keeps line order.
  - `checkInLineError(5, {3,1,0})` → `'harus sama dengan jumlah dikirim'`; `(5, {3,1,1})` → null; `(5, {-1,…})` → negative.
  - `checkInNeedsNote` true when any Rusak or Hilang > 0.
  - `storeReturnActions`:
    - creator on own outlet: edit and submit on a draft, send on approved;
    - restricted manager: approve on submitted, never checkIn;
    - admin: checkIn on sent unless they are the creator, approver or sender.
  - `canCheckInReturns`: admin true, manager `allOutlets` true, restricted manager false, cashier false.
  - `approvalFilters` accepts `store_return` with label `Retur ke Gudang`.
  - `approvalActions` routes `store_return` approve and reject to `approveStoreReturn`/`rejectStoreReturn` with one key per confirm.
  - `transferLockedByReturn`.
  - `returnHint('out','damaged')` and `('out','expired')` → the hint; `('out','lost')` and `('in','other')` → null.
- [ ] **Step 2: Run** `corepack pnpm --filter @mandalika/backoffice test -- storeReturn navAccess approval transferReturn stockIoForm` → FAIL.
- [ ] **Step 3: Implement.**
  - **List, form and detail** are modelled on `screens/requisitions/*` (status chain, event trail, keyed writes with a key kept per dialog as in D3b) and on `screens/stockio/StockIoEditor.tsx` (product search, line table).
  - **Detail after check-in:** shows Baik / Rusak / Hilang per line and links the transfer (`transferHash({kind:'detail', id})`, SJ/TT numbers).
  - **Retur masuk tab** (only when `canCheckInReturns`): `listStoreReturns({status:'sent', outletId:'all'})`, the row opens the detail with `StoreReturnCheckIn`. The live sum per row disables `Terima di gudang` until every row passes and the note rule holds.
  - **Persetujuan Stok:** `ApprovalDetail` loads `getStoreReturn` and renders `StoreReturnDetailBody`.
  - **TransferDetail:** when `transferLockedByReturn`, hide Terima/Terima paksa and Batalkan and show the banner with the link.
  - **DocumentModal transfer case:** adds `<Row k="Retur" …>` with the link when `storeReturn` is present.
  - **Stok Keluar editor:** `returnHint` line under the reason select, as a link to `#/retur-gudang/baru`.
  - **Style:** Kertas & Emas tokens and components only.
- [ ] **Step 4: Run, expect PASS**, plus `corepack pnpm typecheck:ci` and `corepack pnpm --filter @mandalika/backoffice build`.
- [ ] **Step 5: Stage** the files above.
- [ ] **Step 6: Commit.** `git commit -m "feat(backoffice): Retur ke Gudang, Retur masuk check-in and approval entry"`

### Task 9: Chromium scenario

**Files:**
- Create: `tests/browser/backoffice-store-return-scenarios.ts` (`storeReturnFlow`)
- Modify: `tests/browser/accepted.spec.ts` (import + `test('BO-STORE-RETURN …')`), `tests/browser/required-scenarios.json` (entry `BO-STORE-RETURN`, finding `Slice 3`, source the new file)

- [ ] **Step 1: Scenario** (synthetic API, stateful mock like `backoffice-transfer-scenarios.ts`; admin user with `allOutlets`):
  1. `#/retur-gudang` lists a Retur with chip `Dikirim`, and the `Retur masuk` tab shows.
  2. Open it, enter Baik 3 Rusak 1 Hilang 0 on a line of 5 → `harus sama dengan jumlah dikirim` visible and `Terima di gudang` disabled.
  3. Set Hilang 1 with no note → still disabled; add a note → enabled; confirm → exactly one POST to `/inventory/store-returns/<id>/check-in` with an `Idempotency-Key` and body lines `{goodQty:3, damagedQty:1, missingQty:1}` and the note; the detail then shows `Diterima gudang`.
  4. `#/inventori/transfer/<tid>` for a transfer with `storeReturn` shows the banner and no `Terima` or `Batalkan` button.
  5. Stok Keluar editor with reason `damaged` shows `Barang dikirim balik ke gudang? Pakai Retur ke Gudang.`

  Each step pushes a result row; the test expects 5.
- [ ] **Step 2: Run** `corepack pnpm browser:ci` alone → green (first run red until the scenario passes).
- [ ] **Step 3: Stage** the three files.
- [ ] **Step 4: Commit.** `git commit -m "test(backoffice): Chromium Retur ke Gudang check-in and transfer lock"`

### Task 10: Local walkthrough, side-by-side screenshots, HANDOFF

**Files:**
- Create: `docs/qa/2026-12-04-store-returns-local.md` + `docs/qa/2026-12-04-store-returns-shots/` (JPEG, ≤ 12 files)
- Modify: `HANDOFF.md` (Progress board entry), the spec (append "What was chosen": endpoints, tables, R1–R14, the R4 action-CHECK widening)

- [ ] **Step 1: Walkthrough** on the local stack (`.claude/launch.json`, compose `roletest`, localhost-only test accounts with generated passwords kept in the scratchpad; never read secrets from `backend/.env`). Walk one Retur:
  - cashier creates and submits;
  - Manajer approves in Persetujuan Stok;
  - cashier sends: check A's stock and the warehouse's Dalam perjalanan;
  - "Semua Outlet" Manajer checks in 3/1/1: check warehouse stock, Kartu Stok rows (`transfer_in`, `write_off`) and the transfer's Hilang variance;
  - the transfer detail shows the lock banner.

  A second Retur: send, then cancel, and check A's stock restored.
- [ ] **Step 2: Screenshots at 1366 and 1440**, each beside its reference:
  - Retur list vs Permintaan Barang list;
  - Retur form vs Stok Masuk/Keluar editor;
  - Retur detail vs PB detail;
  - check-in panel vs the Stok Masuk/Keluar line table;
  - Persetujuan Stok with a Retur row.

  Compare fonts, header style, chip tones and spacing. Fix drift before review, and note any 1366 overflow for the owner.
- [ ] **Step 3: Docs.** HANDOFF entry:
  - built, gates;
  - migration 0114 (re-check before merge; renaming moves the guard constant);
  - release order: backend, then Backoffice, no OTA;
  - the ERP open question from spec §5.4, still to send to the ERP team;
  - R1 (one line per SKU), R5 (unconditional write-off), R6 (TT on warehouse rows).
- [ ] **Step 4: Stage** `HANDOFF.md docs/plans/2026-12-04-store-returns-spec.md docs/qa/2026-12-04-store-returns-local.md docs/qa/2026-12-04-store-returns-shots`
- [ ] **Step 5: Commit.** `git commit -m "[CF-Pages-Skip] [skip ci] docs: store returns slice 3 built"`

## Review routing

- Task 1: Sonnet 5.5 (medium) implements, Opus 5.5 (high) reviews (migration, append-only guard allowance).
- Tasks 2, 3, 5, 6: Sonnet implements, **Opus reviews each before the next starts** (stock writers, bump order, lock order, tablet receive, generated types).
- Tasks 4, 7: Sonnet implements, Opus reviews (auth, scope, generated types).
- Task 8: Sonnet; Opus reviews and looks at the screenshots. Task 9: Sonnet. Task 10: Sonnet; the controller views every screenshot.
- Then a whole-branch Opus review and one fix wave.

## Release

- **Gates:** gate a `--no-ff` merge commit of the branch onto `prod-hardening` (a `[skip ci]` tip creates no runs) on `gate/store-returns`. dependency-security, JS/TS, backend, PostgreSQL (all gates including SR) and Chromium all green; then the PR into `prod-hardening`. Pushes, deploys and the merge need the owner's go-ahead.
- **Backend first:** migration 0114 (renumbered if origin moved, with the guard constant), then the new revision. The old Backoffice ignores the new endpoints and the optional `Transfer.storeReturn`.
- **Then the Backoffice** (Cloudflare publish on push). No POS change, no OTA, no APK.
- **Rollback:** the previous backend revision (additive tables and widened CHECKs). A Retur sent but not checked in stays an ordinary in-transit transfer, which the old transfer screen can receive or cancel. After a roll forward, that Retur's check-in and cancel answer the R9 rollback message; it needs a manual note.
