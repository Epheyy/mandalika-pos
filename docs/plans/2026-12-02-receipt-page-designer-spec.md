# Slice 3 spec: digital receipt page designer ("Halaman Struk Digital")
> **Status (2026-12-21):** LIVE — HANDOFF commit a0c94380 (receipt page designer LIVE, 2026-12-03; PR #191).

Date: 2026-12-02. Status: waiting for the owner's approval. Parent spec:
`2026-12-02-digital-receipt-page-spec.md` (slices 1-2 live). Mock:
`2026-12-02-digital-receipt-page/slice3-mock.html` (+ `slice3-mock.jpg`; the preview frame holds the real page with the hint switched off, 2 stars tapped).

Owner ask (2026-12-02): admins edit the content of the customer's digital receipt page, for example
remove the "Boleh dikosongkan" hint to encourage customers to rate.

## Where

Backoffice > Pengaturan > **Struk** tab, a new card **"Halaman Struk Digital"** right after
"Template WhatsApp Struk". Same permission as the WhatsApp template (`manage_settings`; admins and
managers who have it). One setting for all outlets (like the WhatsApp template).

## What can be edited

Each text has a default, a character limit and a "Kembalikan default" for the whole card.

| Group | Field | Default | Max | Placeholder |
|---|---|---|---|---|
| Struk | Judul struk | Struk digital | 40 | - |
| Struk | Sapaan (switch: tampilkan) | Halo, {pelanggan} | 60 | `{pelanggan}` = first name |
| Struk | Baris Sales (switch) | on | - | - |
| Struk | Baris Pembayaran (switch) | on | - | - |
| Penilaian | Pertanyaan (dengan sales) | Bagaimana pelayanan {sales}? | 80 | `{sales}` |
| Penilaian | Pertanyaan (tanpa sales) | Bagaimana pelayanan kami? | 80 | - |
| Penilaian | Judul bintang | Beri bintang | 40 | - |
| Penilaian | Judul tag 4-5 bintang | Apa yang berkesan? | 60 | - |
| Penilaian | Judul tag 1-3 bintang | Apa yang kurang? | 60 | - |
| Penilaian | Tag (switch: tampilkan tag) | on | - | - |
| Penilaian | Komentar (switch: tampilkan kolom komentar) | Komentar | 40 | - |
| Penilaian | Petunjuk opsional (switch) | (boleh dikosongkan) | 40 | - |
| Penilaian | Tombol kirim | Kirim penilaian | 30 | - |
| Penilaian | Terima kasih | Terima kasih, penilaian sudah diterima | 80 | - |
| Tag | 4 praise labels, 5 problem labels | today's labels | 30 each | - |
| Kaki | Teks kaki (switch) | Tautan ini khusus untuk pesanan Anda. | 120 | - |

- The **"Petunjuk opsional"** switch is the owner's example: off removes "(boleh dikosongkan)" from
  both tag headings and the comment label.
- **Cannot be hidden:** the stars, the order lines and totals, the outlet/time/order rows, the logo
  and brand (they stay in Pengaturan > Dokumen; the card links there). The 404/429/503 pages stay
  fixed.
- **Tag codes keep their meaning.** An edited label is a rewording ("Ramah" -> "Ramah & sopan"),
  not a new tag; the editor says so. Performa Sales shows the current labels (the ratings report
  returns them), so the page and the report stay in step. Old ratings keep their codes.
- Hiding tags or the comment only hides them on the page; nothing else changes.

## Rules (it is a public page)

- **Plain text only.** Every field is shown through Go `html/template` escaping, never as HTML:
  `<b>` shows as the characters `<b>`. One line each: newlines and control characters are removed,
  spaces trimmed. Empty text is refused ("tidak boleh kosong") unless the field's switch is off.
- **Placeholders:** only the ones in the table, per field; anything else in `{...}` is refused
  ("Placeholder {x} tidak dikenal"), as in the WhatsApp template.
- The page's security headers (no script, no outside resource) do not change.
- Opus security review of the whole slice before release.

## Preview

- The right column shows the **real page**, rendered by the server from the unsaved draft with
  sample data (Rina, Anggun, two items, the brand logo), in a sandboxed frame: no script can run,
  the form cannot submit. Because the star switch is CSS only, tapping stars in the preview shows
  the praise or problem tags live.
- A small switch above it shows the **"Sudah dinilai"** state (thank-you text).
- Updates about half a second after typing stops. Phone width (360 px) frame, like the WhatsApp
  preview next to it.

## Saving

- "Simpan" (disabled until something changed, "Belum disimpan" tag like other settings cards),
  "Kembalikan default" (fills the defaults; saved with Simpan). Unsaved changes warn on leaving.
- If someone else saved in the meantime, Simpan answers "Pengaturan diubah orang lain. Muat ulang."
  with a Muat ulang button (version check, as the receipt designer does).

## Technical outline (for the plan)

- Migration (number at merge time): `app_settings.receipt_page` jsonb NULL (NULL = all defaults) +
  `receipt_page_version` int. Missing keys fall back to defaults, so new fields later need no
  migration.
- API (behind `manage_settings`): `GET/PUT /api/v1/settings/receipt-page` (draft + version; PUT
  validates every field, 409 on a stale version) and `POST /api/v1/settings/receipt-page/preview`
  (validated draft -> HTML, own rate bucket). `GET /reports/sales-ratings` adds `tagLabels`.
- Backend: `receiptlink` gets a `PageText` struct with defaults; the public handler loads it with
  the page (one small read, cached briefly like the logo); templates read every text from it.
- Backoffice: new card with editor (groups above), sandboxed `iframe srcdoc` preview, save/version
  handling; Performa Sales reads `tagLabels`.
- Release: backend (migration) first, then Backoffice; no POS/OTA.
