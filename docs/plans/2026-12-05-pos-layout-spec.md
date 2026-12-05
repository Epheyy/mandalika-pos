# POS layout setting ("Tata Letak Kasir") - design spec

Status: APPROVED by the owner 2026-12-05 ("Approve the spec"; brainstormed the same day, builder check done, L-9 answered).
Branch: `claude/pos-layout-setting-ef0060` (base `origin/prod-hardening` `34d772a3`).
Migration: 0117 (0116 is taken by the parallel "Tablet app version" session; re-check origin before merge and renumber if needed).

## 1. Intent and why

Today every tablet's cashier screen is set up by hand on the tablet itself, so outlets drift apart
(owner, 2026-12-05: "tablets are set up differently, I want central control"). The owner's wider
goals (2026-11-12) are a Backoffice-configured POS UI and a cashier experience familiar to staff
coming from MOKA. Staff from MOKA "look for the pay button": with an empty cart our screen has no
cart column and no Bayar button at all (the cart column mounts only after the first item).

Success: head office sets the cashier screen once in the Backoffice; every tablet at an outlet looks
the same; cashiers always see where to pay; quick buttons put the outlet's best sellers one tap away.

## 2. Decisions (owner)

| # | Decision |
|---|---|
| L-1 | Central control: the tablet's own display settings move to the Backoffice. |
| L-2 | Named layouts, assigned per outlet. An outlet with no assignment gets the default "Standar". |
| L-3 | A layout holds: display settings (font size, product columns, what tiles show), the order of categories and products (and hidden categories), and up to 24 quick buttons. |
| L-4 | Quick button = one product in one size, on a "Cepat" tab that opens first; one tap adds it to the cart. |
| L-5 | The cashier cannot change any of it on the tablet. |
| L-6 | The cart column and Bayar are always visible on the right, also with an empty cart (grey, disabled "Bayar Rp 0"). |
| L-7 | No separate "MOKA-mirip" preset (dropped: L-6 is the fix, for everyone). |
| L-8 | Build approach 1: copy the receipt-template pattern (see 5). |
| L-9 | Font size: Sedang and Besar only (no Kecil 14 px; keeps the 16 sp minimum). A tablet that used Kecil gets its layout's size after the OTA. |

Owner accepted these proposals (2026-12-05, "proposals are fine"):

- P-1 Always-visible cart/Bayar is fixed behaviour on every tablet, not a layout option; no left/right cart setting.
- P-2 Standar starts as today's defaults (font medium, 4 columns, price + stock shown, variants hidden). Standar can be edited, not deleted. When the OTA reaches a tablet, the tablet's own setup is replaced by its outlet's layout, so head office sets Standar up before the OTA.
- P-3 A layout with no quick buttons shows no "Cepat" tab. A quick button whose product or size is no longer sold disappears. A sold-out product follows the same rules as a normal tile (stock warning, allow-negative-stock setting).
- P-4 A changed layout reaches a tablet at its next sync and takes effect only when the cart is empty. Offline, the last known layout keeps working.
- P-5 Only Backoffice users with `manage_settings` can create, edit, delete and assign layouts.

Standing rules that apply: light theme only, no PINs, no discount gate, "Kertas & Emas" direction
(`docs/plans/2026-10-27-pos-ux-direction.md`: gold only for the next action; text >= 16 sp).

## 3. Goals, non-goals, anti-goals

Goals: one place to set the cashier screen; per-outlet layouts; quick buttons (max 24); Bayar always visible;
offline-safe delivery through the existing sync.

Non-goals (not built now):

- Per-role, per-user or per-tablet layouts (each tablet signs in with one shared outlet account; sales staff have no login).
- Bundles, promos or categories as quick buttons; quick-button colours or images.
- Moving panels other than the ones listed; dark theme; layout scheduling (e.g. by time of day).
- Changing the Favorit chip, the Promo tab, search, the bundle tiles or the blind-count switch: they behave as today, except as in C-5.

Anti-goals (a failure even if it works):

- A layout ever changes a price, promo, stock rule or permission. Layout is presentation only; every sale/stock/promo guard stays exactly as today.
- A tablet loses its layout or the ability to sell when offline or when a pull fails.
- Tiles move under the cashier's finger mid-sale.
- A layout that refers to a deleted product breaks the screen.

## 4. What a layout holds

| Field | Values | Standar default |
|---|---|---|
| Name | 1-60 chars, unique (case-insensitive, trimmed) | "Standar" |
| Font size | Sedang / Besar (today's md 16 px / lg 18 px root size; no Kecil, L-9) | Sedang |
| Product columns | 2 / 3 / 4 / 6 | 4 |
| Tile shows price | on/off | on |
| Tile shows stock | on/off | on |
| Tile shows variants | on/off | off |
| Category order | ordered list of category ids | none (today's order) |
| Hidden categories | set of category ids | none |
| Product order | ordered list of product ids | none (today's order) |
| Quick buttons | ordered list, max 24, each = product + size | none |

Rules:

- Category / product order: listed ids come first in the listed order; anything not listed (new products, new
  categories) follows in today's default order. Ids that no longer exist are ignored by the tablet and dropped by the
  Backoffice editor on the next save.
- Hidden category: hides its chip only. Its products still show under "Semua" and in search (hiding never blocks a sale).
- Quick button: refers to a product and one of its sizes; stored by a stable id that survives a size rename (builder picks
  variant id vs product id + size, but a size rename must not silently break a button). A button whose product is inactive
  or whose size is gone is not shown. Max 24 is enforced on the server and in the editor. The same product+size may not
  appear twice.
- "Cepat" tab: first chip, selected when the cashier screen opens and after each completed sale; shows only the quick
  buttons in their order, in the layout's column count. A tap adds one of that size through the same add path as a tile
  tap (shift/offline gates, stock warning, toast). No "Cepat" chip when the layout has no visible quick buttons.

## 5. How it is built (approach 1: copy the receipt-template pattern)

Approaches considered:

1. **Copy the receipt-template pattern (picked).** New table + `outlets.pos_layout_id`; the pull resolves the
   outlet's layout (assigned, else default, else none = built-in Standar); writes bump only the affected outlets'
   content version; Backoffice "Tata Letak Kasir" page beside Template Struk. Proven offline path, small per-outlet sync.
2. Store layouts in app settings JSON. No migration, but one shared record (every edit re-pulls every outlet), the save
   path that had the stale-tab overwrite bug, and product references buried in one blob. Rejected.
3. Sort order / quick flag on each product. One order for every outlet, no named layouts. Rejected.

### 5.1 Backend

- Migration 0117 (additive): `pos_layouts` (id, name, config jsonb, is_default, version, created_at, updated_at,
  updated_by; unique lower(btrim(name)); at most one is_default) and `outlets.pos_layout_id uuid NULL REFERENCES
  pos_layouts ON DELETE SET NULL`. Mirror `0095_receipt_templates.sql` (lock_timeout, backstop FK).
- Standar stays virtual until saved, exactly like receipt templates: no default row = the tablet uses its built-in
  defaults (section 4).
- Endpoints under `manage_settings` (mirror `/receipt-templates`): list, create, update (optimistic `version`),
  delete (refused while assigned), assign to outlets. Server validates the config (enums, max 24 buttons, no duplicate
  buttons, list sizes bounded, ids are uuids). Saving or assigning bumps the content version of exactly the outlets that
  use the layout (same lock + ordered bump as `runTemplateTx`).
- Sync pull: new optional field (e.g. `posLayout`) with the resolved layout. A database error fails the pull so the
  tablet keeps its last snapshot (same rule as `ReceiptTemplate` / `OutletGiveaway` in `backend/internal/sync/pull.go`);
  a stored config that cannot be read is logged at ERROR and the outlet gets built-in Standar (C-7).
  Older tablets ignore the field.
- OpenAPI + generated types updated (`gen:check`).

### 5.2 Backoffice

- New "Tata Letak Kasir" page next to Template Struk (Pengaturan), same list / edit / assign flow as `settings/struk/`.
- Editor: name; display settings; category order + hide (drag list); product order (drag list with search; only the
  products the owner wants first need placing); quick buttons (pick product, then size; reorder; remove; counter "n/24").
- A preview of the cashier screen (tablet-shaped) is the builder's call; nice-to-have, not required.
- Assign: pick outlets for a layout; an outlet shows which layout it uses (or "Standar").

### 5.3 POS (OTA only, no native change, no APK)

- Read the layout from the synced snapshot; fall back to built-in Standar when absent.
- Apply font size, columns, tile details, category order/hiding, product order, quick buttons.
- Pending layout change while the cart has items: apply when the cart becomes empty (P-4).
- Remove the tablet's own display controls (font size, columns, tile details) and the drag-to-reorder of tiles; in the
  "Pengaturan Tampilan Produk" section those controls are replaced by a read-only "Diatur dari Backoffice: <layout name>";
  the blind-count switch stays editable there (C-8). Old localStorage keys
  (`pos_fontSize`, `pos_gridCols`, `pos_card*`, `pos_productOrder`) are no longer read; leave or clear them (builder).
- Cart column always mounted on sm+ widths: empty state ("Belum ada barang"), customer chip and "Pesanan tersimpan"
  move into it; Bayar shows "Bayar Rp 0" disabled. Narrow (phone-width) behaviour with the products/cart tabs stays.
- No journal / outbox / SyncEngine send-side change is expected. If one turns out to be needed, it needs an Opus review
  and the OTA journal ACK rule.

## 6. Constraints

- Offline-first: layout comes only through the pull snapshot; never fetched at sale time.
- Presentation only: no change to pricing, promos, stock, permissions, receipts or the ERP relay.
- Release order: backend (0117) -> Backoffice -> POS OTA. The OTA replaces tablets' own setups (P-2), so the owner sets
  up Standar and assignments after the Backoffice release and before the OTA.
- `package.json` changes need the lockfile; no new dependency is expected (drag-and-drop already exists in both apps).

## 7. Calls Claude made (owner to check)

- C-1 A hidden category hides its chip only; its products stay under "Semua" and in search.
- C-2 "Cepat" is selected when the cashier screen opens and again after each completed sale.
- C-3 Unlisted products/categories follow the listed ones in today's default order.
- C-4 The same product+size cannot be a quick button twice.
- C-5 While "Cepat" is selected, typing in search (or turning on Favorit) shows matching products from ALL products;
  "Cepat" stays selected and its buttons come back when the box is cleared, so a barcode scan (which types into the box)
  returns to "Cepat" afterwards. Search inside category and Promo tabs stays as today (`ProductGrid.tsx:427-431`).
- C-6 Product columns keep today's width-based behaviour (`components/Skeleton.tsx:11-16`): the setting is the count on
  the widest screens, fewer on narrower ones; "Cepat" uses the same columns.
- C-7 A stored layout whose config cannot be read is logged at ERROR and the outlet is served built-in Standar (same as
  receipt templates, `read/receipt_templates.go:120-123`). Failing the whole pull would stop prices and stock reaching
  the tablet over a display setting. The write path validates every config, so this should never happen.
- C-8 The blind-count switch (`SettingsScreen.tsx:280-285`) stays editable on the tablet; only the font, columns and
  tile-detail controls in that section become read-only.
- C-9 Categories already have a global order (`sort_order`, Produk > Kategori; read in `read/catalog.go:144-145`).
  A layout's category order overrides it for that layout's outlets; unlisted categories follow `sort_order`. The
  Tata Letak editor says so in one line, so there are not two unexplained places to reorder.

## 8. Left to the builder

- Exact JSON shape of `config`, the pull field name, quick-button id scheme (subject to the size-rename rule).
- Backoffice editor layout and whether it has a live preview.
- Whether to clear the old tablet localStorage keys.
- Empty-cart wording and styling inside the Kertas & Emas kit.
- Test plan, following the repo's usual gates (Go tests, Postgres gate for the new table, POS/Backoffice vitest, `browser:ci`).
