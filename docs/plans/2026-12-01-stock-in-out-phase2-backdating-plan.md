# Stock In/Out Phase 2: Backdating Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Stok Masuk/Keluar document gets a **Tanggal transaksi**. It can be up to 7 days in the past, and never on or before the outlet's last stock count. A backdated document always waits for approval. Its ledger movements and its ERP documents carry the past date. The Kartu Stok keeps grouping by the day a row was recorded.

**Scope:** spec section 8 as amended on 2026-12-01 (owner keeps decision H2, see below). Phase 3 (spec section 9) is not part of this plan.

**Owner decision 2026-12-01 (supersedes part of spec 8):** "Keep H2". The Kartu Stok and the movement summaries stay as they are: range by time recorded, order by `seq`, stored `qty_before/qty_after`. Nothing in `read/movements.go` or `read/movements_window.go` changes.
- A backdated row shows on the day it was posted.
- It shows its own `occurred_at`, and the existing "Tercatat terlambat" badge (day(occurred) < day(recorded)) appears by itself.
- Closed periods never move.

**Architecture:**
- **Schema.** Migration 0108 adds `stock_io_documents.transaction_date date NOT NULL` (existing rows are backfilled) and `backdated boolean NOT NULL DEFAULT false`.
- **Date rules.** A new `write/stockio_date.go` holds:
  - the pure date check (future, 7-day window, count floor);
  - the backdated `occurred_at` rule;
  - the outlet-zone lookup;
  - the count-floor query.
- **Where the checks run:**
  - Create and update check the date.
  - Submit checks it again against the day of submission, freezes `backdated`, and forces `pending_approval` for a backdated document.
  - Approve checks the count floor again.
- **Posting.** The post passes a separate `occurredAt` to `ledger.RecordDeltas`. It is the posting time (as today) for a document that is not backdated, and the transaction date at the submit clock time for a backdated one.
- **What doesn't change:** the ERP payload code (it already takes `occurred_at` from the movements), and the stock card reads.
- **API and Backoffice.** OpenAPI first, then codegen. The Backoffice form gets a date field. The detail body, which the approval screen shares, shows the date and a "Tanggal lampau" badge.

**Tech Stack:** Go (chi, pgx, `go run ./cmd/codegen`), PostgreSQL 18, OpenAPI → `openapi-typescript` (`packages/api`), React + Tailwind (Backoffice), Vitest.

**Spec:** `docs/plans/2026-12-01-stock-in-out-spec.md` section 8 (amended in this plan's first commit). Phase 1 plan: `docs/plans/2026-12-01-stock-in-out-plan.md` (names and conventions).

## Global Constraints

- **Dates are outlet-local days** (`YYYY-MM-DD`) in the outlet's zone: `outlets.timezone` through `bizday.Zone` (WIB / WITA / WIT). A missing zone means `Asia/Jakarta`. "Today" is `now` in that zone.
- **Window:** `today-7 <= transaction_date <= today`. today-7 is allowed and today-8 is refused. A future date is refused.
- **Backdated** means `transaction_date < today`, decided at submit and stored in `backdated`. A document dated today is never backdated, even if it is approved later.
- **Count floor** (backdated dates only). The floor is the latest of these two, as days in the outlet zone, over stock counts of THIS outlet (`stock_counts.outlet_id`, regular and go-live; never ingredient counts or warehouse counts):
  - `completed_at` of `status='completed'` counts;
  - `started_at` of `status IN ('in_progress','pending_approval')` counts.

  A backdated `transaction_date` must be strictly after the floor day. No floor means no limit.
- **Approval:** a backdated document always goes to `pending_approval`, whatever its lines and whatever `inventory_approval_required` says. A document that is not backdated follows the phase-1 rule unchanged.
- **occurred_at:**
  - Not backdated: the posting time, exactly as in phase 1. This is the submit time, or the approval time when it waits.
  - Backdated: `transaction_date` at the wall-clock time of `submitted_at`, in the outlet zone, seconds truncated.
  - `recorded_at` is untouched (DB default, the real insert time).
  - Existing movements are never edited (`TestStockMovementsIsAppendOnly`).
- **Where the checks run:**
  - Create and update: window plus floor.
  - Submit: window plus floor again, against the day of submission.
  - Approve (backdated only): floor again.
- **Messages (verbatim; lower-case like the other stock-io messages):**
  - `format tanggal transaksi harus YYYY-MM-DD` (400)
  - `tanggal transaksi tidak boleh di masa depan` (400)
  - `tanggal transaksi paling lama 7 hari yang lalu` (400)
  - `tanggal transaksi harus setelah stok opname terakhir outlet ini (DD/MM/YYYY)`: 400 on create, update and submit; 409 (`apperr.Conflict`) on approve. `DD/MM/YYYY` is the floor day.
- **API:**
  - `StockIoInput.transactionDate` is an optional string with pattern `^\d{4}-\d{2}-\d{2}$`. When it is omitted, the document is dated today in the outlet zone, so old clients keep the phase-1 behaviour.
  - `StockIoDocument` and `StockIoSummary` gain the required fields `transactionDate` (string) and `backdated` (boolean).
  - No `nullable: true`.
- **Backoffice copy:**
  - field label `Tanggal transaksi`;
  - hint under it when the date is before today: `Tanggal lampau: dokumen menunggu persetujuan.`;
  - badge `Tanggal lampau`;
  - list column `Tanggal` shows `transactionDate`.
- **Untouched:**
  - `read/movements.go`, `read/movements_window.go`, the stock card UI, the ERP payload builder;
  - phase-1 reason→kind rules;
  - `receive_approval.go`.
- **Migration 0108:** additive. It starts with `SET LOCAL lock_timeout = '5s';` like 0106/0107.

## Review Focus

1. **An outlet in WITA/WIT near midnight.** At 23:30 WITA a document dated today (WITA) is not backdated, even though UTC or WIB is still yesterday or already tomorrow. Pinned in Task 1 (`TestStockIOToday_UsesOutletZone`) and Task 3 (`backdate_wita_outlet`).
2. **A draft saved inside the window and submitted after it aged past 7 days.** Submit is refused with the window message, and the draft stays an editable draft. Pinned in Task 3 (`backdate_aged_draft_refused`).
3. **A stock count completed between submit and approve.** Approve answers 409 with the floor message, the document stays `pending_approval`, and reject still works. Pinned in Task 3 (`backdate_approve_rechecks_floor`).
4. **An open count (in progress or awaiting approval).** A backdated date on or before its start day is refused, and the day after is allowed. Pinned in Task 2 (`backdate_floor_open_count`).
5. **An old client that sends no `transactionDate`.** The document is dated today, is not backdated, posts at once when its lines allow it, and keeps `occurred_at` = the posting time. Pinned in Task 2 (`backdate_default_today`) and Task 3 (`not_backdated_unchanged`).

---

### Task 0: Record the owner decision in the spec

**Files:**
- Modify: `docs/plans/2026-12-01-stock-in-out-spec.md` section 8.

- [ ] **Step 1:** In section 8, replace the bullet "Kartu Stok and movement summaries sort by `occurred_at, seq` and recompute ..." with a bullet that records the owner decision of 2026-12-01: keep H2. The Kartu Stok and the summaries stay by time recorded and `seq`, with the stored balances. A backdated row shows on its posting day with its own transaction time and the existing "Tercatat terlambat" badge. Closed periods never move.
- [ ] **Step 2:** In the same section, add the rules this plan fixes:
  - the open-count floor;
  - submit re-checks the window and the floor;
  - approve re-checks the floor;
  - the outlet zone, not fixed Asia/Jakarta;
  - a document dated today is never backdated.
- [ ] **Step 3:** Commit: `docs: stock in/out spec 8 keeps H2 (owner 2026-12-01)`.

### Task 1: Migration 0108 and the pure date rules

**Files:**
- Create: `backend/internal/db/migrations/0108_stock_io_transaction_date.sql`
- Create: `backend/internal/write/stockio_date.go`, `backend/internal/write/stockio_date_test.go`
- Modify: `backend/internal/write/stockio_rules.go` (`stockIONeedsApproval`), its existing tests

**Interfaces:**
- Produces:
  - `func stockIOToday(zone *time.Location, now time.Time) string`: `YYYY-MM-DD` of `now` in `zone`.
  - `func checkStockIODate(txDate, today, floor string) error`: `floor == ""` means no floor. The order of checks is format, then future, then window, then floor. The floor check applies only when `txDate < today`. It returns plain errors with the verbatim messages.
  - `func stockIOOccurredAt(txDate string, submittedAt time.Time, zone *time.Location) (time.Time, error)`: `txDate` at the clock time (h:m:s) of `submittedAt` in `zone`.
  - `func stockIONeedsApproval(approvalOn bool, reasonCodes []string, backdated bool) bool`: `backdated` means true; otherwise the phase-1 rule.
  - `const stockIOBackdateDays = 7`.

- [ ] **Step 1: Write the failing unit tests** in `stockio_date_test.go`:
  - `TestCheckStockIODate`, table-driven, with today `2026-12-10` and floor `""` unless stated:
    - `2026-12-10` ok
    - `2026-12-03` ok (today-7)
    - `2026-12-02` → `tanggal transaksi paling lama 7 hari yang lalu`
    - `2026-12-11` → `tanggal transaksi tidak boleh di masa depan`
    - `10-12-2026` → `format tanggal transaksi harus YYYY-MM-DD`
    - `2026-02-30` → the format message
    - `2026-12-05` with floor `2026-12-05` → `tanggal transaksi harus setelah stok opname terakhir outlet ini (05/12/2026)`
    - `2026-12-06` with floor `2026-12-05` ok
    - `2026-12-10` with floor `2026-12-10` ok (today is never floored)
  - `TestStockIOOccurredAt`: `txDate 2026-12-08`, `submittedAt 2026-12-10T06:15:42Z`, zone WITA (+8) → `2026-12-08T14:15:42+08:00`.
  - `TestStockIOToday_UsesOutletZone`: `2026-12-10T15:30:00Z` is `2026-12-10` in WIB (22:30) and `2026-12-10` in WITA (23:30), but `2026-12-11` in WIT (00:30).
  - Extend the existing `stockIONeedsApproval` test: `(false, ["factory_delivery"], true)` → true; `(false, ["factory_delivery"], false)` → false; `(true, ["factory_delivery"], false)` → false; `(true, ["damaged"], false)` → true.
- [ ] **Step 2:** Run `go test ./internal/write/ -run 'StockIODate|StockIOOccurredAt|StockIOToday|NeedsApproval'`. Expected: they fail to compile (the functions don't exist).
- [ ] **Step 3: Implement** the four functions and the constant in `stockio_date.go`, and change `stockIONeedsApproval`'s signature. Update its one caller in `stockio_post.go` to pass `false` for now (Task 3 wires the real value).
  - Parse dates with `time.Parse("2006-01-02", s)` and require the round-trip `t.Format(...) == s`, so `2026-02-30` is refused.
  - Do date arithmetic on civil dates in UTC (`AddDate(0,0,-7)`).
- [ ] **Step 4: Migration 0108.**
  - `SET LOCAL lock_timeout = '5s';`
  - Add `transaction_date date` and `backdated boolean NOT NULL DEFAULT false`.
  - Backfill: `transaction_date = (COALESCE(posted_at, submitted_at, created_at) AT TIME ZONE COALESCE(o.timezone, 'Asia/Jakarta'))::date` from `outlets o` on `o.id = outlet_id`.
  - Then `SET NOT NULL`.
  - Then `SET DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date)`. The new write path always sets the column explicitly. The default exists only so an older backend, after a rollback, can still insert a document.
- [ ] **Step 5:** Run `go test ./internal/write/ ./internal/db/...` and `go vet ./...`. Expected: PASS. In the existing SIO `schema` subtest (`backend/internal/handlers/stock_io_integration_test.go`), add assertions that both columns exist and are NOT NULL. Run `python scripts/ci/postgres_gate.py --go-runner docker --only SIO`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(stockio): transaction date column and backdate rules`.

### Task 2: API shape, reads, and create/update with the date

**Files:**
- Modify: `backend/api/openapi.yaml` (StockIoInput, StockIoDocument, StockIoSummary), then regenerate `backend/internal/api/api.gen.go` and `packages/api/src/schema.d.ts` (`go run ./cmd/codegen`; `corepack pnpm gen:check` must be clean).
- Modify: `backend/internal/write/stockio_rules.go` (`StockIOInput.TransactionDate string json:"transactionDate"`), `backend/internal/write/stockio.go` (create/update, `stockIODoc`, `lockStockIO`), `backend/internal/write/stockio_date.go` (`outletStockIOZone`, `stockIODateFloor`), `backend/internal/read/stock_io.go` (document + summary), `backend/internal/handlers/stock_io.go` (if mapping needs it).
- Test: `backend/internal/handlers/stock_io_integration_test.go` (new subtests inside `TestStockIOPostgres`; no new top-level test).

**Interfaces:**
- Consumes: Task 1 functions.
- Produces:
  - `func outletStockIOZone(ctx context.Context, q pgx.Tx, outletID string) (*time.Location, error)`: `SELECT timezone FROM outlets WHERE id=$1`, through `bizday.Zone`.
  - `func stockIODateFloor(ctx context.Context, q pgx.Tx, outletID string, zone *time.Location) (string, error)`: one query over `stock_counts` of the outlet for `max(completed_at) FILTER (WHERE status='completed')` and `max(started_at) FILTER (WHERE status IN ('in_progress','pending_approval'))`. It returns the later one as a day in `zone`, or `""`.
  - `stockIODoc` gains `TransactionDate string`, `Backdated bool` and `SubmittedAt time.Time` (zero for a draft), all read by `lockStockIO`.
  - `StockIoDocument.transactionDate` / `.backdated`, and the same on `StockIoSummary`.

- [ ] **Step 1: Write the failing PG subtests** in `TestStockIOPostgres`:
  - `backdate_default_today`: create with no `transactionDate`; the read model has `transactionDate == stockIOToday(outlet zone, now)` and `backdated == false`.
  - `backdate_create_window`: create with today-7 → 201 and the date stored; create with today-8 → 400 `tanggal transaksi paling lama 7 hari yang lalu`; create with tomorrow → 400 `tanggal transaksi tidak boleh di masa depan`. Also through the HTTP handler: one 400 case via `http_*` style, as the existing `http_errors_400_404` does.
  - `backdate_floor_completed_count`: complete a regular count at the outlet, then set its `completed_at` to today-3 with a direct UPDATE on `stock_counts` (test setup only). A document dated today-3 → 400 with the floor message and today-3 as `DD/MM/YYYY`. A document dated today-2 → ok.
  - `backdate_floor_open_count`: a count `in_progress` with `started_at` set to today-4. A document dated today-4 → refused; dated today-3 → ok. Repeat with `pending_approval`.
  - `backdate_update_rechecks`: update a draft's date to today-9 → 400 with the window message, and the draft is unchanged.
  - The summary list (`GET /inventory/stock-io`) returns `transactionDate` and `backdated` on each row.
- [ ] **Step 2:** Run `python scripts/ci/postgres_gate.py --go-runner docker --only SIO`. Expected: the new subtests FAIL.
- [ ] **Step 3: OpenAPI first.** Make the schema changes in Global Constraints, then run codegen.
- [ ] **Step 4: Create and update.**
  - In the create/update transaction, after the outlet lock, read the zone and the floor.
  - Use `today := stockIOToday(zone, time.Now())` and `txDate := input or today`.
  - Run `checkStockIODate`, and wrap a refusal as the same 400 error kind the handler already gives `validateStockIOInput` failures.
  - Store `transaction_date`. Update keeps the stored date when the input omits it.
- [ ] **Step 5: Reads.** Add `transaction_date::text` and `backdated` to the document and summary SQL in `read/stock_io.go` and its scans.
- [ ] **Step 6:** Run the SIO gate. Expected: PASS. Run `go test ./...`, `go vet ./...` and `corepack pnpm gen:check`. Expected: clean.
- [ ] **Step 7:** Commit `feat(stockio): transaction date on create, update and reads`.

### Task 3: Submit, approve and post with the backdated rules

**Files:**
- Modify: `backend/internal/write/stockio_post.go` (`SubmitStockIOTx`, `ApproveStockIOTx`, `applyStockIO`, `postStockIO`, `postStockIOKind`)
- Test: `backend/internal/handlers/stock_io_integration_test.go`

**Interfaces:**
- Consumes: Tasks 1 and 2 (`checkStockIODate`, `stockIODateFloor`, `outletStockIOZone`, `stockIOOccurredAt`, `stockIONeedsApproval(..., backdated)`, `stockIODoc.TransactionDate`).
- Produces: `postStockIO(ctx, t, doc, lines, actor string, occurredAt time.Time) error`. Its last parameter is now the ledger `OccurredAt`; `postStockIOKind` passes it through unchanged.

- [ ] **Step 1: Write the failing PG subtests:**
  - `backdate_needs_approval_setting_off`: `inventory_approval_required` = false. A document dated today-2 with only a `factory_delivery` line → submit gives `pending_approval` and `backdated == true`, with no ledger rows and no outbox rows. Approve as a second user → `posted`.
    - Every movement has `occurred_at` = today-2 at the `submitted_at` clock time in the outlet zone (seconds truncated), and `recorded_at` is today.
    - The ERP document built through `erp.LoadBuildInput` + `erp.BuildDocument` (as the existing ERP subtest at ~:1340 does) has `occurred_at` equal to that instant in RFC3339 UTC.
  - `not_backdated_unchanged`: setting off, a document dated today with `factory_delivery` → posts on submit, `backdated == false`, and `occurred_at` within 5 s of `submitted_at`. Setting on, a `damaged` line dated today → pending. Approve, and `occurred_at` is within 5 s of `decided_at` (the phase-1 behaviour).
  - `backdate_aged_draft_refused`: create a draft dated today-5, then set `transaction_date` to today-8 with a direct UPDATE (simulates aging). Submit → 400 `tanggal transaksi paling lama 7 hari yang lalu`, and the status is still `draft`.
  - `backdate_approve_rechecks_floor`: submit a document dated today-3 (pending). Then complete a count at the outlet with `completed_at` set to today-2. Approve → 409 with the floor message and `DD/MM/YYYY` = today-2; status still `pending_approval`; no ledger rows. Reject with a note → `rejected`.
  - `backdate_wita_outlet`: an outlet with `timezone='Asia/Makassar'`, a document dated "today" computed in WITA → not backdated. Compute the expected day with `stockIOToday(bizday.Zone("Asia/Makassar"), time.Now())`. Never hard-code a clock.
  - Keep `chain_same_sku_all_kinds` green.
- [ ] **Step 2:** Run the SIO gate. Expected: the new subtests FAIL.
- [ ] **Step 3: Submit.** Inside `SubmitStockIOTx`:
  - load the zone and the floor;
  - run `checkStockIODate(doc.TransactionDate, today, floor)` (a refusal leaves the draft untouched);
  - set `backdated := doc.TransactionDate < today`;
  - decide `stockIONeedsApproval(on, codes, backdated)`;
  - write `backdated` with `submitted_at`.

  On the immediate-post path, `occurredAt` is `now` when the document is not backdated (a backdated document never posts on submit).
- [ ] **Step 4: Approve.** For a backdated document:
  - load the zone and the floor, and refuse with `apperr.New(apperr.Conflict, <floor message>)` when `doc.TransactionDate <= floor`;
  - otherwise `occurredAt = stockIOOccurredAt(doc.TransactionDate, doc.SubmittedAt, zone)`.

  For a document that isn't backdated, `occurredAt = now` (unchanged). Pass `occurredAt` down to `ledger.RecordDeltas` as `OccurredAt`.
- [ ] **Step 5:** Run the SIO gate, and also the SL, ER and OB gates (`--only SL`, `--only ER`, `--only OB`). Expected: PASS. Run `go test ./...` and `go vet ./...`. Expected: clean (including `TestStockMovementsIsAppendOnly` and the stock guards).
- [ ] **Step 6:** Commit `feat(stockio): backdated documents wait for approval and post with their date`.

### Task 4: Backoffice date field, badge and list date

**Files:**
- Modify: `apps/backoffice/src/screens/stockio/stockIoForm.ts` (+ `stockIoForm.test.ts`), `StockIoEditor.tsx`, `StockIoDetail.tsx` (`StockIoDetailBody`), `StockIoList.tsx`
- Modify, only if no zone-aware day helper exists: `apps/backoffice/src/lib/businessDay.ts`. Reuse or move `dayInZone` from `screens/inventory/stockCardFormat.ts`; don't duplicate it.

**Interfaces:**
- Consumes: Task 2 API fields (`transactionDate`, `backdated`, input `transactionDate`).
- Produces:
  - `toInput(note: string, lines: FormLine[], transactionDate: string): StockIoInput`, which always sends `transactionDate`;
  - `needsApproval(lines, approvalOn: boolean, backdated: boolean)` and `approvalPreview(...)` take the same extra flag;
  - `isBackdated(transactionDate: string, today: string): boolean`.

- [ ] **Step 1: Write the failing Vitest cases** in `stockIoForm.test.ts`:
  - `toInput` includes `transactionDate`;
  - `isBackdated('2026-12-08','2026-12-10') === true` and `isBackdated('2026-12-10','2026-12-10') === false`;
  - `needsApproval([factoryLine], false, true) === true` and `needsApproval([factoryLine], false, false) === false`;
  - `approvalPreview` says the document will wait when backdated, even with only factory lines.
- [ ] **Step 2:** Run `corepack pnpm --filter @mandalika/backoffice test -- stockIoForm`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Editor:**
    - a `<Input type="date" label="Tanggal transaksi">` in the first card;
    - default: today in the outlet's zone (zone from the outlet record, else `Asia/Jakarta`);
    - `min` = today-7 and `max` = today;
    - when the date is before today, the hint `Tanggal lampau: dokumen menunggu persetujuan.`;
    - prefilled from `draft.transactionDate` when editing;
    - the approval preview uses `isBackdated`.
  - **Detail body:** a `Tanggal transaksi` line (formatted with the existing date formatter) and a `Tanggal lampau` badge when `doc.backdated`. Approvers see it through `ApprovalDetail`.
  - **List:** the `Tanggal` column shows `fmtDate(r.transactionDate)`, plus the `Tanggal lampau` badge when `r.backdated`.
  - A server 400 or 409 message shows in the form's existing error alert.
- [ ] **Step 4:** Run `corepack pnpm quality:ci`. Expected: green. Then run `corepack pnpm browser:ci` locally. If a scenario fails because of the new field, update that scenario's expectations; don't weaken any other assertion. Expected: green.
- [ ] **Step 5: Visual check** on the local stack (`.claude/launch.json` `stockio-backend` / `stockio-backoffice`, local test accounts only):
  - create a document dated today-2 → the hint shows and Kirim gives `pending_approval`;
  - approve as the second user → in the Kartu Stok the rows appear today with occurred time today-2 and "Tercatat terlambat";
  - take a screenshot.
- [ ] **Step 6:** Commit `feat(backoffice): Tanggal transaksi on Stok Masuk/Keluar`.

### Task 5: Docs and handover

**Files:**
- Modify: `docs/runbooks/outlet-go-live.md` (one line: backdating to a day on or before the go-live count is refused), `docs/integration/2026-10-21-serah-terima-erp-pos.md` (one line: a stock_io document may carry an `occurred_at` up to 7 days back; nothing else changes for the ERP), `HANDOFF.md` (board entry).

- [ ] **Step 1:** Write the three edits.
- [ ] **Step 2:** Commit with the subject `[CF-Pages-Skip] [skip ci] docs: stock in/out phase 2 backdating`.

## Execution notes

- **Routing:**
  - Tasks 1-3 touch the stock ledger and the approval path: implementer Sonnet 5.5 (medium), and an Opus 5.5 (high) task review after each.
  - Task 4: implementer Sonnet, Opus review (approval twin).
  - Tasks 0 and 5: chore.
  - Then a whole-branch Opus review.
- **Gates:** push the branch head to `gate/stock-io-backdating` and wait for all five. Release is backend first (migration 0108), then the Backoffice publish. That needs the owner's go-ahead.
- **Rollback:** the migration is additive. An older backend ignores both columns and still inserts, thanks to the column default. A pending backdated document approved by an older backend posts with the approval time and is no longer backdated in the ledger. That is acceptable: it is still approved, and the Kartu Stok is unaffected.
