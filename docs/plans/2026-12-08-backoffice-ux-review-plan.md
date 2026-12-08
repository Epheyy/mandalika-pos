# Backoffice UX review: wave plan (2026-12-08)

The owner's UI/UX developer reviewed every Backoffice page (21 findings across 17 pages). This plan fixes
those findings against the Backoffice design rules, keeping the Kertas & Emas look (tokens, Roboto, light
only, no PINs). The review documents and their mock-ups stay outside the repo.

## Result of the mapping

- **No backend change and no migration.** Every count the findings ask for is already returned:
  `meta.total` on the lists, `pendingCount` on Persetujuan Stok, per-status `counts` on the ERP outbox,
  `variants[]` on products, the full inventory overview client-side.
- The refund reason is already required in the Backoffice and on the server; the finding is about showing it.
- Most of the work is one page frame repeated on every page, so it is built once as shared pieces.

## Scope rule

Only the 21 findings. Other differences seen in the mock-ups (Pembatalan dialogs, Jam Ramai selectors,
Bandingkan "Tampilkan semua", Performa Sales dialog, Hadiah Promo side cards, Shift stat cards, Teratas /
Terbawah dropdown on Ringkasan) are listed at the end as "later, if wanted".

The mock-ups guide structure, order and wording, never colours or fonts. Information the mock-ups drop
is kept (see "Kept on purpose").

## Owner decisions (2026-12-08)

- Wave order as below ("Yes, this order").
- "Pilih laporan" is a `#/laporan` chooser page plus a "Pilih laporan" button on every report.
- Refund stays an inline panel: add "Tersedia" beside the refund quantity, mark the reason as required,
  show the reason on the confirmation. No dialog.
- Stok Minus: "Tandai sudah dicek" per incident (bulk selection stays); the note stays optional.

## Shared pieces (additive: current defaults stay, screens move over wave by wave)

| Piece | What |
|---|---|
| `PageHeader` | count line under the title, optional tabs slot under the header |
| `Tabs` | underline style (level 1) and a lighter second level; same tab semantics and `data-tab-key` |
| `FilterBar.Field` | a filter with a real `<label>` above it; chip groups that are single-choice become labelled selects on the moved pages |
| `ListTitle` | list-card title "Daftar X (n)" with a right-side link slot (Kolom, Kelola segmen) |
| `MessageStrip` | info / warning / error strip with icon, role and id |
| `DisabledReason` | the reason beside a disabled action, wired with `aria-describedby` |
| `countLabel(n, noun)` | one place for "N produk", "N menunggu" |

The "Cakupan: ... mengikuti pilihan di header" line stays (restyled): it names the home outlet for users
who have no outlet switcher.

## Waves (recommended order)

1. **Shared pieces + queue and log pages** (all presentation): Persetujuan Stok, Permintaan Barang,
   Retur ke Gudang, Tinjauan Sinkron, Integrasi ERP, Log Kesalahan, Log Pencarian Outlet Lain,
   Riwayat Login, Tim Sales, Pengguna. Findings 7, 8, 9, 10, 11, 12, 14, 15, 16, 17.
2. **Ringkasan** (finding 1): title "Ringkasan penjualan" with the date range and unit under it and the
   period buttons; net sales with its chart beside "Aktivitas penjualan" (Transaksi, Produk terjual,
   Pelanggan teridentifikasi, "Lihat transaksi"); payment methods as bars on one scale; fixed date axis
   (hours for a day, every 5th day for 30 days, months for all time); stock card "Kondisi saat ini";
   "Kembali ke Ringkasan" on the Transaksi page opened from it. Outlet named from the active outlet.
3. **List pages**: Pelanggan, Promosi (+ Kode Diskon), Produk (+ Kategori, Bundle frames), Pengaturan
   Outlet & Gudang. Findings 3, 4, 5, 13.
4. **Inventori** (finding 6): "Inventori" page title over the five sections with their own headers
   demoted, two tab levels, Jenis lokasi as a select, "N varian" list title. One coordinated change.
5. **Laporan** (finding 2): "Pilih laporan" page and button replacing the 12-tab strip; Transaksi as a
   table with one column per attribute; refund: "Tersedia" beside the refund quantity, the required
   reason marked, the reason on the confirmation, named back link; refund-vs-net caveat strip; row range
   and page next to the Unduh data and Stok Minus lists; Stok Minus checks per incident.

Every wave is Backoffice-only: release = one push to `prod-hardening` (Cloudflare Pages deploys it). Small
waves can be combined to save go-aheads.

## Kept on purpose (mock-up drops it, we keep it)

- Inventori location chips (the only way into one location's stock view), red below-par numbers with a
  text alternative, the "Semua lokasi: N" sub-label.
- Pelanggan tag chips and Poin column; Produk "Dari ERP" / "Internal" tags, coloured stock with the count
  in text, the "+N varian" collapse.
- Pengaturan switches stay switches, with the state as a word beside them.
- Retur masuk stays `?tab=masuk` (old links keep working).
- Row actions stay icon buttons with names (24 px targets already met).
- Integrasi ERP keeps opening on "Gagal"; the per-status counts keep "Menunggu (n)" visible.
- Persetujuan Stok: page count = all waiting (matches the sidebar badge), list title = the filtered count.

## Process

Sonnet implementers per task, Opus review per task, whole-branch Opus review per wave. Refund, Stok Minus
and Persetujuan Stok changes get an Opus high review even when presentation only. Visual check of each
changed page at 1024, 1366, 1440 and 1920 px against today's page and the mock-up (comparisons kept outside
the repo). Five CI gates on `gate/<name>`, PR per wave into `prod-hardening`, owner go-ahead per release.

## Later, if wanted (seen in the mock-ups, not in the findings)

Pembatalan dialog flow and confirm sentence; Jam Ramai segmented selectors; Bandingkan Periode
"Tampilkan semua"; Performa Sales dialog filter; Hadiah Promo side cards; Shift and Unduh data stat cards;
Ringkasan Teratas / Terbawah dropdown and merged card.
