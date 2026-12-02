# Slice 3 plan: digital receipt page designer

Spec: `2026-12-02-receipt-page-designer-spec.md` (owner approved 2026-12-02: "Yes, plan and build").
Mock: `2026-12-02-digital-receipt-page/slice3-mock.html`. Three tasks, in order (each: Sonnet
implementer, then Opus review); a whole-slice Opus security review before the gates.

Migration number: **0112** (renumbered: 0110 inventory-track, 0111 reports/login-history, both unpushed) (origin is at 0109; the inventory-track worktree holds an unpushed
0110). Recheck origin right before merge and renumber if taken. The runner sorts by file name and
records applied names (`db.go:95-130`: any unrecorded name is applied, in name order), so a gap,
or 0110 arriving after 0111, is harmless.

## T1 backend: page texts drive the public page (no storage yet)

`backend/internal/receiptlink`:
- `PageText` (all strings and switches of the spec table + `TagLabels map[code]label` for the nine
  codes) and `DefaultPageText()` with today's exact copy. Defaults must render the page
  byte-for-byte as today: compare against the committed baselines
  `backend/internal/receiptlink/testdata/baseline-*.html` (captured from `TestWriteSamplePages` at
  `01309ef0`, before any change; NEVER regenerate them). "Judul struk" is also the `<title>`
  ("{Judul struk} {Brand}"; default unchanged).
- `StoredPageText` = the JSON shape kept in the database: every field optional (`*string`,
  `*bool`, `map`); `Resolve(stored) PageText` fills missing keys from the defaults; unknown JSON keys
  and unknown tag codes are ignored.
- `ValidatePageText(PageText) (field string, msg string)`: per field rune limit (spec table), one
  line (no `\n`, `\r`, control characters, U+2028/2029 - the caller cleans first, see below),
  non-empty unless that field's switch is off, placeholders: `Greeting` may hold `{pelanggan}`,
  `PromptSales` may hold `{sales}`, nothing else may hold `{...}` (message
  "Placeholder {x} tidak dikenal", as the WhatsApp template). Tag labels 1-30 runes. `CleanText`
  trims and strips control characters (reuse the rules of `cleanRatingComment` minus newlines).
- Rendering: `PageData` carries a `Text PageText`; `page.html` reads every text from it. The
  optional hint is appended (" " + hint) to both tag headings and the comment label only when
  `ShowOptionalHint`; greeting shown only when the customer has a first name AND `ShowGreeting`
  (`{pelanggan}` -> first name); Sales row needs `ShowSalesRow`; payment needs `ShowPayment`; tag
  groups need `ShowTags`; comment field needs `ShowComment`; footer needs `ShowFooter`.
  `PromptTitle(salesman, text)` replaces `{sales}` with the name (plain string replace; the result
  is escaped by html/template like any text). Never `template.HTML`, never a text inside CSS or an
  attribute other than plain escaped text.
- `handlers/receipt_page.go`: chip labels in the thank-you state from `Text.TagLabels`. When
  tags/comment are hidden, the POST still accepts what it receives (no behaviour change).
- CSP unchanged (existing test).

Tests: defaults golden (unchanged page), Resolve (missing keys, unknown keys), Validate table
(limits, placeholders, empty with switch off/on, newline), rendering with edited texts and every
switch off, escaping (`<b>`, `"`, `{sales}` = `<script>` name), CSP test still green.

## T2 backend: storage, API, preview, report labels

- Migration 0112: `app_settings.receipt_page jsonb NULL` (NULL = defaults; CHECK
  `jsonb_typeof = 'object'`), `receipt_page_version int NOT NULL DEFAULT 0`. Lock timeout as usual.
- Read: the public page query (`read/receipt_links.go` ReceiptPage, already joins `app_settings`)
  also selects `a.receipt_page`; a bad stored value falls back to defaults (logged once), never a
  500. `ReceiptPageSettings(ctx)` returns stored + version for the API.
- Write: `UpdateReceiptPageSettings(ctx, stored, expectVersion)` = single UPDATE ...
  `WHERE id=1 AND receipt_page_version = $expect` -> version+1; 0 rows = stale. Saving the exact
  defaults stores NULL.
- API (OpenAPI first, regenerate with the repo's codegen; `gen:check` must pass), all behind
  `manage_settings`:
  - `GET /api/v1/settings/receipt-page` -> `{ text: ReceiptPageText (resolved), defaults:
    ReceiptPageText, version, isDefault, placeholders }`.
  - `PUT /api/v1/settings/receipt-page` body `{ text, version }` -> clean, validate (400 with
    the message naming the field, e.g. "Judul struk maksimal 40 karakter"; `httpx.Err` carries only a
    message, do not change the error envelope), 409 "Pengaturan diubah orang lain.
    Muat ulang." on stale; returns the GET shape.
  - `POST /api/v1/settings/receipt-page/preview` body `{ text, rated: bool }` -> clean + validate
    (400 as PUT), render the real template with fixed sample data (spec: Rina, Anggun, two items,
    the brand logo via the logo cache) -> `{ html }`. Own rate-limit bucket (e.g. 60/min per user),
    body limit 16 KiB. Response `Cache-Control: no-store`.
  - `GET /reports/sales-ratings` adds `tagLabels: {code: label}` (current setting, all nine codes).
- If a new top-level test lands in `internal/api` or `internal/codegen`, add it to
  `scripts/ci/codegen_gate.py`.
- Tests: handler unit tests (auth/permission 403, validation 400 with field, stale 409, defaults
  round trip, preview escapes and contains no `<script`), PostgreSQL: extend the CR gate
  (`TestCustomerRatingPostgres`) with save -> public page shows the edited text and hides a switched-off
  section; stale version 409; NULL after saving defaults; tagLabels in sales-ratings.

## T3 Backoffice

- `packages/api` client methods for the three routes (generated types).
- `apps/backoffice/src/screens/settings/receiptPage/`: pure helpers (draft vs saved diff, counters,
  field errors from a 400), `ReceiptPageCard` (container: load, save with version, stale notice +
  Muat ulang, Kembalikan default fills defaults, `useUnsavedChanges`), view per the mock: groups
  Struk / Penilaian / Label tag / Kaki, `Input` + `Switch` from `src/ui`, counters, placeholder chips,
  the "Mati: ..." note under Petunjuk opsional, the tag-label note, link to Dokumen. Rendered in
  `SettingsScreen.tsx` after `<WaTemplateCard />` in the `struk` section.
- Preview: debounce 500 ms after the last change, `POST .../preview` (cancel stale requests; show
  the last good preview with a small "Memperbarui..." and the 400 message when the draft is
  invalid), `<iframe sandbox="" srcdoc={html} title="Pratinjau halaman struk digital">` in a 360 px
  phone frame; "Sudah dinilai" switch sends `rated: true`. Never `dangerouslySetInnerHTML`.
- Performa Sales chips use `tagLabels` from the response when present (fallback: the existing map).
- Tests: helpers, view static markup (groups, switches, counters, iframe has `sandbox=""` and no
  `allow-` tokens), Performa Sales label source. Chromium gate: add a short scenario only if the
  existing settings scenarios make it cheap.

## Checks and release

- Local stack (localhost, test data): edit texts, switch the hint off, save, open a real
  `/r/{token}` page and compare with the preview and the mock (screenshots to
  `docs/plans/2026-12-02-digital-receipt-page/slice3-*.png`).
- Whole-slice Opus security review (public page, admin text, preview endpoint, iframe).
- Before the gate push: rebase onto the latest `origin/prod-hardening`, rerun codegen + `gen:check`
  (openapi.yaml and generated files are shared with other sessions), gate the rebased commit.
- Local walk: `.claude/launch.json` `roletest-*` entries point at another worktree; add entries for
  this worktree first.
- Five gates green on `gate/receipt-page-designer`; recheck the migration number; release backend
  first (migration), then Backoffice; no POS/OTA.
