# Tata Letak Kasir - local screenshots (2026-12-05)

Local stack (Docker `roletest`, Go backend :8080, Backoffice :5174, POS :5173), branch claude/pos-layout-setting-ef0060 at 9687cced. Test data only. Layout "Ramai" assigned to outlet "Mandalika Coffee - Pusat". Test stock (25 each) was inserted for that outlet in the local DB so tiles are not "Habis".

| File | Shows |
|---|---|
| 01-backoffice-ramai-editing.png | Backoffice 1440 wide (tall viewport, 2950 px, because the page scrolls inside a container): Ramai with 3 columns, price + variant on, stock off, Sedang, category order Makanan/Kopi/Non-Kopi (ERP category hidden), 5 ordered products, 6 quick buttons, outlet list. Captured after the first save, so the green "tersimpan" banner is absent only because the page was re-dirtied; content equals the pre-save state. |
| 02-backoffice-ramai-saved-assigned.png | Same layout saved, "Dipakai di 1 outlet", Pusat shows "Memakai: Ramai", green saved banner. |
| 03-pos-1006x601-cepat-empty-sedang.png | POS A9 size, Cepat tab with 6 quick buttons, empty cart, grey "Bayar Rp 0". |
| 04-pos-1006x601-cepat-one-line.png | After tapping Cappuccino: cart line, Bayar Rp 28.000. |
| 05-pos-1006x601-cepat-search.png | Typing "Ma" on Cepat shows matching products from all products (search-result tiles, not quick buttons). |
| 06-pos-1006x601-menu-tampilan-produk.png | Menu > Pengaturan Tampilan Produk: "Diatur dari Backoffice: Ramai" plus the blind-count (Tutup Shift) switch. |
| 07-pos-1006x601-cepat-empty-besar.png | Layout font set to Besar, 1006x601, Cepat, empty cart. |
| 08-pos-1280x800-cepat-empty-besar.png | 1280x800, Besar. |
| 09-pos-1280x800-cepat-empty-sedang.png | 1280x800, Sedang. |

## Things that looked off
- 07 (Besar, 1006x601): header search placeholder is clipped ("Cari nama, SKU, ata"), and the MAN/WOMAN category tabs are no longer visible (strip seems to scroll, no hint). The cart column also narrows.
- 03-06 (Sedang, 1006x601): last category tab "WOMAN" is cut off ("WOM") under the fade.
- 05: search results show icon-placeholder tiles with 3 columns; fine, but they look different from the quick tiles.
- 06: the dialog did not close on Escape (closed with the X button); not checked whether that is pre-existing.
- 01/02: the quick-button Produk select keeps the last chosen product after "Tambah" (cosmetic).
- Not done: 01 was not captured in a true unsaved state (see table). Tablet sync was not waited out; the POS was reloaded after each Backoffice save.
