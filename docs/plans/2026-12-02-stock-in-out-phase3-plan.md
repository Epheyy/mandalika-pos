# Stock In/Out phase 3 (entry helpers and "Terakhir dihitung") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Faster, safer data entry on the outlet Stok Masuk/Keluar document: Excel/CSV line import, barcode scan, printable sheets, and a "Terakhir dihitung" view per outlet and product.

**Architecture:** Mostly Backoffice. Import and scan resolve codes in the browser against the product list the
editor already loads, and only fill the unsaved draft; saving the draft stays the single validated write. Print
is a print-only portal plus `window.print()`, with no new route. "Terakhir dihitung" is one new read endpoint,
`GET /api/v1/inventory/last-counted`. No migration, no POS change, no OTA.

**Tech Stack:** Go (chi, pgx), OpenAPI-first codegen; React + Vite Backoffice, vitest; sheetjs 0.20.3 (vendored).

**Spec:** `docs/plans/2026-12-01-stock-in-out-spec.md` §9 (approved 2026-12-01). Phases 1–2 are live (PRs #185–#187).

## Global Constraints

- Spec §9 verbatim:
  - "Excel/CSV line import into a draft (columns: SKU or barcode, arah, qty, alasan, catatan), with a review step before saving, reusing the Stok Opname CSV pattern."
  - "Barcode scan: the product search accepts a scanner's keyboard input (scan + Enter adds or increments the line)."
  - "Printable sheet: a print view of a draft or of the outlet's stock list (product, size, stock kini, empty "fisik" column) for counting and adjusting by hand."
  - "Terakhir dihitung: per outlet and product, the date of the last completed count and days since."
- Outlets only (spec §3); warehouse screens unchanged. No cost/HPP fields. No PIN anywhere.
- No change to any write path, the stock ledger, the ERP outbox or approval rules. Import and scan never save.
- Server limits stay the source of truth: max 500 lines per document, qty 1..1,000,000 (`write.MaxReceiptQty`),
  note ≤ 500 characters, one line per (product, size, arah, alasan) (`validateStockIOInput`).
- Reason table and labels: `REASONS_BY_DIRECTION` (`screens/stockio/stockIoForm.ts`) and `STOCK_IO_REASON`
  (`lib/labels/stockIo.ts`). Reuse them; never copy the lists.
- Copy is Indonesian, short. New user-facing strings are fixed in the tasks below.
- Light "Kertas & Emas" theme, no dark theme. Use the existing `ui/` components (Button, Modal).
- OpenAPI first: edit `backend/api/openapi.yaml`, then `go run ./cmd/codegen` and `corepack pnpm gen:check`.
  `lastCountedAt` is a plain optional string (date-time), never `nullable` (codegen drops it on `$ref`).
- New Go Postgres checks are subtests of `TestStockIOPostgres` (gate SIO, port 26490); add no new gate. A new
  top-level Go test in `internal/api` or `internal/codegen` must also be listed in `scripts/ci/codegen_gate.py`.
- Run `corepack pnpm browser:ci` locally before pushing: BO-STOCK-CARD walks `LocationStockView`.

## Review Focus

1. **A scan lands in the qty field.** If focus moves to a new line's qty input, the next scan types into it.
   Expected: focus stays in the search box after every scan (Task 4 test).
2. **Excel number cells.** A barcode stored as a number must come back as the exact digits, not `8.99E+12`.
   Leading zeros lost by Excel cannot be recovered: that row must be an error, never a wrong match (Task 5 test).
3. **Semicolon CSV with a UTF-8 BOM** (the Indonesian Excel default) parses like a comma CSV (Task 5 test).
4. **Never-counted items.** An item on a completed count with `actual_qty` NULL, or on a cancelled or open count,
   does not set "Terakhir dihitung" (Task 1 test).
5. **Outlet scope.** A manager restricted to outlet A who asks for outlet B's last-counted data gets 403 from the
   middleware; no outlet at all gets 400 (Task 1 test).

## Rulings (Claude, 2026-12-02; owner can overrule)

| # | Ruling | Cost if wrong |
|---|---|---|
| R1 | Import parses and resolves in the browser and only fills the unsaved draft. "Reusing the Stok Opname CSV pattern" is read as its UX (template, upload, review, apply) and its resolution rules, not its server import-run machinery. | A server preview endpoint later. |
| R2 | Any row error blocks the whole file (as the count import does). | Users fix the file and upload again. |
| R3 | Rows (and existing draft lines) with the same product, size, arah and alasan are summed into one line; notes are kept from the first non-empty one, with a warning when a different note was dropped. | A note to re-type. |
| R4 | A blank `alasan` is allowed: the line comes in with no reason and the editor's own validation asks for one before saving. | One more column to fill. |
| R5 | Scan direction is a two-way toggle next to the search box, "Scan: Masuk / Keluar", default Masuk. A scan adds +1 to the last line in the list with the same product, size and that direction, else adds a new line (qty 1, no reason). | Extra taps for the other direction. |
| R6 | A SKU that several variants share is never guessed (import error, scan message "SKU dipakai beberapa varian. Scan barcode-nya."). | — |
| R7 | The stock sheet prints exactly the rows the outlet stock view shows after its search filter. | A filter to clear before printing. |
| R8 | "Terakhir dihitung" shows in the outlet stock view and on the printed stock sheet only, not in the editor. | A later column in the editor. |
| R9 | No index for the last-counted query: `stock_count_items_line_uq (stock_count_id, product_id, variant_size)` serves the join and counts per outlet are few. | An index migration if it gets slow. |

---

### Task 1: `GET /api/v1/inventory/last-counted` (backend)

**Files:**
- Modify: `backend/api/openapi.yaml` (path next to `/api/v1/inventory/stock-io`; schemas `LastCountedRow`, `LastCountedResponse`)
- Regenerate: `backend/internal/api/api.gen.go`, the generated TS types in `packages/api` (`corepack pnpm gen:check` must pass)
- Create: `backend/internal/read/last_counted.go`
- Create: `backend/internal/handlers/last_counted.go`
- Modify: `backend/internal/server/server.go` (route beside the stock-io routes, same group)
- Modify: `packages/api/src/client.ts` (method `getLastCounted`)
- Test: `backend/internal/handlers/stock_io_integration_test.go` (subtests of `TestStockIOPostgres`)

**Interfaces:**
- Produces (HTTP): `GET /api/v1/inventory/last-counted`, operationId `getLastCounted`, outlet from `X-Outlet-Id`
  → 200 `{ "data": LastCountedRow[] }`; `LastCountedRow` = `{ productId: uuid, variantSize: string, lastCountedAt: date-time }`
  (all required: a variant never counted is simply absent).
- Produces (Go): `func (r *Repo) LastCounted(ctx context.Context, outletID string) ([]api.LastCountedRow, error)`;
  handler `func (h *Handlers) GetLastCounted(w http.ResponseWriter, r *http.Request)`.
- Produces (TS): `getLastCounted: (opts?: RequestOptions) => Promise<LastCountedRow[]>`; callers pass
  `outletOpts(outletId)` (`screens/stockio/outletOpts.ts`).

- [ ] **Step 1: Write the failing subtests** in `TestStockIOPostgres`:
  - `last_counted_latest_completed`: two completed counts at the outlet for variant V (completed T1 < T2) → V's `lastCountedAt` = T2.
  - `last_counted_skips_uncounted_and_open`: on a completed count, item W has `actual_qty` NULL; an in-progress count and a cancelled count both have X counted → W and X absent.
  - `last_counted_go_live_counts`: a completed `go_live` count sets `lastCountedAt`.
  - `last_counted_other_outlet_ignored`: a count at outlet B does not appear for outlet A.
  - `last_counted_scope`: restricted manager (covers A) with `X-Outlet-Id: B` → 403; no outlet header for an all-outlets admin → 400 with `msgStockIONoOutlet`; unauthenticated → 401.
- [ ] **Step 2: Run, expect FAIL** (route 404 / method missing):
  `python scripts/ci/postgres_gate.py --go-runner docker --only SIO --output artifacts/postgres/sio.json`
- [ ] **Step 3: OpenAPI + codegen**, then implement `LastCounted` with one query:
  `max(c.completed_at)` grouped by `(i.product_id, i.variant_size)` over `stock_count_items i JOIN stock_counts c ON c.id = i.stock_count_id`
  where `c.outlet_id = $1 AND c.status = 'completed' AND i.actual_qty IS NOT NULL`, ordered by product id, size.
  Handler: `outlet, ok := stockIOWriteOutlet(w, r)` (answers 400 itself), then `writeJSON(w, 200, api.LastCountedResponse{Data: rows})`.
- [ ] **Step 4: Run, expect PASS**, plus `go vet ./...`, `go run ./cmd/codegen -check`, `corepack pnpm gen:check`.
- [ ] **Step 5: Commit** `feat(stockio): last-counted read per outlet and variant`.

### Task 2: "Terakhir dihitung" column in the outlet stock view (Backoffice)

**Files:**
- Create: `apps/backoffice/src/screens/inventory/lastCounted.ts` + `lastCounted.test.ts`
- Modify: `apps/backoffice/src/screens/inventory/LocationStockView.tsx` (outlet only)

**Interfaces:**
- Consumes: `api.getLastCounted` (Task 1); `dayInZone`, `shiftDay`, `DEFAULT_TIMEZONE` (`lib/businessDay.ts`); `resolveOutletZone` (`screens/stockio/stockIoForm.ts`).
- Produces:
  - `lastCountedIndex(rows: readonly LastCountedRow[]): Map<string, string>` keyed by `encodeSku({productId, variantSize})` (`screens/inventory/kartuStokUrl.ts`, the helper the editor uses).
  - `daysSince(iso: string, zone: string, nowIso: string): number` — whole days between the two dates in `zone`.
  - `lastCountedLabel(iso: string | undefined, zone: string, nowIso: string): string` — `'Belum pernah'`, `'Hari ini'`, or `'DD/MM/YYYY · N hari'`.

- [ ] **Step 1: Failing tests** (`lastCounted.test.ts`):
  - `daysSince('2026-11-30T17:30:00Z', 'Asia/Jakarta', '2026-12-02T01:00:00Z') === 1` (1 Dec 00:30 WIB → 2 Dec 08:00 WIB);
    `daysSince('2026-11-30T16:30:00Z', 'Asia/Jakarta', '2026-12-02T01:00:00Z') === 2` (30 Nov 23:30 WIB);
  - `daysSince('2026-11-30T16:30:00Z', 'Asia/Jayapura', '2026-12-02T01:00:00Z') === 1` (1 Dec 01:30 WIT); `daysSince('2026-12-01T18:00:00Z', 'Asia/Jakarta', '2026-12-02T01:00:00Z') === 0`.
  - `lastCountedLabel(undefined, …) === 'Belum pernah'`; same day → `'Hari ini'`; `lastCountedLabel('2026-11-12T03:00:00Z', 'Asia/Jakarta', '2026-12-02T03:00:00Z') === '12/11/2026 · 20 hari'`.
  - `lastCountedIndex` keys match `encodeSku`.
- [ ] **Step 2: Run** `corepack pnpm --filter @mandalika/backoffice test -- lastCounted` → FAIL.
- [ ] **Step 3: Implement**; in `LocationStockView`, for an outlet only: fetch `getLastCounted` with the outlet's
  scope, fetch `listOutlets` for the zone (as `StockIoEditor` does), and add a column header `Terakhir dihitung`
  after Stok showing `lastCountedLabel(...)`. A failed last-counted load shows `—` in the column, not an error page.
  Warehouses: no column, no request.
- [ ] **Step 4: Run** the backoffice tests and `corepack pnpm browser:ci` (BO-STOCK-CARD must stay green) → PASS.
- [ ] **Step 5: Commit** `feat(backoffice): Terakhir dihitung on the outlet stock list`.

### Task 3: Printable sheets (Backoffice)

**Files:**
- Create: `apps/backoffice/src/ui/PrintSheet.tsx` (print-only portal) + `apps/backoffice/src/ui/printSheet.test.tsx`
- Modify: `apps/backoffice/src/index.css` (print rules)
- Create: `apps/backoffice/src/screens/stockio/stockSheets.ts` + `stockSheets.test.ts` (row builders, pure)
- Modify: `apps/backoffice/src/screens/inventory/LocationStockView.tsx` (button `Cetak lembar hitung`, outlet only)
- Modify: `apps/backoffice/src/screens/stockio/StockIoDetail.tsx` (button `Cetak`, every status)

**Interfaces:**
- Produces: `<PrintSheet open title subtitle onDone>{children}</PrintSheet>` — while `open`, portals `children` into a
  `div.print-root` on `document.body`, calls `window.print()` once after mount, and calls `onDone` on the
  `afterprint` event (and on unmount).
- Produces: `stockSheetRows(rows: readonly WarehouseStockRow[], lastCounted: Map<string,string>, zone: string, nowIso: string): StockSheetRow[]`
  with `StockSheetRow = { product: string; size: string; sku: string; stock: number; lastCounted: string }`;
  `documentSheetRows(doc: StockIoDocument): DocumentSheetRow[]` with
  `{ product, size, sku, direction: 'Masuk'|'Keluar', reason: string /* STOCK_IO_REASON label, '—' if none */, qty: number, note: string }`.
- CSS (exact): screen `.print-root { display: none }`; `@media print { body > *:not(.print-root) { display: none !important } .print-root { display: block } }`.

- [ ] **Step 1: Failing tests**: row builders map labels and order (stock sheet keeps the view's order; document
  sheet keeps line order); `PrintSheet` renders into `body > .print-root`, calls a stubbed `window.print` exactly
  once, and removes the node after `afterprint`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
  - Stock sheet (R7): header `Lembar Hitung Stok`, outlet name, `Dicetak <DD/MM/YYYY HH:mm> <zone abbreviation>`; columns
    `Produk | Ukuran | SKU | Stok kini | Terakhir dihitung | Fisik | Catatan` (Fisik and Catatan empty, wide); footer
    `Dihitung oleh: ________  Diperiksa oleh: ________`.
  - Document sheet: header `Stok Masuk/Keluar <number>`, outlet, Tanggal transaksi, status label, note; columns
    `Produk | Ukuran | SKU | Arah | Alasan | Qty | Catatan | Cek`; same footer.
  - Plain black-on-white table, 10–11pt, repeated header row (`thead { display: table-header-group }`).
- [ ] **Step 4: Run** tests + `browser:ci` → PASS. Manual check in the local stack: Ctrl+P preview shows only the sheet.
- [ ] **Step 5: Commit** `feat(backoffice): printable stock and document sheets`.

### Task 4: Barcode scan in the Stok Masuk/Keluar editor (Backoffice)

**Files:**
- Create: `apps/backoffice/src/screens/stockio/stockIoScan.ts` + `stockIoScan.test.ts`
- Modify: `apps/backoffice/src/screens/stockio/StockIoEditor.tsx`

**Interfaces:**
- Produces:
  - `type ScanCatalog = { byBarcode: Map<string, ScanVariant>; bySku: Map<string, ScanVariant[]> }` with
    `ScanVariant = { productId: string; variantSize: string; productName: string }`; built by
    `buildScanCatalog(products: readonly Product[]): ScanCatalog` from active products only (barcode exact; SKU key upper-cased and trimmed).
  - `resolveCode(cat: ScanCatalog, code: string): { kind: 'ok'; v: ScanVariant } | { kind: 'unknown' } | { kind: 'ambiguous' }`
    — barcode first, then a unique SKU (case-insensitive).
  - `type LineFactory = (v: ScanVariant, direction: StockIoDirection) => FormLine` — a fresh line (new key, `stockNow`
    from the outlet stock, qty `'1'`, `reasonCode: ''`, `note: ''`); the editor builds it from its `newKey` and `stockBySku`.
  - `applyScan(lines: readonly FormLine[], v: ScanVariant, direction: StockIoDirection, newLine: LineFactory): { lines: FormLine[]; result: 'added' | 'incremented' | 'limit' }`
    — R5; `'limit'` when adding would pass 500 lines; returns new arrays, never mutates.
- Copy (exact): toggle label `Scan:` with options `Masuk` / `Keluar`; messages `Ditambahkan: <produk · ukuran>`,
  `+1: <produk · ukuran> (<qty>)`, `Kode tidak dikenal: <kode>`, `SKU dipakai beberapa varian. Scan barcode-nya.`,
  `Maksimal 500 baris per dokumen.`

- [ ] **Step 1: Failing tests**: barcode beats SKU; SKU match is case-insensitive; shared SKU → `ambiguous`;
  inactive product → `unknown`; second scan of the same code in the same direction increments the last matching
  line (`'2'`), a scan in the other direction adds a new line; a line with a non-numeric qty becomes `'1'`; the 501st
  new line → `'limit'` and lines unchanged; input array is not mutated.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**, then wire the editor: `onKeyDown` Enter in the search input → resolve the trimmed
  text; on a match apply, clear the box, keep focus in it (Review Focus 1) and show the message for 3 s in an
  `aria-live="polite"` line; on no match keep the text and show the message. Typing without Enter keeps today's
  filtering. A `useMemo` catalog from `pq.data`.
- [ ] **Step 4: Run** tests (add one rendering test: after a simulated scan, `document.activeElement` is the search
  input) + `browser:ci` → PASS.
- [ ] **Step 5: Commit** `feat(backoffice): barcode scan adds or increments Stok Masuk/Keluar lines`.

### Task 5: Excel/CSV line import into the draft (Backoffice)

**Files:**
- Create: `apps/backoffice/src/screens/stockio/stockIoImport.ts` + `stockIoImport.test.ts` (parse + plan, pure)
- Create: `apps/backoffice/src/screens/stockio/StockIoImportPanel.tsx`
- Modify: `apps/backoffice/src/screens/stockio/StockIoEditor.tsx` (button `Impor baris` opens the panel)

**Interfaces:**
- Consumes: `buildScanCatalog`, `resolveCode`, `LineFactory` (Task 4); `REASONS_BY_DIRECTION`, `MAX_NOTE_LEN`, `FormLine`; `STOCK_IO_REASON`, `STOCK_IO_DIRECTION`.
- Produces:
  - `readSheetFile(file: File): Promise<string[][]>` — dynamic `import('xlsx')`; `.csv` read as text with the
    delimiter detected from the header line (most of `,` `;` `\t`), UTF-8 BOM stripped, all cells raw strings;
    `.xlsx`/`.xls` first sheet, numeric cells as `String(value)` for integers (no exponent), other cells as text.
    Files over 5 MiB are refused before reading: `File terlalu besar (maksimum 5 MB).`
  - `planImport(table: string[][], cat: ScanCatalog, existing: readonly FormLine[], newLine: LineFactory): ImportPlan`
    (new lines start from `newLine(v, arah)`, then take the row's qty, alasan and catatan)
    with `ImportPlan = { lines: FormLine[]; issues: ImportIssue[]; summary: { rows: number; added: number; merged: number; errors: number; warnings: number } }`,
    `ImportIssue = { row: number /* 1-based data row, 0 = file */; level: 'error' | 'warning'; message: string }`.
- Columns (header row, case-insensitive, trimmed): `barcode`, `sku`, `arah`, `qty` (aliases `jumlah`), `alasan`,
  `catatan`. At least one of barcode/sku per row. Unknown columns → one warning. Missing `arah` or `qty` column → file error.
- Values: `arah` = `masuk|in` / `keluar|out`; `alasan` = code or `STOCK_IO_REASON` label (case-insensitive) valid for the
  direction, or blank (R4); `qty` whole number 1..1,000,000; `catatan` ≤ 500 characters; `Lainnya` needs `catatan`.
- Error messages (exact, prefixed `Baris N: ` in the review table): `kode tidak dikenal`, `SKU dipakai beberapa varian, isi barcode`,
  `arah harus Masuk atau Keluar`, `jumlah harus bilangan bulat 1–1.000.000`, `alasan tidak sesuai dengan arah`,
  `alasan Lainnya wajib diisi catatan`, `catatan terlalu panjang`, `barcode atau SKU wajib diisi`; file level:
  `Kolom arah dan qty wajib ada.`, `Maksimal 500 baris per dokumen.` (after merging with the draft), `File kosong.`
  Warning: `catatan berbeda dari baris lain yang digabung; catatan pertama dipakai`.
- Template (`Unduh template`, CSV, file name `template-stok-masuk-keluar.csv`): header
  `barcode,sku,arah,qty,alasan,catatan` and no data rows.

- [ ] **Step 1: Failing tests**:
  - comma CSV and semicolon CSV with BOM give the same table (Review Focus 3);
  - xlsx built in-test with `XLSX.utils.aoa_to_sheet` whose barcode cell is the number `8991234567890` → `'8991234567890'`; a barcode `0899…` stored as a number resolves `unknown` → error (Review Focus 2);
  - two rows same variant/arah/alasan → one line qty summed, `merged: 1`; a row matching an existing draft line adds to it;
  - label `Rusak` and code `damaged` both accepted for Keluar; `Rusak` with Masuk → error;
  - any error → `planImport` still returns issues, and the panel's `Tambahkan ke dokumen` is disabled (R2);
  - draft with 499 lines + 2 new → file error, lines unchanged.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the pure functions, then `StockIoImportPanel` modelled on
  `screens/stockcount/CountCsvPanel.tsx`: `Unduh template`, file picker (`.csv,.xlsx,.xls`), review table (first 200
  rows, then `…dan N baris lagi`), summary chips (`N baris`, `N baru`, `N digabung`, `N galat`, `N peringatan`),
  `Tambahkan ke dokumen` (only with 0 errors) which replaces the editor's lines with `plan.lines` (nothing is saved;
  the user still presses `Simpan draf`). Closing the panel discards the plan.
- [ ] **Step 4: Run** tests + `corepack pnpm quality:ci` + `browser:ci` → PASS. Manual: import a 3-row xlsx in the local stack, save the draft, reload, lines are there.
- [ ] **Step 5: Commit** `feat(backoffice): Excel/CSV line import for Stok Masuk/Keluar`.

### Task 6: Docs and gates

**Files:** `docs/runbooks/outlet-go-live.md` (short "Alat bantu" section: import template, scan toggle, print sheets,
Terakhir dihitung), `HANDOFF.md` (progress board entry), spec §9 marked built.

- [ ] Write the runbook section (≤15 lines) and the HANDOFF entry (built, not released; release = backend first
  for the new endpoint, then Backoffice; no migration, no OTA).
- [ ] Commit with `[CF-Pages-Skip] [skip ci]`, push the branch, push it to `gate/stock-io-phase3`, wait for the five gates, open the PR into `prod-hardening`.

## Review routing

- Task 1: Opus review (generated types, outlet scope). Tasks 2–5: Opus review per task (they touch the stock
  document editor's data entry). Final whole-branch Opus review, one fix wave.
- Implementer: Sonnet 5.5, medium.
