# 11. Conventions: Indonesian copy, numbers and dates, accessibility

In short: all screen text is Indonesian, short, and uses one word per concept. Money is whole Rupiah in `id-ID` format. Dates are business days in the outlet's time zone. Every screen must work with the keyboard, with large text, and without relying on colour.

## 11.1 Language

- Screen text is Bahasa Indonesia. Code, identifiers, comments and commit messages are English.
- Route slugs in the Backoffice are Indonesian (`laporan`, `persetujuan-stok`), lowercase, joined by hyphens (decision D-69).
- Keep the same name for the same thing on every screen of both apps. If two screens call one object by two names, fix the newer one.
- Labels say what something is. Help text says what happens. No system words in the POS ("server", "sinkronisasi", "outbox", "antrean").

## 11.2 POS copy rules

The POS tone is short and plain, second person implied, no blame. Every message that reports a problem has three parts, in this order: what happened, what to do now, whether the sale is safe. Buttons are verbs. The full glossary is in the UX direction plan, section 3.6. The words you will use most:

| Concept | Use | Do not use |
|---|---|---|
| Pay | **Bayar**; confirm = **Konfirmasi Rp X** | Charge, Proses |
| Cash, exact, change | **Tunai**, **Uang Pas**, **Kembalian**, **Kurang Rp X** | |
| Methods | **Tunai**, **Kartu**, **QRIS**, **Transfer** | |
| Listed or automatic promotion | **Promo** | Promosi Aktif, BOGO |
| Typed code | **Kode Promo** | Kode diskon, Kode: |
| Manual reduction | **Diskon manual**, **Biaya tambahan** | Surcharge |
| Amount saved | **Hemat Rp X**, **Total hemat** | Potongan, Total Promo |
| Combinable | **Bisa digabung**, **Tidak bisa digabung** | tidak digabung |
| Anything free | **Hadiah** (line label **GRATIS**) | giveaway as a user word |
| Points | **Poin**, **Tukar Poin** | |
| Customer | **Pelanggan**, **+ Pelanggan**, **Ganti**, **Lepas** | member |
| Shift | **Buka Shift**, **Tutup Shift**, **Kas Awal**, **Kas Masuk**, **Kas Keluar**, **Rekap Shift** | Rekapan, bare "Tutup" for the shift |
| Dismiss | **Tutup** only means close this sheet. A sheet with changes says **Batal** and **Simpan** | |
| Refund | **Refund** | Pengembalian, retur |
| Stock | **Stok 9**, **Stok 2** (amber), **Habis** (0), **Stok akan minus** | "stok minus" as casual talk |
| Connection | **Online**, **Offline** | tersambung (printer only), koneksi |
| Queue | **Tersimpan di tablet**, **Terkirim**, **Perlu ditinjau**, **Tertunda** | antrian, belum terkirim, disinkronisasi |
| Queue actions | **Kirim sekarang**, **Perbarui data** | Sinkronkan |
| App update | **Versi baru siap, mulai ulang saat kasir kosong** | Pembaruan tersedia |
| Printer | **Cetak**, **Cetak ulang**, **Pasangkan printer** | |
| Receipt | **Struk** | |

Message templates to copy:

- Oversell: "Stok {name} tinggal {n}. Tambah {m} akan membuat stok minus. Lanjutkan?"
- Parked sale: "Transaksi #{local} belum bisa terkirim. Hubungi admin. Transaksi aman di tablet ini."
- Offline lock: "Tablet offline lebih dari 12 jam. Penjualan dikunci sampai online. Transaksi yang sudah ada tetap aman." with one button **Cek koneksi**.
- Online-only control: "Butuh internet" under the greyed control.

A note for the Backoffice: it uses the same words for the same things, so a cashier and a manager speak about "Refund", "Shift" and "Struk" alike. Backoffice-only screen names (Tinjauan Sinkron, Persetujuan Stok, Retur ke Gudang, Stok Masuk/Keluar) are listed in the route table and in Part 0's glossary.

## 11.3 Money, numbers and dates

| Item | Rule | Code |
|---|---|---|
| Rupiah | Whole numbers, no decimals, `id-ID` grouping ("Rp 1.250.000") | POS: `formatRupiah` in `apps/pos/src/cashier/pricing.ts`. Backoffice: `BRAND.currency.format` in `lib/brand.ts` (`Intl.NumberFormat('id-ID')`, IDR, 0 decimals) |
| Money in a table | Right-aligned, tabular figures | `DataTable` column `align: 'right'`; the Poppins font draws digits with Roboto so they line up |
| Money input | Shows "Rp 1.000.000" while typing, keeps the raw digits. Typed text drops every non-digit. Pasted text ("Rp 350.000", "IDR 1,250,000") drops a trailing fraction, because Rupiah has no cents. 12 digits maximum | `lib/moneyInput.ts` and, on the POS, `src/cashier/cashInput.ts` (same algorithm) |
| Counts | `id-ID` grouping: "(1.250)" | `lib/countLabel.ts` (`formatCount`) |
| Dates and times for display | Indonesian short month, 24-hour clock, Jakarta time: "21 Des 2026 · 14:05" | `lib/fmtWib.ts` |
| Business day | The server decides the business day from the outlet's time zone (WIB, WITA or WIT). The Backoffice sends plain `YYYY-MM-DD` days and never the UTC date. A shift's sales belong to the day the shift opened | `lib/businessDay.ts` (`localDay`, outlet time zones as fixed offsets: Indonesia has no daylight saving) |
| Phone numbers | Normalised in one place. Customer privacy: show no more than the last four digits where the rules say so | `@mandalika/types` phone helpers |

Do not format money with `toFixed` or string concatenation. The server fingerprints queued POS payloads, so never reformat numbers inside a stored payload.

## 11.4 Labels in the Backoffice

Status and reason texts live in `apps/backoffice/src/lib/labels/` (one file per area: order, payment, promotion, transfer, void, opname, stock in/out, store return, requisition, review, role, ledger, reason, ERP). Badge tones are in `labels/badgeTone.ts`. Add a new status in the label file, with its tone and word, and use `StatusBadge`. Do not hard-code the status text inside a screen. `labels.test.ts` and `types.test.ts` guard the mappings.

## 11.5 Accessibility conventions

These apply to both apps. The Backoffice target is WCAG 2.2 AA (see the Backoffice design rules). The POS follows the same intent with larger targets.

- **Keyboard.** Every action is reachable and usable with the keyboard on the Backoffice. Tabs use arrow keys. Dialogs trap focus, close on Escape, and return focus to what opened them. A skip link ("Lewati ke konten") jumps past the menu, and `Ctrl+K` or `Cmd+K` focuses the menu search.
- **Names.** Every control has a visible label or an accessible name. An icon-only button needs `label`. A table has a visually hidden caption. A list of tiles is a description list so each label belongs to its value.
- **Status.** Colour is never the only signal. Use `StatusBadge` and `MessageStrip`, which carry icon and text. A toast region is `role="status"`; an error is an inline `role="alert"` message strip.
- **Dialogs.** Backdrops that dismiss are real buttons (`type="button"`, `aria-label`, not focusable by tab), not clickable `div`s. This was a deliberate fix of an earlier pattern.
- **Targets.** Backoffice 24 by 24 px minimum (taller on narrow screens). POS 48 dp.
- **Text.** 200 percent text must not break the layout. The Android shell pins the web view text zoom to 100 percent, so the system font size cannot clip the cart or the Bayar amount. Sizes are in rem. (The in-app font size setting no longer exists in the POS display settings.)
- **Motion.** Honour reduced motion (chapter 10, section 10.6).
- **Forms.** A visible label, a hint where the format matters, an error message tied to the field, required fields marked.
- **Tooling.** There is no automated accessibility linter in the repository. `react-doctor` (chapter 12) flags some patterns. Manual checks with the keyboard and with zoom are part of the review.
