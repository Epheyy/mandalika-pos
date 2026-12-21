# Digital receipt page: low-star tags, Riwayat number default, page designer (spec)
> **Status (2026-12-21):** LIVE — receipt page designer and rating/Riwayat slices live per HANDOFF commit a0c94380 (2026-12-03).

Date: 2026-12-02. Status: slice 1 waiting for the owner's approval; slices 2 and 3 are outlines.
Owner feedback 2026-12-02: (1) the rating page feels "too positive" because the same four praise
tags show even at 1-2 stars; (2) the Riwayat WhatsApp sheet opens with an empty number field, so
cashiers think they must retype it; (3) admins want to edit the page's content (for example remove
"boleh dikosongkan"). Out of scope: auto-send through the WhatsApp Business Cloud API.

Three slices, released one at a time, each with its own owner approval.

## What the code does today (checked 2026-12-02 on `prod-hardening` `f67abf17`)

- Page: `GET/POST /r/{token}`, Go `html/template` (`backend/internal/receiptlink/page.html`,
  `style.html`). Headers: `default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:;
  form-action 'self'; ...` - **no script may run**. The form is a plain HTML POST; the stars are
  radio inputs, the tags checkboxes, both styled with CSS only.
- Tags: `receiptlink.Tags` (ramah, membantu, paham_produk, cepat). The POST keeps only known codes
  (`cleanRatingTags`). The database refuses anything else:
  `order_ratings.tags CHECK (tags <@ ARRAY['ramah','membantu','paham_produk','cepat'])` (mig 0103).
- Readers of the tags: the thank-you state of the page (labels via `TagLabel`); Backoffice Performa
  Sales rating drill-down (chips via `RATING_TAG_LABELS` in `screens/reports/salesPerformance.ts`,
  unknown codes shown raw). No report counts tags; OpenAPI types tags as plain strings (no enum, no
  codegen change).
- Riwayat: `OrderHistoryPanel.tsx:504` passes `initialPhone=""` because the tablet's order has no
  phone at all (only `customerId`, `customerName`). An empty number makes `POST /receipt-links` use
  the stored customer number, but only for a sale of the last 7 business days at the active outlet
  (`handlers/receipt_links.go:27-48`); otherwise it answers "Ketik nomor WhatsApp pelanggan.".
- WhatsApp template: `app_settings.wa_receipt_template` (null = default), `GET/PUT
  /settings/wa-receipt-template` behind `manage_settings`, last write wins, reset = save the default.
- Logo and brand on the page come from Settings > Dokumen (`documents_logo_url`,
  `documents_brand_name`, else the outlet name).

## Slice 1: problem tags for low stars (backend + one migration + Backoffice labels)

**Behaviour**

| Stars picked | Tag heading | Tags shown |
|---|---|---|
| none yet | - | no tags (recommended); alternative: praise set as today |
| 4-5 | Apa yang berkesan? (boleh dikosongkan) | praise set: Ramah, Membantu, Paham produk, Cepat |
| 1-3 (recommended) | Apa yang kurang? (boleh dikosongkan) | problem set (below) |

**Proposed problem set** (stored codes in brackets):
Kurang ramah (`kurang_ramah`), Kurang membantu (`kurang_membantu`), Kurang paham produk
(`kurang_paham_produk`), Lama menunggu (`lama_menunggu`), Produk tidak sesuai (`produk_tidak_sesuai`).
The first four mirror the praise tags, so a report can set "Ramah" against "Kurang ramah".

**3 stars - decision for the owner.** Recommended: 3 stars shows the problem set. Three stars
means "biasa saja"; praise chips there are the same "too positive" feeling, and the customer can
leave the tags empty. Alternative: only 1-2 stars switch, 3 keeps the praise set.

**Before a star is picked - decision for the owner.** Recommended: no tags until a star is
picked (one CSS rule), so the first thing the customer sees is the stars, not praise. Alternative:
show the praise set first, as today.

**How the switch works without JavaScript.** The page cannot run a script (CSP), so the switch is
CSS only: inside one container the five star radios come first, followed by the star labels and the
two tag groups (each a `fieldset` with its own heading), and rules like
`#s1:checked ~ .tags-good {display:none}` show one group. The general sibling selector works in
every browser that opens a WhatsApp link (no `:has()` needed). The radios keep a group name for
screen readers ("Beri bintang"); star fill and keyboard focus use explicit per-star rules. With no
CSS at all both groups show; the server still stores the right set.

**Server rule.** On POST, keep only codes of the set that matches the stars (a customer who ticked
Ramah, then switched to 2 stars, does not store Ramah). Codes not in either set are dropped as
today. A re-shown form after an error keeps the picked stars, so the right group shows.

**Storage.** Migration (next free number at merge time, likely 0109): replace the CHECK on
`order_ratings.tags` with the nine codes. Additive; old ratings unchanged.

**Readers.** Thank-you state shows the stored labels (praise or problem). Backoffice Performa Sales
drill-down: problem chips get a muted red style, praise chips stay as today; label map gains the
five codes. No new report column (none counts tags today); a "problem tags per salesperson" count
can follow if wanted.

**Release order.** Backend with the migration first, then the Backoffice publish (either order is
safe: the Backoffice shows an unknown code raw). No POS change, no OTA.

**Rollback.** The previous backend still renders (unknown codes are skipped on the thank-you
page, the Backoffice shows the raw code until it is rolled back too). The wider CHECK stays.

**Checks.** Go unit tests (set per star count, filter on POST, page markup for both groups), a
PostgreSQL test in the existing CR gate group for the new CHECK (constraint name read from the
database, 0103's CHECK is unnamed), Backoffice label tests, and the page rendered at 360 px in
three states (no star, 5 stars, 2 stars) compared side by side with a mock.

## Slice 2 (outline): stored number chosen by default in Riwayat (POS only, OTA)

A Riwayat order carries no number (only the customer id and name). The tablet may hold the full
number in its customer cache (phone search), but pre-filling it from there would be sent as a
typed number and skip the server's 7-day rule, and it is missing for customers not in the cache.
So the default is a choice, not a pre-filled field:

- An order with a customer opens the sheet with **"Nomor pelanggan (tersimpan)"** selected, showing
  the customer name; the cashier taps **Buat pesan**, then **Kirim di WhatsApp**. The masked number
  from the server response (`phoneMasked`) shows once the message is made.
- **"Nomor lain"** opens the number field, as today.
- If the server answers that the number must be typed (sale older than 7 days, other outlet) or
  that the customer has no stored number ("Nomor WhatsApp wajib diisi"), the sheet switches to
  "Nomor lain" with that message.
- An order without a customer opens on the number field (as today). The message stays read-only.
- POS only; ships as an OTA. No backend change.

## Slice 3 (outline): digital receipt page designer in Backoffice Settings

- New card beside "Template WhatsApp Struk": editable texts (page heading "Struk digital", rating
  prompt with `{sales}`, prompt without a salesperson, star heading, both tag headings, comment
  label, button, thank-you text, footer), show/hide switches (greeting, Sales row, payment row,
  tags, comment, the "boleh dikosongkan" hints, footer) and the labels of all nine tags (codes
  fixed). Stars and the order lines cannot be hidden.
- Tag codes keep their meaning: an edited label is a rewording, not a new tag (the editor says so;
  past ratings keep their code). The Performa Sales chips then read the labels from this setting
  instead of the hard-coded map, so page and reports stay in step.
- Storage: one `app_settings` JSON column, null = default; each field trimmed, length-limited, no
  control characters, one line; "Kembalikan default" per card. Same permission as the WhatsApp
  template (`manage_settings`).
- Plain text only: the page keeps Go `html/template` auto-escaping; admin text is never marked as
  HTML. Opus security review before release (public page).
- Live preview: the server renders the real page template with sample data and the draft texts,
  shown in a sandboxed `iframe` (no scripts), so the preview cannot drift from the live page. Look
  follows the printed-receipt designer (editor left, preview right). Logo and brand stay in
  Settings > Dokumen; the card links there.
- One more migration (number checked at merge).
