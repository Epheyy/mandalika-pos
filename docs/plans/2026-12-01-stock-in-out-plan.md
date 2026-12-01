# Stock In/Out (Stok Masuk/Keluar) Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each outlet gets one Backoffice document, Stok Masuk/Keluar. It has In and Out lines with a reason per line, is saved as a draft, then submitted. It posts in one transaction to the stock ledger and the ERP outbox as `receipt` / `adjust` / `write_off`. Out lines and corrections wait for approval when `inventory_approval_required` is on. The Backoffice stock approvals (this document, adjustment requests, stock counts) stop asking for a PIN. Opening stock comes from a Stok Opname of type Go-live, posted as ledger kind `opening`, once per outlet. A written go-live checklist completes phase 1.

**Scope:** spec sections 5, 6 and 7, plus the PIN removal in 5.3. Later plans: phase 2 backdating (spec section 8), and phase 3 Excel import, barcode scan, printable sheet and "Terakhir dihitung" (spec section 9). Nothing in this plan builds them.

**Architecture:**
- **Schema.** Migration 0106 adds `stock_io_documents` and `stock_io_lines`, and widens the `inventory_doc_events.doc_type` CHECK with `stock_io`. Migration 0107 adds `stock_counts.type` (`regular | go_live`) and a one-go-live-per-outlet partial unique index.
- **Write code.** `write/stockio_rules.go` holds the pure rules: reason→kind, approval need, validation. `write/stockio.go` holds the draft lifecycle, submit/approve/reject/cancel, and the post. The post locks every touched stock row in (product, size) order. It then applies the deltas per kind in the fixed order receipt → adjust → write_off. Each kind gets `ledger.RecordDeltas` right after its apply, so the qty_before/qty_after chain stays continuous. Stock SQL stays in `warehouse.go` through one new helper, so `stockio.go` never names a stock table (the only new stock-guard entry is one read-only file in Task 6). Approvals reuse `requireApprover` and `touchedBy`.
- **PIN removal.** `VerifyInventoryApprover` and `ApprovalProof` are deleted. Approve becomes a keyed effect shaped like reject. `checkApproverPIN` and `receive_approval.go` (tablet Terima Transfer) are not touched.
- **API.** OpenAPI first, then the Go and TS codegen. The approval queue UNION gains a third branch. The Kartu Stok read joins the stock-io line for its number, reason and note.
- **Backoffice.** A new inventory tab Stok Masuk/Keluar with list, form and detail. Outlet entry points to the old Barang Masuk / Penyesuaian slide-overs become links into it. Warehouses are unchanged. The approvals UI has no PIN. The Opname create modal gets a Jenis select with the go-live warning.

**Tech Stack:** Go (chi, pgx, oapi-codegen via `go run ./cmd/codegen`), PostgreSQL 18, OpenAPI → `openapi-typescript` (`packages/api`), React + Tailwind (Backoffice, light "Kertas & Emas"), Vitest.

**Spec:** `docs/plans/2026-12-01-stock-in-out-spec.md` (APPROVED by the owner 2026-12-01). Sections 5-7 are binding. Section 11 leaves names and the API shape to this plan.

## Global Constraints

- **Reason → kind** (spec 5.2). Codes and labels are verbatim; no other combination is valid:

  | direction | code | label | ledger/ERP kind | sign |
  |---|---|---|---|---|
  | in | factory_delivery | Kiriman pabrik/gudang | receipt | + |
  | in | warranty | Penggantian garansi | receipt | + |
  | in | found | Ditemukan | adjust | + |
  | in | data_entry | Salah input | adjust | + |
  | in | other | Lainnya | adjust | + |
  | out | damaged | Rusak | write_off | − |
  | out | expired | Kedaluwarsa | write_off | − |
  | out | lost | Hilang | write_off | − |
  | out | tester_sample | Tester / sampel / display | write_off | − |
  | out | gift_promo | Hadiah / promosi | write_off | − |
  | out | data_entry | Salah input | adjust | − |
  | out | other | Lainnya | write_off | − |

  - Line note is required when the code is `other`.
  - `count_variance` and any "stok awal" reason do not exist here.
  - Direction labels: `Masuk` / `Keluar`.
- **Statuses:** `draft → pending_approval → posted`, or `rejected` / `cancelled`. Draft is editable and has no stock effect. `rejected` is terminal (unlike counts, it never returns to draft). The requester raises a new document instead.
- **Ledger.** The post runs in ONE transaction and writes up to three ledger documents:
  - Key `stockio:<docId>:<kind>`, `RefType "stock_io"`, `RefID` docId, `RefNumber` the doc number.
  - `Actor` = the submitter (as counts and adjustment requests attribute to the requester).
  - `OccurredAt` = one `time.Now()` taken at post (on Kirim, or on approval).
  - Each line has `RefLine` = line id and `DedupeKey` = `stockio:<docId>:<lineId>`.
  - Use `ledger.RecordDeltas`, never an absolute set. Negative stock is allowed (the UI warns).
- **Post order** (prevents a broken chain and deadlocks):
  1. One `addOutletStock` call with qty 0 for every distinct (product, size). This creates any missing row and locks all rows in (product_id, variant_size) order (A42).
  2. For kind in `[receipt, adjust, write_off]`, skipping empty groups: `addOutletStock` with that kind's signed deltas, then immediately `RecordDeltas` for that kind's document. Lines go in `position` order.
  3. All of it runs inside `stockOutletWork`, so the content version and `BumpStockSeq` come last. Doc status UPDATEs and events are written BEFORE the post.
- **Approval** (spec 5.3).
  - When the setting is on, a document whose lines are all `factory_delivery` / `warranty` posts on Kirim. Any other line makes the whole document wait. When the setting is off, Kirim posts at once.
  - The setting is read `FOR SHARE` inside the submit transaction (`approvalRequiredOn`).
  - Approver: an admin, or a role in `receive_approver_roles` whose coverage includes the outlet (`requireApprover`).
  - Four-eyes via `touchedBy`: the creator, the submitter and any draft editor (`created` / `updated` / `submitted` events) can never approve.
  - Reject needs a note, and the submitter cannot reject their own document (they cancel it instead).
  - Cancel: a draft can be cancelled by any `manage_inventory` user of that outlet; a pending document only by its submitter.
- **No PIN on any Backoffice stock approval:** Stok Masuk/Keluar, adjustment requests and stock counts. Role, coverage and revocation are checked inside the approve transaction, and self-approval stays blocked. **Out of scope and must not change:** `write/receive_approval.go` (`checkApproverPIN`, `pinSubject`, the transfer receive mint), `validReceivePin`, `mintError`, the RA gate, and the user receive-PIN admin screens.
- **Permissions and scope:**
  - `manage_inventory` for every stock-io route; the approve route also has the `invapprove` rate limit (20/min).
  - `manage_stock_count` for `GET /inventory/go-live-check`.
  - Writes take the outlet from the active outlet (`ctxOutlet(r)`, X-Outlet-Id). There is no outlet in the body. With no active outlet the answer is 400 `tidak ada outlet aktif`.
  - Reads use `scope(r)`. Another outlet's document is a 404.
- **Doc number:** `nextDocNo(ctx, tx, "SMK", time.Now().Year())` gives `SMK-2026-00001`, the same per-year format as ADJ and PB. The spec 5.4 form `SMK.<outlet>.<n>` was an example, and section 11 leaves the mechanics to the builder.
- **Limits:** at most 500 lines per document; qty is a whole number > 0; document note and line note are at most 500 characters. Duplicate (product, size, direction, reason) lines are refused. The same SKU with different reasons is allowed.
- **Go-live count** (spec 6):
  - `stock_counts.type` is `regular | go_live`; the default is `regular`, and the type is set only at create.
  - Go-live is outlet-only (CHECK).
  - At most one non-cancelled go-live per outlet (partial unique index). The second is refused with 409 `Outlet ini sudah punya opname go-live.`
  - On completion its deltas are written as `KindOpening` with key `opening:count:<countId>`, `RefType "stock_count"`, line dedupe `<key>:<pid>:<size>`. Zero-delta lines are NOT written; `prepare()` would otherwise keep them for `opening`.
  - Delta, freeze/baseline and approval logic are unchanged.
- **Migrations** 0106 and 0107 are additive and start with `SET LOCAL lock_timeout = '5s';`.
- **Guards** that must stay green and unweakened:
  - `ledger/doc_events_guard_test.go`: 0106 gets its own exact allowance.
  - `write/stockseq_guard_test.go` and `ledger/ledger_guard_test.go`: `stockio.go` never contains `outlet_variant_stock`. The only new allowlist entry is `"internal/read/stock_io.go": false` (Task 6, a read-only join).
  - `archtest`: `write` imports only `db`, `ledger`, `coverage`.
- **OpenAPI:**
  - New fields are plain optional, never `nullable: true`. The `nullable-type: true` codegen option turns nullable fields into `nullable.Nullable[T]`, and openapi-typescript drops `nullable` on a `$ref`.
  - Do not add top-level tests in `backend/internal/api` or `backend/internal/codegen`. If one is added, list it in `scripts/ci/codegen_gate.py`.
  - No `package.json` change is planned (if one happens, ship `pnpm-lock.yaml`).
- **New Postgres gate** `("SIO", "TestStockIOPostgres", 26490, "sio")` in `scripts/ci/postgres_gate.py` `GATES`. Its fixture DB is `mandalika_sio_synthetic`, user `sio_test`. Run it with `python scripts/ci/postgres_gate.py --only SIO --go-runner docker --output <scratch>/pg-sio.json`.
- **Commands** (from the repo root unless `cd backend`):
  - `cd backend && go test ./internal/<pkg>/ -run <Name> -count=1`, `go vet ./...`
  - Codegen: `cd backend && go run ./cmd/codegen` then `corepack pnpm --filter @mandalika/api gen`
  - Checks: `cd backend && go run ./cmd/codegen -check`, `corepack pnpm gen:check`
  - Backoffice: `corepack pnpm --filter @mandalika/backoffice test -- <file>`, `corepack pnpm typecheck:ci` (includes the POS app, which shares `@mandalika/api`)
- **Release order:** backend first. The approve endpoints ignore a sent `pin`, so a Backoffice from before the change keeps working; a new Backoffice against an old backend would get 400.
- **Branches:**
  - Slice 1 (Tasks 1-8): `claude/stock-in-out-backend`, gate branch `gate/stock-in-out-backend`.
  - Slice 2 (Tasks 9-13): `claude/stock-in-out-backoffice`, stacked on slice 1, gate branch `gate/stock-in-out-backoffice`.
  - Never push `prod-hardening`, deploy, merge or build an APK. There is no POS change and no OTA.
- **Commits:** conventional messages ending in `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (implementer commits use the implementer's own model line). Docs-only commits start with `[CF-Pages-Skip] [skip ci]`.
- **Reviews:** every task is reviewed by Opus (stock, outbox, approvals, generated types).
- **Error copy** (verbatim):
  - 409 `status dokumen tidak mengizinkan aksi ini`
  - 403 `hanya pengaju yang dapat membatalkan dokumen ini`
  - 409 `pengaju tidak dapat menolak dokumennya sendiri; gunakan batalkan`
  - 400 `catatan penolakan wajib diisi`
  - 409 `Outlet ini sudah punya opname go-live.`
  - 400 `Opname go-live hanya untuk outlet`
  - Validation 400s are listed in Task 3.
- **Backoffice copy** (verbatim):
  - Tab `Stok Masuk/Keluar`; button `+ Dokumen baru`; actions `Batal`, `Simpan draf`, `Kirim`.
  - Status labels: `Draf`, `Menunggu persetujuan`, `Diposting`, `Ditolak`, `Dibatalkan`.
  - Gift hint under Hadiah / promosi: `Barang yang diberikan bersama penjualan sudah dikurangi otomatis (hadiah per penjualan). Jangan dicatat lagi di sini.`
  - Over-stock warning: `Qty keluar melebihi stok kini ({n}). Stok akan minus.`
  - Approval preview: `Dokumen ini akan menunggu persetujuan.`
  - Ledger labels: `write_off` → `Barang Keluar`, `opening` → `Stok Awal`. Count badge `Opname go-live`. Jenis options `Biasa` / `Go-live`.

## Review Focus

1. **The ledger chain across kinds on one SKU.** `RecordDeltas` back-computes before/after from the stock it reads. If all three kinds are applied before any record, two documents claim the same `qty_after` and the Kartu Stok running balance is wrong. → Task 5 subtest `chain_same_sku_all_kinds`: one SKU in receipt, adjust and write_off. In seq order, every `qty_before` equals the previous row `qty_after`, and the last `qty_after` equals live stock.
2. **Double post / half post.** These must never post: two submits, two approvals, approve after cancel, a replay with a new key, or a submit where one line variant vanished. → Task 5 subtests `double_post_refused` (exactly one set of movements and outbox rows) and `all_or_nothing` (zero movements, status still draft, stock unchanged).
3. **Approval rule and four-eyes with draft editors.** All-free lines must post with approval on; one `found` line must make the whole document wait. An editor who never submitted must still be refused. → Task 3 `TestStockIONeedsApproval`; Task 5 subtests `approval_rule_mixed_lines` and `editor_cannot_approve`.
4. **PIN removal leaves a hidden PIN check, or touches transfer receive.**
   - `recheckApprover` requires `receive_pin_hash IS NOT NULL`. If any of it survives, an approver with no PIN is still refused.
   - Editing the shared `checkApproverPIN` would weaken the tablet Terima Transfer.
   - → Task 1 subtests `approve_without_pin_set` and `no_pin_attempt_rows`, plus an unchanged `--only RA` run in the Task 1 verify step.
5. **Go-live opening goes out twice or wrong.** Failure cases: a second go-live, a warehouse go-live, `count` instead of `opening`, or qty-0 opening lines that hold the whole ERP document on one unmapped variant. → Task 8 subtests `go_live_once`, `go_live_writes_opening_no_zero_lines`, and unit `TestCountLedgerDocKind`.

---

## Slice 1: Backend (`claude/stock-in-out-backend`)

### Task 1: Approve adjustment requests and stock counts without a PIN

Reviewer: **Opus** (auth/approvals, stock apply).

**Files:**
- Modify: `backend/internal/write/inventory_approval.go`. Delete `ApprovalProof`, `VerifyInventoryApprover`, `verifyInventoryApprover`, `recheckApprover`, `readDocLocation`, `insertDocAttempt`, and `ErrApproverRevoked` if it becomes unused. Rewrite `ApproveAdjustmentRequestTx` and update the file header comment, which still says the approver re-enters a PIN.
- Modify: `backend/internal/write/stockcount_approval.go` (`ApproveStockCountTx`)
- Modify: `backend/internal/handlers/inventory_approvals.go`. `decodeApprove` drops the `validReceivePin` check and keeps the note length check. Update `approveBody`, `ApproveAdjustmentRequest`, and the comment of `requireIdempotencyKey`. Delete `approveError` if it becomes unused.
- Modify: `backend/internal/handlers/stock_counts.go` (`ApproveStockCount`)
- Modify: `backend/api/openapi.yaml`:
  - `InventoryApproveInput`: drop `required: [pin]`; `pin` becomes optional with `deprecated: true` and the description "Ignored. Kept so a Backoffice from before 2026-12 keeps working."
  - Both approve paths (adjustment request and stock count): the 403 says the approver is not eligible for this outlet; remove 429.
- Regenerate: `backend/internal/api/api.gen.go`, `packages/api/src/schema.d.ts`
- Modify: `backend/internal/handlers/inventory_approval_integration_test.go` (AP gate)

**Interfaces:**
- Produces:
  - `func (r *Repo) ApproveAdjustmentRequestTx(ctx context.Context, t pgx.Tx, id, approverID, note string) (AdjustmentApplied, error)`
  - `func (r *Repo) ApproveStockCountTx(ctx context.Context, t pgx.Tx, id, approverID, note string) error`
- Check order inside both approves:
  1. Lock the row FOR UPDATE.
  2. `requireApprover(ctx, t, approverID, docOutlet)` → 403 `tidak berwenang`. This is the role, coverage and revocation check at apply time.
  3. Status must be `pending_approval` → `ErrApprovalNotPending`.
  4. `touchedBy` → `ErrApprovalSelf`.
  5. Apply, as today.
- Handler shape (same as `RejectAdjustmentRequest`): `requireIdempotencyKey` → decode → visibility pre-read (`h.visibleAdjustment` / `h.Repo.StockCount(r.Context(), scope(r), id)`, 404) → `keyedMutated`. The `OpType` and payload (id, note) stay unchanged, and `OnErr: inventoryErr(r)`.
- Consumes (unchanged): `requireApprover`, `touchedBy`, `ApplyAdjustmentDeltaTx`, `finishCount`.

- [ ] **Step 1: Write the failing tests.** Replace the PIN subtests of `TestInventoryApprovalPostgres` (wrong PIN, lockout, "replay with another PIN", stale PIN) with:
  - `approve_without_pin_set`: clear `receive_pin_hash` and `receive_pin_set_at` for `adminU`. Approving an adjustment request and a submitted count with body `{"note":"ok"}` returns 200 each. The stock delta is applied and `approved_by` is adminU.
  - `approve_ignores_pin_field`: body `{"pin":"0000","note":"ok"}` → 200.
  - `no_pin_attempt_rows`: after the approvals above, `receive_pin_attempts` has 0 rows for those doc ids and `receive_pin_lockouts` has no row for `adminU`.
  - `approve_refusals`:
    - the requester (manager A) → 409, with the body containing `penyetuju tidak boleh`
    - outlet B manager → 404 (pre-read)
    - the cashier → 403
    - `revoked_at_apply`: set the approver role to cashier, then approve → 403, nothing applied, status still `pending_approval`.
  - Keep: keyless → 400; the same key replays the same body; a drifted adjustment applies the delta.
  - Update the `proofOf` helper near line 618: it calls `ApproveAdjustmentRequestTx(ctx, tx, id, user, note)`.
- [ ] **Step 2: Run** `python scripts/ci/postgres_gate.py --only AP --go-runner docker --output <scratch>/pg-ap.json`. Expected: FAIL (approve without `pin` answers 400 `invalid body`).
- [ ] **Step 3: Implement** the signatures above and the OpenAPI change, then regenerate (`go run ./cmd/codegen`, `corepack pnpm --filter @mandalika/api gen`). The Backoffice still sends `{ pin, note }`, which typechecks because `pin` stays optional.
- [ ] **Step 4: Run**
  - the AP gate → PASS
  - `--only RA` (tablet transfer receive PIN) → PASS, with `git diff --stat` showing `write/receive_approval.go` untouched
  - `cd backend && go vet ./... && go test ./internal/write/ ./internal/handlers/ ./internal/ledger/ -count=1` → PASS
  - `go run ./cmd/codegen -check` → PASS
  - `corepack pnpm gen:check && corepack pnpm typecheck:ci` → PASS
- [ ] **Step 5: Commit** `feat: approve stock adjustments and counts without a PIN`.

### Task 2: Migration 0106 (stock-io tables, doc-events doc_type) + SIO gate skeleton

Reviewer: **Opus** (stock schema, append-only history guard).

**Files:**
- Create: `backend/internal/db/migrations/0106_stock_io.sql`
- Modify: `backend/internal/ledger/doc_events_guard_test.go`. The single `docEventWidenMigration` allowance becomes a map of migration file → exact regex: 0072 keeps today's regex, and 0106 gets the same pattern with `'stock_io'` appended to the IN-list.
- Create: `backend/internal/handlers/stock_io_integration_test.go` with `TestStockIOPostgres` (`gatePool(t, "SIO", 26490)`) and the fixture. Copy the fixture from `inventory_approval_integration_test.go:28-135`: two outlets, admin + second admin, two managers at outlet A, manager B, cashier, `receive_approver_roles='{manager}'`, three products with variants, the token `issue` helper, and a chi router (later tasks add routes).
- Modify: `scripts/ci/postgres_gate.py` (`GATES` += `("SIO", "TestStockIOPostgres", 26490, "sio")`)

**Interfaces (Produces):**
```sql
CREATE TABLE stock_io_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,                          -- doc_sequences kind 'SMK'
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','pending_approval','posted','rejected','cancelled')),
  note text,
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_by uuid, submitted_at timestamptz,
  decided_by uuid, decided_at timestamptz, decision_note text,
  posted_at timestamptz, cancelled_by uuid, cancelled_at timestamptz,
  CHECK (status <> 'posted' OR posted_at IS NOT NULL),
  CHECK (status <> 'rejected' OR length(btrim(coalesce(decision_note,''))) > 0)
);
CREATE INDEX stock_io_documents_outlet ON stock_io_documents (outlet_id, created_at DESC);
CREATE INDEX stock_io_documents_pending ON stock_io_documents (submitted_at) WHERE status = 'pending_approval';
CREATE TABLE stock_io_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES stock_io_documents(id) ON DELETE CASCADE,
  position int NOT NULL CHECK (position >= 1),
  product_id uuid NOT NULL,                             -- no FK: history survives a product delete (as 0072)
  variant_size text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('in','out')),
  qty integer NOT NULL CHECK (qty > 0),
  reason_code text NOT NULL,
  CHECK ((direction = 'in'  AND reason_code IN ('factory_delivery','warranty','found','data_entry','other')) OR
         (direction = 'out' AND reason_code IN ('damaged','expired','lost','tester_sample','gift_promo','data_entry','other'))),
  note text,
  CHECK (reason_code <> 'other' OR length(btrim(coalesce(note,''))) > 0),
  UNIQUE (document_id, position),
  UNIQUE (document_id, product_id, variant_size, direction, reason_code)
);
ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;
ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check
  CHECK (doc_type IN ('stock_count','adjustment_request','requisition','outlet_giveaway','app_setting','stock_io'));
```

- [ ] **Step 1: Write the failing tests.**
  - New cases for the 0106 allowance next to `TestDocEventsDDLAllowanceOfMigration0072IsExact`:
    - the exact 0106 pair is allowed in 0106
    - the 0072 IN-list (without `stock_io`) in 0106 is a violation
    - the 0106 pair plus `ADD COLUMN x int` is a violation
    - the 0106 pair in 0072 or in any other file is a violation
    - all existing 0072 cases are unchanged
  - Gate subtest `schema`, in a rolled-back tx:
    - qty 0 → SQLSTATE 23514
    - `in` with `damaged` → 23514
    - `other` without a note → 23514
    - `posted` without `posted_at` → 23514
    - a duplicate (product, size, direction, reason) → 23505
    - an `inventory_doc_events` row with doc_type `stock_io` inserts
- [ ] **Step 2: Run** `cd backend && go test ./internal/ledger/ -run DocEvents -count=1` → FAIL (0106 allowance unknown). Run the SIO gate → FAIL (tables missing).
- [ ] **Step 3: Write** `0106_stock_io.sql` (starting with `SET LOCAL lock_timeout = '5s';`) and the guard map.
- [ ] **Step 4: Run** both commands → PASS. `python -m unittest discover -s scripts/ci -p "test_postgres_gate.py"` → PASS (ports unique). `go test ./internal/ledger/ -count=1` → PASS.
- [ ] **Step 5: Commit** `feat: stock in/out schema (migration 0106) and SIO gate`.

### Task 3: Pure stock-io rules (reason → kind, approval need, validation)

Reviewer: **Opus** (decides what reaches the ERP as which kind).

**Files:**
- Create: `backend/internal/write/stockio_rules.go`, `backend/internal/write/stockio_rules_test.go`

**Interfaces (Produces):**
```go
const (
	StockIOIn         = "in"
	StockIOOut        = "out"
	maxStockIOLines   = 500
	maxStockIONoteLen = 500
)

type StockIOLineInput struct {
	ProductID   string `json:"productId"`
	VariantSize string `json:"variantSize"`
	Direction   string `json:"direction"`
	Qty         int    `json:"qty"`
	ReasonCode  string `json:"reasonCode"`
	Note        string `json:"note"`
}

type StockIOInput struct {
	Note  string             `json:"note"`
	Lines []StockIOLineInput `json:"lines"`
}

// StockIOKind returns the ledger kind and sign (+1 / -1) of a line; an error for any
// pair outside the Global Constraints table.
func StockIOKind(direction, reasonCode string) (ledger.Kind, int, error)

// stockIONeedsApproval is true iff approvalOn and some code is not factory_delivery/warranty.
func stockIONeedsApproval(approvalOn bool, reasonCodes []string) bool

func validateStockIOInput(in StockIOInput) error
```
`validateStockIOInput` returns plain errors (answered as 400), verbatim:
- `dokumen wajib berisi minimal 1 baris`
- `maksimal 500 baris per dokumen`
- `produk dan ukuran wajib diisi` (product id not a uuid, or blank size)
- `jumlah harus bilangan bulat lebih dari 0`
- `arah harus Masuk atau Keluar`
- `alasan tidak sesuai dengan arah`
- `alasan Lainnya wajib diisi catatan`
- `catatan terlalu panjang` (document or line note over 500)
- `baris dobel: produk, ukuran, arah dan alasan sama`

- [ ] **Step 1: Write the failing tests.**
  - `TestStockIOKind`, table-driven over all 12 table rows, checking kind and sign. These must error: `in`+`damaged`, `out`+`found`, `out`+`warranty`, `in`+`gift_promo`, `in`+`count_variance`, `out`+`opening`, `sideways`+`other`.
  - `TestStockIONeedsApproval`:
    ```go
    {false, []string{"damaged"}, false},
    {true, []string{"factory_delivery", "warranty"}, false},
    {true, []string{"factory_delivery", "found"}, true},
    {true, []string{"data_entry"}, true},
    ```
  - `TestValidateStockIOInput`: one case per message above, plus a valid 500-line input (nil) and 501 lines (error).
- [ ] **Step 2: Run** `cd backend && go test ./internal/write/ -run 'TestStockIO|TestValidateStockIO' -count=1` → FAIL (undefined).
- [ ] **Step 3: Implement.** The reason sets live once, in this file.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `feat: stock in/out reason-to-kind rules`.

### Task 4: Draft lifecycle (create, update, cancel)

Reviewer: **Opus** (outlet scope, numbering, append-only history).

**Files:**
- Create: `backend/internal/write/stockio.go`
- Modify: `backend/internal/write/inventory_approval.go` (add `docTypeStockIO = "stock_io"` next to the other doc types)
- Modify: `backend/internal/handlers/stock_io_integration_test.go`

**Interfaces:**
- Produces:
  - `var ErrStockIOState = apperr.New(apperr.Conflict, "status dokumen tidak mengizinkan aksi ini")`
  - `func (r *Repo) CreateStockIOTx(ctx context.Context, t pgx.Tx, outletID, actor string, in StockIOInput) (string, error)`: validate, check variants, take the number from `nextDocNo("SMK")`, insert lines with `position` 1..n in input order, then a `created` event with data `{number}`.
  - `func (r *Repo) UpdateStockIOTx(ctx context.Context, t pgx.Tx, id, outletID, actor string, in StockIOInput) error`: drafts only. Replaces the note and lines, sets `updated_at`, writes an `updated` event.
  - `func (r *Repo) CancelStockIOTx(ctx context.Context, t pgx.Tx, id, outletID, actor, note string) error`:
    - a draft: any caller of that outlet
    - pending: only `submitted_by`, else 403 `hanya pengaju yang dapat membatalkan dokumen ini`
    - other statuses → `ErrStockIOState`
    - sets `cancelled_by/at` and writes a `cancelled` event with the note
  - Internal:
    - `type stockIODoc struct{ id, number, status, outletID, createdBy, submittedBy string }`
    - `func lockStockIO(ctx context.Context, t pgx.Tx, id string) (stockIODoc, error)`: FOR UPDATE; a non-uuid or missing id → `ErrNotFound`.
    - `func lockOwnStockIO(ctx context.Context, t pgx.Tx, id, outletID string) (stockIODoc, error)`: another outlet → `ErrNotFound`.
    - `type stockIOLine struct{ id, productID, variantSize, direction, reasonCode string; qty, position int }`
    - `func stockIOLines(ctx context.Context, t pgx.Tx, id string) ([]stockIOLine, error)`, ordered by `position`.
- Consumes: `validateStockIOInput`, `nextDocNo`, `checkVariantsExist` + `variantRef` (requisition_repo.go), `insertDocEvent`, `nullStr`, `nullUUID`.

- [ ] **Step 1: Write the failing gate subtests.** They call the repo inside `h.Write.WithTx`.
  - `draft_create_numbered`: the number matches `^SMK-\d{4}-\d{5}$`; status `draft`; positions 1..n; one `created` event; zero `stock_movements` rows with ref_type `stock_io`.
  - `draft_update_replaces_lines`: positions renumbered; an `updated` event with the editor as actor.
  - `draft_scope`: update / cancel with the outlet B id → `ErrNotFound`.
  - `draft_update_after_cancel`: `ErrStockIOState`.
  - `draft_unknown_size`: the error contains `tidak ada untuk produk ini`.
- [ ] **Step 2: Run** the SIO gate → FAIL (undefined methods).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the SIO gate → PASS. Also `cd backend && go vet ./... && go test ./internal/write/ ./internal/ledger/ -count=1` (the guards: `stockio.go` names no stock table).
- [ ] **Step 5: Commit** `feat: stock in/out drafts`.

### Task 5: Submit, approve, reject and the post

Reviewer: **Opus** (stock ledger, outbox, approvals, lock order).

**Files:**
- Modify: `backend/internal/write/stockio.go`
- Modify: `backend/internal/write/warehouse.go` (one helper; the file is already a classified bumper and recorder in both guards)
- Modify: `backend/internal/write/inventory_approval.go`. `touchedBy` gains `OR EXISTS (SELECT 1 FROM stock_io_documents WHERE id=$1 AND (created_by=$2::uuid OR submitted_by=$2::uuid))`; update its comment.
- Modify: `backend/internal/integration/erp/payload_test.go`
- Modify: `backend/internal/handlers/stock_io_integration_test.go`

**Interfaces:**
- Produces:
  - `type StockDelta struct{ ProductID, VariantSize string; Qty int }`
  - `func addOutletStock(ctx context.Context, t pgx.Tx, outletID string, deltas []StockDelta) error` (in `warehouse.go`). This is a signed upsert summed per key, in ONE statement, inserting and locking rows in (product_id, variant_size) order. Qty 0 creates or locks a row without a change. It touches only `stock` (keeps `available` and `par_level`). It may delegate to `upsertReceiptStock`.
  - `func (r *Repo) SubmitStockIOTx(ctx context.Context, t pgx.Tx, id, outletID, actor string) error`:
    1. `lockOwnStockIO`; the document must be a draft (else `ErrStockIOState`).
    2. Load the lines (at least one) and re-check the variants.
    3. `approvalRequiredOn(ctx, t)`.
    4. Set `submitted_by/at` and write a `submitted` event.
    5. If `stockIONeedsApproval`: status `pending_approval`. Otherwise: status `posted`, `posted_at = now()`, an `applied` event with data `{receipt, adjust, writeOff}` line counts, then `postStockIO`.
  - `func (r *Repo) ApproveStockIOTx(ctx context.Context, t pgx.Tx, id, approverID, note string) error`:
    1. `lockStockIO`.
    2. `requireApprover(ctx, t, approverID, doc.outletID)`.
    3. The document must be pending (else `ErrApprovalNotPending`).
    4. `touchedBy(DocRef{docTypeStockIO, id})` → `ErrApprovalSelf`.
    5. Set `decided_by/at`, `decision_note`, status `posted`, `posted_at`.
    6. Write the `approved` and `applied` events.
    7. `postStockIO` with actor = the submitter.
  - `func (r *Repo) RejectStockIOTx(ctx context.Context, t pgx.Tx, id, approverID, note string) error`:
    1. Lock.
    2. `requireApprover`.
    3. The document must be pending.
    4. If the approver is the submitter → 409 `pengaju tidak dapat menolak dokumennya sendiri; gunakan batalkan`.
    5. Status `rejected` with `decided_by/at` and `decision_note`, plus a `rejected` event.
  - `func postStockIO(ctx context.Context, t pgx.Tx, doc stockIODoc, lines []stockIOLine, actor string) error`: exactly the "Post order" constraint, with `ledger.LocOutlet`.
- Consumes: `StockIOKind`, `stockIONeedsApproval`, `approvalRequiredOn`, `requireApprover`, `touchedBy`, `insertDocEvent`, `stockOutletWork`, `ledger.RecordDeltas`, `ledger.DocumentID`.

- [ ] **Step 1: Write the failing tests.**
  - Gate subtests (fixture products P1, P2, P3; approval off unless stated):
    - `post_approval_off`. Lines:
      - P1 +24 `factory_delivery`
      - P2 +3 `found`
      - P1 −2 `damaged`
      - P2 −1 `data_entry`
      - P3 −1 `gift_promo` (P3 starts with no stock row)

      Submit, then assert:
      - status `posted`; stock P1 +22, P2 +2, P3 = −1
      - three distinct `document_id`s equal to `ledger.DocumentID("stockio:<id>:receipt", 0)`, the `:adjust` one and the `:write_off` one
      - every row has ref_type `stock_io`, ref_id = the doc id, ref_number = the doc number, ref_line = the line id, dedupe_key `stockio:<id>:<line id>`
      - write_off qty < 0, receipt qty > 0
      - `erp_outbox` has exactly 3 rows for those document ids, kinds `receipt` / `adjust` / `write_off`
      - `outlet_stock_seq` of outlet A advanced by exactly 1
      - all rows share one `occurred_at`
    - `chain_same_sku_all_kinds`. P1 lines: +5 `factory_delivery`, +2 `found`, −3 `expired`. Ordered by seq, each row's `qty_before` = the previous `qty_after`, and the last `qty_after` = live stock.
    - `all_or_nothing`: save a draft, delete one line's `product_variants` row, then submit → error. Status still `draft`, zero `stock_io` movements, stock unchanged.
    - `double_post_refused`:
      - submit again → `ErrStockIOState`
      - on a pending document: approve twice (second → `ErrApprovalNotPending`)
      - cancel then approve → `ErrApprovalNotPending`
      - movement and outbox counts unchanged after every refusal
    - `approval_rule_mixed_lines`: with approval on, a document of only `factory_delivery` + `warranty` posts on submit. The same plus one `found` line → `pending_approval` and zero movements. The covering approver approves → `posted`, with every row's `occurred_at >= decided_at`.
    - `editor_cannot_approve`: manager A creates, manager A2 edits (an `updated` event), the admin submits. Then manager A2 approve → `ErrApprovalSelf`, admin approve → `ErrApprovalSelf`, and the second admin approves → OK.
    - `approve_scope_and_reject`:
      - manager B → 403
      - the cashier → 403
      - the submitter rejecting → 409
      - a covering approver rejects with a note → `rejected`, and a later submit → `ErrStockIOState`
      - cancel of a pending document by a non-submitter → 403
    - `lock_order_concurrent`: 10 rounds running in parallel:
      - (a) submit a document with lines [P2, P1] (approval off)
      - (b) `CreateLocationGoodsReceipt` at outlet A with lines [P1, P2]

      No error may contain `40P01`, and the final stock equals the sum of all deltas.
  - Unit `TestBuildDocumentStockIOKinds` in `payload_test.go`: for kinds `receipt`, `adjust`, `write_off` (RefType `stock_io`) and `opening` (RefType `stock_count`), `BuildDocument` returns `Kind` = the kind, `Ref.Type` = the ref type, each line's `Reason` = the kind, and the qty sign is preserved.
- [ ] **Step 2: Run** the SIO gate → FAIL. Then `cd backend && go test ./internal/integration/erp/ -run StockIO -count=1`: expected to PASS already, which documents that the payload has no special cases. If it fails, stop and report; do not add special cases without review.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the SIO gate → PASS. Also `--only ST,SL,AP` → PASS (stock seq, ledger, approvals), `go test ./internal/write/ ./internal/ledger/ -count=1` → PASS (guards), and `go vet ./...`.
- [ ] **Step 5: Commit** `feat: post stock in/out documents to the ledger and ERP outbox`.

### Task 6: OpenAPI, read, handlers and routes for stock-io

Reviewer: **Opus** (generated types, idempotency, outlet scope).

**Files:**
- Modify: `backend/api/openapi.yaml`; regenerate `backend/internal/api/api.gen.go` and `packages/api/src/schema.d.ts`
- Create: `backend/internal/read/stock_io.go`, `backend/internal/handlers/stock_io.go`
- Modify: `backend/internal/write/stockseq_guard_test.go`: add `"internal/read/stock_io.go": false`. It is a read-only `liveQty` join, and every file that mentions the stock table must be listed (the same as `read/inventory.go`). It is the only new stock-guard allowlist entry in the plan (Task 2 separately adds the exact 0106 doc-events allowance).
- Modify: `backend/internal/server/server.go` (routes in the `manage_inventory` group near line 356)
- Modify: `backend/internal/handlers/stock_io_integration_test.go`
- Create: `backend/internal/server/stock_io_routes_test.go`. Follow `erp_outbox_routes_test.go`, if `newRouteHarness` can issue a token without `manage_inventory`; otherwise say so in the commit body and skip.

**Interfaces:**
- OpenAPI schemas (all new fields optional and none nullable):
  - `StockIoDirection` enum `[in, out]`
  - `StockIoReasonCode` enum `[factory_delivery, warranty, found, data_entry, other, damaged, expired, lost, tester_sample, gift_promo]`
  - `StockIoStatus` enum `[draft, pending_approval, posted, rejected, cancelled]`
  - `StockIoLineInput {productId uuid, variantSize, direction, qty int minimum 1, reasonCode, note?}`
  - `StockIoInput {note?, lines: StockIoLineInput[] minItems 1 maxItems 500}`
  - `StockIoLine {id, position, productId, productName?, variantSize, sku?, direction, qty, reasonCode, note?, ledgerKind enum [receipt, adjust, write_off], liveQty}`
  - `StockIoDocument {id, number, status, outletId, outletName?, note?, lines, inQty, outQty, createdBy, createdByName?, createdAt, updatedAt, submittedBy?, submittedByName?, submittedAt?, decidedBy?, decidedByName?, decidedAt?, decisionNote?, postedAt?, cancelledAt?, events: InventoryDocEvent[]}`
  - `StockIoSummary {id, number, status, outletId, outletName?, lineCount, inQty, outQty, createdByName?, createdAt, submittedAt?, postedAt?}`
  - Envelopes: `StockIoDocumentResponse {data}`, `StockIoListResponse {data, meta}`
- Paths (every POST/PUT requires the `Idempotency-Key` header; errors use `Error`):
  - `GET /api/v1/inventory/stock-io` with `status`, `page`, `limit` → `StockIoListResponse`
  - `POST /api/v1/inventory/stock-io` (body `StockIoInput`) → 201 `StockIoDocumentResponse`
  - `GET /api/v1/inventory/stock-io/{id}`
  - `PUT /api/v1/inventory/stock-io/{id}` (body `StockIoInput`)
  - `POST .../{id}/submit` (no body)
  - `POST .../{id}/approve` (body `InventoryCancelInput`, i.e. an optional note)
  - `POST .../{id}/reject` (body `InventoryRejectInput`)
  - `POST .../{id}/cancel` (body `InventoryCancelInput`)
  - Each of these POST/PUT answers 200 `StockIoDocumentResponse`.
- Read:
  - `func StockIODocumentOn(ctx context.Context, q RowQuerier, s Scope, id string) (api.StockIoDocument, error)`
  - `func (r *Repo) StockIODocument(ctx context.Context, s Scope, id string) (api.StockIoDocument, error)`
  - `type StockIOFilter struct{ Status string }`
  - `func (r *Repo) StockIODocuments(ctx context.Context, s Scope, f StockIOFilter, page, limit int) ([]api.StockIoSummary, int, error)`
  - Scope SQL: `($1::boolean OR d.outlet_id = NULLIF($2,'')::uuid)`. The list orders by `created_at DESC, id`; lines by `position`.
  - `ledgerKind` is a SQL `CASE` over the same table as `StockIOKind`; the `http_flow` subtest pins the two against each other.
  - `liveQty` = `COALESCE` of the outlet stock row, 0.
- Handlers: `ListStockIO`, `GetStockIO`, `CreateStockIO`, `UpdateStockIO`, `SubmitStockIO`, `ApproveStockIO`, `RejectStockIO`, `CancelStockIO`.
  - Create, update and submit: `requireIdempotencyKey`, then the outlet from `ctxOutlet(r)` (400 `tidak ada outlet aktif`), then `keyedMutated`.
  - Approve, reject and cancel: pre-read with `scope(r)` (404), as `RejectAdjustmentRequest` does. They need no active outlet; cancel passes the document's own outlet to the repo.
  - `OpType`: `bo.stock_io.create`, `.update`, `.submit`, `.approve`, `.reject`, `.cancel`. `Payload` includes the outlet or id and the body.
  - `Outcome` = `StockIODocumentOn(ctx, q, read.Scope{CrossAll: true}, id)`. `OnErr` = `countConflict(w, r, err) || inventoryErr(r)(w, err)`. Create answers 201. Reject uses `decodeRejectNote`.
- Routes: all eight in the `manage_inventory` group; approve under `r.With(mw.RateLimit(c, "invapprove", 20, time.Minute))`.

- [ ] **Step 1: Write the failing tests.** Gate HTTP subtests; register the eight routes on the test router:
  - `http_keyless_400`
  - `http_create_replay`: the same key + body twice → 201 both times with the same id; the same key with another body → 409.
  - `http_no_active_outlet`: an admin token without an outlet → 400.
  - `http_scope`: manager B GET of an outlet A document → 404; the list as manager B excludes it.
  - `http_flow`: create → submit (approval on) → manager A2 approves with body `{"pin":"1234","note":"ok"}` → 200 `posted`. Every line `ledgerKind` equals `StockIOKind(direction, reasonCode)`.
  - `http_reject_needs_note`: an empty body → 400 `catatan penolakan wajib diisi`.

  Route test: a token without `manage_inventory` → 403 on `GET /api/v1/inventory/stock-io`.
- [ ] **Step 2: Run** the SIO gate → FAIL (handlers missing).
- [ ] **Step 3: Implement** in OpenAPI → codegen → read → handlers → routes order.
- [ ] **Step 4: Run**
  - the SIO gate → PASS
  - `cd backend && go run ./cmd/codegen -check && go vet ./... && go test ./internal/server/ ./internal/write/ ./internal/ledger/ -count=1` → PASS
  - `corepack pnpm gen:check && corepack pnpm typecheck:ci` → PASS
- [ ] **Step 5: Commit** `feat: stock in/out API`.

### Task 7: Approval queue and Kartu Stok rows for stock-io

Reviewer: **Opus** (generated types, approval visibility).

**Files:**
- Modify: `backend/internal/read/inventory_approvals.go`. Add a third UNION branch to `approvalQueueSQL`, gated by `$3` (manage_inventory) plus the scope clause:
  - `'stock_io'`, `d.number`, `'outlet'`, `d.outlet_id`, `o.name`
  - `d.submitted_by`, `u.display_name`, `d.submitted_at`
  - lines = the line count; net = the sum of `CASE direction WHEN 'in' THEN qty ELSE -qty END`
  - `WHERE d.status = 'pending_approval'`
- Modify: `backend/internal/handlers/list_params.go` (`approvalFilter` kind enum += `"stock_io"`)
- Modify: `backend/internal/read/movements.go`:
  - `movementSelect` adds `LEFT JOIN stock_io_documents sio ON m.ref_type='stock_io' AND sio.id=m.ref_id` and `LEFT JOIN stock_io_lines sil ON m.ref_type='stock_io' AND sil.document_id=m.ref_id AND sil.id::text=m.ref_line`.
  - Doc number = `COALESCE(sar.number, sio.number)`; approver user = `COALESCE(sar.approved_by, sc.approved_by, sio.decided_by)`; the reason-text `COALESCE` gains `sil.note`.
  - New last column `sil.reason_code` → `StockMovementRow.stockIoReasonCode`, scanned in `scanMovement`.
  - Warranty marker: `isWarranty` in `movementSelect` and the `warranty` flag in the `movementLedgerSummary` `rng` CTE become `COALESCE(gr.source = 'warranty', sil.reason_code = 'warranty', false)`. The summary CTE needs the same `sil` join. This keeps a stock-io Penggantian garansi marked as warranty, like a goods receipt.
- Modify: `backend/api/openapi.yaml`:
  - `ApprovalQueueItem.type` enum += `stock_io` (the `number` description covers stock-io)
  - the `kind` query param enum of `/inventory/approvals` += `stock_io`
  - `StockMovementRow.stockIoReasonCode` (optional `$ref` to `StockIoReasonCode`)
- Regenerate both sides.
- Modify: `backend/internal/handlers/stock_io_integration_test.go`

**Interfaces (Produces):** `read.ApprovalFilter.Kind` accepts `"stock_io"`; `api.StockMovementRow.StockIoReasonCode *api.StockIoReasonCode`.

- [ ] **Step 1: Write the failing tests.** Gate subtests:
  - `queue_lists_stock_io`: a pending document (2 lines: +3 `found`, −1 `damaged`) appears for a `manage_inventory` token with `type` `stock_io`, `lines` 2, `netDelta` 2, and `number` = the doc number. A count-only token does not see it, and manager B does not see it. `kind=stock_io` narrows the list; `pendingCount` includes it.
  - `movements_read_stock_io`: after posting, `ForEachMovement` for outlet A and P1 returns rows with `RefType` `stock_io`, `DocNumber` = the doc number, `StockIoReasonCode` = the line code, `ReasonText` = the line note, and `ApprovedByName` = the approver name. A posted `warranty` line has `IsWarranty` true in both the row read and the summary groups.
- [ ] **Step 2: Run** the SIO gate → FAIL.
- [ ] **Step 3: Implement.** Keep the scan argument order in step with the SELECT.
- [ ] **Step 4: Run** `--only SIO,AP,MV,SL` → PASS. Also `go run ./cmd/codegen -check`, `corepack pnpm gen:check && corepack pnpm typecheck:ci` → PASS.
- [ ] **Step 5: Commit** `feat: stock in/out in Persetujuan Stok and the Kartu Stok`.

### Task 8: Go-live opname (migration 0107, opening ledger kind, check endpoint)

Reviewer: **Opus** (opening stock to the ERP, count path).

**Files:**
- Create: `backend/internal/db/migrations/0107_stock_count_go_live.sql`, `backend/internal/read/golive.go`, `backend/internal/write/stockcount_golive_test.go`
- Modify:
  - `backend/internal/write/stockcount.go`:
    - `StockCountCreate.Type` (json `type`); `countRow.countType`; `readCountRow` selects `type`
    - `countLedgerDoc` takes the type
    - `applyCountDeltas` skips zero-delta ledger lines for go-live (the stock upsert stays)
    - `CreateStockCount` validates the type and maps the unique violation
  - `backend/internal/write/stockcount_approval.go` (`lockCountForDecision` selects `type`)
  - `backend/internal/read/stock_counts.go` (adds `'type', sc.type` to the JSON)
  - `backend/api/openapi.yaml`: `StockCountType` enum `[regular, go_live]`; `StockCount.type` (required); `StockCountCreateInput.type` (optional); `GoLiveCheck` + `GoLiveCheckResponse`; path `GET /api/v1/inventory/go-live-check`
  - regenerate both sides
  - `backend/internal/server/server.go` (the route in the `manage_stock_count` group)
  - `backend/internal/handlers/stock_counts.go` (`GoLiveCheck` handler)
  - `backend/internal/handlers/stock_io_integration_test.go`

**Interfaces:**
```sql
SET LOCAL lock_timeout = '5s';
ALTER TABLE stock_counts ADD COLUMN type text NOT NULL DEFAULT 'regular' CHECK (type IN ('regular','go_live'));
ALTER TABLE stock_counts ADD CONSTRAINT stock_counts_go_live_outlet CHECK (type <> 'go_live' OR outlet_id IS NOT NULL);
CREATE UNIQUE INDEX stock_counts_one_go_live ON stock_counts (outlet_id) WHERE type = 'go_live' AND status <> 'cancelled';
```
```go
var ErrGoLiveExists = apperr.New(apperr.Conflict, "Outlet ini sudah punya opname go-live.")

// go_live: Kind ledger.KindOpening, Key "opening:count:"+id; otherwise exactly as today.
// RefType "stock_count" either way.
func countLedgerDoc(id string, loc countLoc, actor string, n int, countType string) ledger.Document

func (r *Repo) GoLiveCheck(ctx context.Context, outletID string) (api.GoLiveCheck, error) // package read
```
- `CreateStockCount`: SQLSTATE 23505 on `stock_counts_one_go_live` → `ErrGoLiveExists`. A warehouse go-live → plain 400 `Opname go-live hanya untuk outlet`. An unknown type → 400 `jenis opname tidak valid`.
- `GoLiveCheck {movementCount int, movementsCapped bool, undeliveredErpCount int, goLiveCountId? uuid, goLiveCountStatus? string}`:
  - `movementCount`: the outlet `stock_movements`, capped at 1000 (`movementsCapped` true at the cap).
  - `undeliveredErpCount`: the outlet `erp_outbox` rows with `status NOT IN ('delivered','replayed')`.
  - The id and status are those of the non-cancelled go-live count, if any.
- Handler `GoLiveCheck`: the outlet comes from `ctxOutlet(r)` (400 if none) → `api.GoLiveCheckResponse{Data}`.

- [ ] **Step 1: Write the failing tests.**
  - Unit `TestCountLedgerDocKind`: `regular` → `KindCount`, key `count:<id>`; `go_live` → `KindOpening`, key `opening:count:<id>`; both `RefType` `stock_count`.
  - Gate subtests:
    - `go_live_create_rules`: an outlet go-live is created and `type` is read back as `go_live`. A warehouse go-live → 400. While the first is still planned, a second go-live answers the existing `ErrCountPlanned`. After the first is cancelled, a new go-live succeeds.
    - `go_live_writes_opening_no_zero_lines`, with approval off. The outlet stock is P1=4, P2=0, P3=7. Counted P1=10, P2=0, P3=7, then complete. Expect:
      - stock P1 = 10
      - the count movements are kind `opening`, exactly 1 row (P1 +6), key prefix `opening:count:`
      - no row for P2 or P3
      - one `erp_outbox` row with kind `opening`
      - a regular count afterwards still writes kind `count`
    - `go_live_once`: after completion, creating a go-live → 409 `Outlet ini sudah punya opname go-live.`
    - `go_live_approval`: with approval on, submit then approve (no PIN) writes `opening`.
    - `go_live_check`: a fresh outlet → zeros and no id. After movements and pending outbox rows → counts > 0. With a go-live in place → its id and status.
- [ ] **Step 2: Run** `cd backend && go test ./internal/write/ -run TestCountLedgerDocKind -count=1` → FAIL; the SIO gate → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**
  - the unit test and `--only SIO,SC,CV,AP,ST,SL` → PASS
  - `go run ./cmd/codegen -check && go vet ./...` → PASS
  - `corepack pnpm gen:check && corepack pnpm typecheck:ci` → PASS. `StockCount.type` is now required, so fix any TS fixture that builds a `StockCount` (POS included).
- [ ] **Step 5: Commit** `feat: go-live stock count posts opening stock (migration 0107)`.

---

## Slice 2: Backoffice (`claude/stock-in-out-backoffice`, stacked on slice 1)

### Task 9: API client, labels and pure form rules

Reviewer: **Opus** (generated types; the approval preview mirrors the server rule).

**Files:**
- Modify: `packages/api/src/client.ts` (type exports and methods)
- Modify: `apps/backoffice/src/api.ts` (`CATALOGUE_WRITES` += `'submitStockIo'`, `'approveStockIo'`)
- Create: `apps/backoffice/src/lib/labels/stockIo.ts`, `apps/backoffice/src/screens/stockio/stockIoForm.ts`, `apps/backoffice/src/screens/stockio/stockIoForm.test.ts`

**Interfaces (Produces):**
- Client types: `StockIoDocument`, `StockIoSummary`, `StockIoInput`, `StockIoLineInput`, `StockIoReasonCode`, `StockIoDirection`, `StockIoStatus`, `GoLiveCheck`, `StockCountType`, each `S['...']`.
- Client methods:
```ts
listStockIo: (params: { status?: StockIoStatus; page?: number; limit?: number }) => Promise<ListResult<StockIoSummary>>
getStockIo: (id: string, opts?: RequestOptions) => Promise<StockIoDocument>
createStockIo: (input: StockIoInput, idempotencyKey: string, opts?: RequestOptions) => Promise<StockIoDocument>
updateStockIo: (id: string, input: StockIoInput, idempotencyKey: string, opts?: RequestOptions) => Promise<StockIoDocument>
submitStockIo: (id: string, idempotencyKey: string, opts?: RequestOptions) => Promise<StockIoDocument>
cancelStockIo: (id: string, input: { note?: string }, idempotencyKey: string, opts?: RequestOptions) => Promise<StockIoDocument>
approveStockIo: (id: string, input: { note?: string }, idempotencyKey: string, opts?: RequestOptions) => Promise<StockIoDocument>
rejectStockIo: (id: string, input: { note: string }, idempotencyKey: string, opts?: RequestOptions) => Promise<StockIoDocument>
getGoLiveCheck: (opts?: RequestOptions) => Promise<GoLiveCheck>
// createStockCount input gains `type?: StockCountType`
```
- `lib/labels/stockIo.ts`: `STOCK_IO_REASON` (the table labels, verbatim), `STOCK_IO_STATUS` (`Draf` … `Dibatalkan` with tones), `STOCK_IO_DIRECTION` (`Masuk` / `Keluar`); all `LabelMap`s.
- `stockIoForm.ts`:
```ts
export const REASONS_BY_DIRECTION: Readonly<Record<StockIoDirection, readonly StockIoReasonCode[]>> // table order
export function needsApproval(approvalOn: boolean, lines: ReadonlyArray<{ reasonCode: StockIoReasonCode | '' }>): boolean // twin of stockIONeedsApproval
export interface FormLine { key: string; productId: string; variantSize: string; productName: string; stockNow: number
  direction: StockIoDirection; qty: string; reasonCode: StockIoReasonCode | ''; note: string }
export function lineError(l: FormLine): string | null            // Task 3 messages
export function overStockWarning(l: FormLine): string | null
export function isGiftHint(l: FormLine): boolean
export function totals(lines: readonly FormLine[]): { inQty: number; outQty: number }
export function toInput(note: string, lines: readonly FormLine[]): StockIoInput
export function withDirection(l: FormLine, d: StockIoDirection): FormLine // new object; clears a reason invalid for d
```

- [ ] **Step 1: Write the failing test** `stockIoForm.test.ts`:
  - `REASONS_BY_DIRECTION.in` equals `['factory_delivery','warranty','found','data_entry','other']`.
  - `needsApproval(true, [{reasonCode:'factory_delivery'},{reasonCode:'warranty'}])` is false; adding `found` makes it true; `needsApproval(false, [{reasonCode:'damaged'}])` is false.
  - `lineError` covers qty `'0'`, `'1.5'`, `''`, `other` without a note, and a reason invalid for the direction.
  - `overStockWarning` on an out line of qty 5 with stock 3 → `Qty keluar melebihi stok kini (3). Stok akan minus.`; an in line → null.
  - `withDirection` from out / `damaged` to in clears the reason and leaves the input object unchanged.
  - `toInput` trims notes and parses qty.
- [ ] **Step 2: Run** `corepack pnpm --filter @mandalika/backoffice test -- stockIoForm` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same test → PASS; `corepack pnpm typecheck:ci` → PASS.
- [ ] **Step 5: Commit** `feat(backoffice): stock in/out client and form rules`.

### Task 10: Stok Masuk/Keluar screens (list, form, detail) and the inventory tab

Reviewer: **Opus** (stock writes, idempotency keys, outlet header).

**Files:**
- Create: `apps/backoffice/src/screens/stockio/StockIoSection.tsx`, `StockIoList.tsx`, `StockIoForm.tsx`, `StockIoDetail.tsx` (exports `StockIoDetailBody`, the presentational part), `stockIoRoute.ts`, `stockIoRoute.test.ts`
- Modify:
  - `apps/backoffice/src/lib/router/routes.ts`: `INVENTORY_TABS` inserts `tab('stokMasukKeluar', 'stok-masuk-keluar', 'Stok Masuk/Keluar', 'manage_inventory')` after `transfer`
  - `apps/backoffice/src/lib/router/routes.test.ts` (the tab list)
  - `apps/backoffice/src/screens/Warehouses.tsx` (`InventoriTab` + render)
  - `apps/backoffice/src/screens/inventory/GoodsReceiptsList.tsx`: the subtitle becomes `Setiap barang yang masuk ke outlet dan gudang. Outlet mencatat barang masuk di Stok Masuk/Keluar; gudang dari Kartu Stok.`

**Interfaces (Produces):**
```ts
export type StockIoView =
  | { kind: 'list'; outletId?: string }
  | { kind: 'create'; outletId?: string; prefill?: { productId: string; variantSize: string; direction?: StockIoDirection } }
  | { kind: 'detail'; id: string }
  | { kind: 'edit'; id: string }
export function stockIoViewFromPath(path: readonly string[], query: URLSearchParams): StockIoView
export function stockIoHash(view: StockIoView): string
```
- Paths follow the `requisitionRoute.ts` pattern: `#/inventori/stok-masuk-keluar`, `/baru?produk=<pid>|<size>&arah=masuk|keluar`, `/<id>`, `/<id>/ubah`, plus `lokasi=outlet:<id>` on list and create (the `kartuStokUrl.ts` convention). Use `encodeSku` / `decodeSku` from `kartuStokUrl.ts`.
- **Which outlet a document belongs to.** The server takes the outlet from X-Outlet-Id, but the Kartu Stok and Stok Produk show a location picked in the URL, which can differ from the header outlet. So:
  - a new document uses the route `outletId` (falling back to the active outlet; with neither, the outlet picker); an existing one uses `doc.outletId`
  - every stock-io call (get, create, update, submit, cancel, approve, reject) sends `opts.headers['X-Outlet-Id']` = that outlet
  - the form header shows the outlet name
  - otherwise a manager viewing outlet B with active outlet A would post B's lines against A's stock

- Behavior:
  - **List.** Columns: `No.`, `Tanggal`, `Status`, `Baris`, `Masuk`, `Keluar`, `Dibuat oleh` (spec 5.1). In the combined view (no active outlet), follow `RequisitionList.tsx:121`: pick an outlet before `+ Dokumen baru`.
  - **Keys.** Every write uses one `newIdempotencyKey()` per user action, kept in a ref across retries.
  - **Form.**
    - `Catatan dokumen`, then a product search (reuse the picker `RequisitionForm.tsx` uses), then rows with `Stok kini`, `Arah`, `Qty`, `Alasan` and `Catatan`.
    - `Stok kini` comes from `api.getTransferLocationStock('outlet', outletId)`, the same read as `LocationStockView`. A saved document shows the server `liveQty`.
    - Shows the gift hint when `isGiftHint`, the over-stock warning per line, and the approval preview when `needsApproval(settings.inventoryApprovalRequired, lines)`.
    - Buttons: `Batal`, `Simpan draf` (create or update), `Kirim` (save, then submit).
    - A route prefill adds that line.
  - **Detail.**
    - Shows the header fields, the lines with `ledgerKind`, and the events.
    - Draft: `Ubah`, `Kirim`, `Batalkan`. Pending: `Batalkan`, shown to the submitter only.
    - Rejected: shows `decisionNote`.
  - Light "Kertas & Emas" only: reuse `ui/` (Card, DataTable, Button, Field, Badge, ConfirmDialog, Modal). No new tokens.

- [ ] **Step 1: Write the failing test** `stockIoRoute.test.ts`: the round trip of all four views, with and without `outletId` (`lokasi=outlet:<id>`). A `lokasi` that is not an outlet → no `outletId`. A `produk` value without a bar → create without a prefill; a non-uuid id → list. Update `routes.test.ts` so the tab keys equal `['stok','transfer','stokMasukKeluar','barangMasuk','bahan','opname']`.
- [ ] **Step 2: Run** `corepack pnpm --filter @mandalika/backoffice test -- stockIoRoute routes` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests → PASS; `corepack pnpm typecheck:ci && corepack pnpm --filter @mandalika/backoffice build` → PASS. Design check on the local stack (`roletest`): compare the form side by side with the spec 5.1 sketch and with `RequisitionForm`, and attach screenshots to the PR.
- [ ] **Step 5: Commit** `feat(backoffice): Stok Masuk/Keluar screens`.

### Task 11: Retire the outlet slide-overs; Kartu Stok labels and links

Reviewer: **Opus** (removes the outlet direct stock-set path from the UI).

**Files:**
- Modify:
  - `apps/backoffice/src/screens/inventory/LocationStockView.tsx`:
    - Outlet: the header button `Stok Masuk/Keluar` → `stockIoHash({ kind: 'create', outletId: location.id })`; the row action becomes a link `Stok masuk/keluar` → create with the same `outletId` and `prefill`. Build both through one pure helper, `stockIoLinkFor(location, row?, direction?)`, in `stockIoRoute.ts`.
    - Warehouse: `GoodsInSlideOver` / `AdjustSlideOver` stay exactly as today.
  - `apps/backoffice/src/screens/inventory/StockCard.tsx`: an outlet shortcut navigates to create with `prefill` (`arah=masuk` for receive, none for adjust); a warehouse keeps the slide-overs.
  - `apps/backoffice/src/lib/labels/ledger.ts`: `write_off` → `Barang Keluar`, `opening` → `Stok Awal`. The `LEDGER_BUCKET.penyesuaian.hint` becomes `Penyesuaian, selisih opname, barang keluar, stok awal (opname go-live)`.
  - `apps/backoffice/src/lib/labels/erp.ts`: `ERP_KIND.write_off` → `Barang keluar`, `opening` → `Stok awal`.
  - `apps/backoffice/src/screens/inventory/stockCardFormat.ts`: `REF_TYPE_LABEL.stock_io = 'Dokumen stok masuk/keluar'`.
  - `apps/backoffice/src/screens/inventory/documentRef.ts`: `DocRef.type` gains `'stockIo'`; `case 'stock_io'` → `{ type: 'stockIo', id: m.refId, label }`.
  - `apps/backoffice/src/screens/inventory/DocumentModal.tsx`: a `stockIo` branch fetches `api.getStockIo` and renders `StockIoDetailBody` read-only.
  - The movement reason cell: when `stockIoReasonCode` is set, show `STOCK_IO_REASON[code].label` (plus `: note`).
  - `apps/backoffice/src/screens/stockio/stockIoRoute.ts` (`stockIoLinkFor`)
  - Tests: `stockIoRoute.test.ts`, `documentRef.test.ts`, `stockCardFormat.test.ts`, `screens/integration/erpOutboxFormat.test.ts`.

- [ ] **Step 1: Write the failing tests.**
  - `stockIoRoute.test.ts`: `stockIoLinkFor({ kind: 'outlet', id: B }, row)` carries `lokasi=outlet:B` and the row SKU; a warehouse location → null (no link).
  - `documentRef.test.ts`: a `stock_io` row with `refId` → `{ type: 'stockIo', id, label: docNumber }`; without `refId` → null.
  - `stockCardFormat.test.ts`: `refTypeLabel('stock_io') === 'Dokumen stok masuk/keluar'`; `MOVEMENT_KIND_LABEL.write_off === 'Barang Keluar'`; `MOVEMENT_KIND_LABEL.opening === 'Stok Awal'`.
  - Update the `erpOutboxFormat.test.ts` expectation for `write_off`.
- [ ] **Step 2: Run** `corepack pnpm --filter @mandalika/backoffice test -- stockIoRoute documentRef stockCardFormat erpOutboxFormat` → FAIL.
- [ ] **Step 3: Implement.** `grep -rn "Penghapusan\|Saldo Awal" apps/backoffice/src` must then return nothing; fix any literal in `MovementSummary.tsx`, `StockCard.tsx` or `pergerakanBuckets.ts`.
- [ ] **Step 4: Run** the tests → PASS; `corepack pnpm typecheck:ci` → PASS. Manual check on the local stack: an outlet Stok Produk shows no Barang Masuk / Penyesuaian slide-over; a warehouse still does.
- [ ] **Step 5: Commit** `feat(backoffice): outlet stock entry goes through Stok Masuk/Keluar`.

### Task 12: Persetujuan Stok without a PIN, with stock-io rows

Reviewer: **Opus** (approvals UI).

**Files:**
- Create: `apps/backoffice/src/screens/approvals/ApproveModal.tsx` (a note field and `Setujui`; one idempotency key per open; errors via `approveErrorMessage`)
- Delete: `apps/backoffice/src/screens/approvals/PinModal.tsx`
- Modify:
  - `apps/backoffice/src/screens/approvals/ApprovalDetail.tsx`:
    - a three-way branch on `item.type`; `stock_io` fetches `getStockIo` and renders `StockIoDetailBody`
    - approve calls `approveAdjustmentRequest` / `approveStockCount` / `approveStockIo` with `{ note }` only
    - reject calls `rejectStockIo` for stock-io
  - `apps/backoffice/src/screens/approvals/ApprovalQueue.tsx` (type label `Stok Masuk/Keluar`)
  - `apps/backoffice/src/screens/approvals/approvalFilters.ts` (`KINDS` += `'stock_io'`) and its test
  - `apps/backoffice/src/screens/approvals/approvalStrip.ts` (if it maps types) and its test
  - `apps/backoffice/src/lib/inventoryApproval.ts`: remove `isValidPin`. In `approveErrorMessage`: 403 → `Anda tidak berwenang menyetujui dokumen ini.`; drop the 429 branch; a 409 shows the server message.
  - `apps/backoffice/src/lib/inventoryApproval.test.ts`
  - `apps/backoffice/src/screens/SettingsScreen.tsx:130`: the hint becomes `Koreksi stok, stok keluar dan opname harus disetujui peran penyetuju (di bawah); penyetuju bukan pengaju (four-eyes).`

**Interfaces (Produces):**
```ts
export function ApproveModal(props: { title: string; onApprove: (note: string, idemKey: string) => Promise<void>; onClose: () => void }): JSX.Element
```

- [ ] **Step 1: Write the failing tests.**
  - `approvalFilters.test.ts`: the `kind=stock_io` round trip.
  - `inventoryApproval.test.ts`: a 403 `ApiError` → `Anda tidak berwenang menyetujui dokumen ini.`; a 429 now returns `e.message`; the `isValidPin` cases are removed.
  - `approvalStrip.test.ts`: a `stock_io` item renders its label (if the strip maps types).
- [ ] **Step 2: Run** `corepack pnpm --filter @mandalika/backoffice test -- approval inventoryApproval` → FAIL.
- [ ] **Step 3: Implement.** `grep -rn "PinModal\|isValidPin" apps/backoffice/src` must then return nothing. The receive-PIN controls of the Users screen (`unlockPin.ts`, `Users.tsx`) stay, because the tablet Terima Transfer still uses them.
- [ ] **Step 4: Run** the tests → PASS; `corepack pnpm typecheck:ci && corepack pnpm --filter @mandalika/backoffice build` → PASS.
- [ ] **Step 5: Commit** `feat(backoffice): approve stock without a PIN; stock in/out in Persetujuan Stok`.

### Task 13: Go-live opname UI and the go-live runbook

Reviewer: **Opus** (the opening stock flow; the rest is copy).

**Files:**
- Create: `apps/backoffice/src/screens/stockcount/goLive.ts`, `apps/backoffice/src/screens/stockcount/goLive.test.ts`, `docs/runbooks/outlet-go-live.md`
- Modify: `apps/backoffice/src/screens/StockCount.tsx`:
  - The create modal gets a `Jenis opname` select (`Biasa` / `Go-live`), shown only when the chosen location is an outlet.
  - On `Go-live`, it calls `api.getGoLiveCheck` with that outlet as `X-Outlet-Id` (the `countScope.ts` pattern) and shows `goLiveWarning` plus a `<details>` titled `Daftar go-live` listing `GO_LIVE_CHECKLIST`.
  - It sends `type: 'go_live'`.
  - The list and detail show the badge `Opname go-live` when `type === 'go_live'`.
  - A 409 shows the server message.

**Interfaces (Produces):**
```ts
export const GO_LIVE_CHECKLIST: readonly string[] // spec section 7, five steps, one line each
export function goLiveWarning(c: GoLiveCheck): string | null
```
`goLiveWarning`:
- returns null when there are no movements, no undelivered ERP documents and no go-live count id
- otherwise returns these sentences in order, each only when it applies, verbatim:
  1. `Outlet ini sudah punya opname go-live.`
  2. `Outlet ini sudah punya {n} pergerakan stok.` (`{n}` = `1000+` when `movementsCapped`)
  3. `{m} dokumen ERP belum terkirim.`
  4. Always last: `Semua itu akan terkirim ke ERP begitu ERP mengambil alih outlet ini. Cek daftar go-live sebelum lanjut.`

Runbook `docs/runbooks/outlet-go-live.md`:
- spec section 7 verbatim (5 steps) and who does each step
- what the warning means
- how to cancel a planned or in-progress go-live count
- that a completed go-live cannot be repeated
- later plans: backdating (phase 2)

- [ ] **Step 1: Write the failing test** `goLive.test.ts`:
  - zeros → null
  - `{movementCount: 1000, movementsCapped: true, undeliveredErpCount: 3}` → a string containing `1000+ pergerakan stok` and `3 dokumen ERP belum terkirim`
  - with a go-live count id → a string starting with `Outlet ini sudah punya opname go-live.`
  - `GO_LIVE_CHECKLIST.length === 5`
- [ ] **Step 2: Run** `corepack pnpm --filter @mandalika/backoffice test -- goLive` → FAIL.
- [ ] **Step 3: Implement** the helper, the modal changes and the runbook.
- [ ] **Step 4: Run** the test → PASS, then `corepack pnpm quality:ci` → PASS (the full JS/TS gate for slice 2).
- [ ] **Step 5: Commit** `feat(backoffice): go-live opname with the go-live checklist` (the runbook goes in the same commit).

---

## Open questions for the owner (they do not block the build; the plan uses the stated default)

1. **Document number format.** The plan uses `SMK-2026-00001` (the same per-year format as ADJ and PB). The spec example `SMK.BSD.0012` is per outlet; switching later needs a per-outlet doc_sequences kind.
2. **Rejected is final.** A rejected document cannot be edited and resubmitted; staff make a new one. Should there be a "copy to new draft" button?
3. **Who may cancel a draft.** Any `manage_inventory` user of that outlet. Only the submitter may cancel a pending document.
4. **A second go-live while the first is still planned** gets the existing "opname terjadwal" message (the one-planned-count rule fires first), not the go-live message.
5. **Label wording.** `write_off` becomes `Barang Keluar` and `opening` becomes `Stok Awal` in the Kartu Stok and the ERP outbox screen (previously `Penghapusan` and `Saldo awal`).
