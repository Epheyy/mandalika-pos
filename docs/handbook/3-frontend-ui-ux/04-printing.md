# 4. Printing

In short: `packages/printer` turns receipt data into ESC/POS bytes and sends them to a Bluetooth printer. Printing is local to the tablet, so it works offline. The receipt layout is a list of blocks that the Backoffice designs and the tablet receives with the snapshot. The Backoffice also reuses the same package to preview and test-print.

## 4.1 What the package contains

| Path | Role |
|---|---|
| `src/escpos.ts` | The classic receipt, recap, "Tanda Terima" (transfer receipt slip) and void slip builders. `COLS = 32` columns |
| `src/receipt/layout.ts` | The layout model: an ordered list of blocks plus the paper width (58 or 80 mm; 32 or 48 columns) |
| `src/receipt/standar.ts` | The built-in "Standar" layout. It prints byte-for-byte what the receipt was before the designer existed (`compat: 'v1'`) |
| `src/receipt/fromApi.ts` | `layoutFromApi`: turns the server's template into a layout, and refuses one this build cannot trust |
| `src/receipt/render.ts`, `blocks.ts`, `text.ts`, `sink.ts` | Rendering blocks to bytes or to a preview, text wrapping |
| `src/receipt/raster.ts`, `qr.ts`, `graphics.test.ts` | Logo images and QR codes |
| `src/receipt/slips.ts` | Refund and void slips in the new pipeline |
| `src/receipt/validate.ts`, `worstCase.ts` | Layout validation and width checks |
| `src/receipt/__golden__/` | Golden outputs: a change in printed bytes must be deliberate |
| `src/ble.ts`, `classic.ts`, `autoTransport.ts` | Transports (below) |
| `src/print.ts`, `printQueue.ts` | Orchestration. `runExclusive` makes sure two print jobs never share one socket |
| `src/__legacy__/` | The old receipt builder kept as a reference |

The package also has a sub-export `@mandalika/printer/render` (the receipt renderer and sample data) used for previews.

## 4.2 Transports

| Transport | Used when |
|---|---|
| `CapacitorBleTransport` | Bluetooth Low Energy (the Capacitor BLE plugin). It discovers the first writable characteristic because the target printer publishes no known service ids |
| `ClassicSppTransport` | Bluetooth Classic serial profile, through the native `ClassicPrinterPlugin` |
| `AutoBluetoothTransport` | On Android it picks BLE or Classic per bonded device |
| `NoopTransport` | Browser and dev shell. Nothing is printed. The screen shows an HTML preview instead |

`createTransport()` in `src/print.ts` chooses between them. The target hardware is a 58 mm Bluetooth ESC/POS printer.

Bluetooth permissions are declared in `apps/pos/android/app/src/main/AndroidManifest.xml` (scan and connect on Android 12 and later, the older permissions up to Android 11). Changing a permission is a native change and needs an APK.

## 4.3 How the POS prints

`apps/pos/src/printer.tsx` (`PrinterProvider`) owns the transport, the paired printer (id and name kept in secure storage) and the entry points: print receipt, reprint, test print, recap, refund slip, void slip, transfer slip. Settings drive the behaviour:

- `receipt.copies` comes from the synced settings (set in the Backoffice) and is clamped to 1 to 5 (`packages/printer/src/print.ts`). One job connects, writes the bytes once per copy, and disconnects.
- The POS prints a receipt after every successful sale whenever a printer is paired (`CashierScreen.tsx`). At this revision it does not read the `receipt.autoPrint` setting, so switching that setting off does not stop the automatic print.
- Which layout prints comes from the snapshot's receipt template for this outlet. With none, or one the build cannot trust, the tablet prints Standar built from the receipt settings (`apps/pos/src/receiptLayout.ts`).
- Two settings live on the tablet itself, not on the server: "Lebar kertas" (paper width, 58 unless set to 80) and "Cetak logo & QR" (graphics). Graphics are off by default. An unsupported raster or QR command prints garbage and the app cannot detect support over Bluetooth, so someone turns it on after a successful test print (owner decision, 2026-11-17).
- A failed print rethrows with Indonesian copy that starts with "Gagal". A failed print never loses the sale: the sale is already queued, and the receipt can be reprinted.

## 4.4 Procedure: change what a receipt prints

1. Decide whether it is a new block, a new field, or a layout change. Most requests are layout changes that the Backoffice receipt designer already supports: change the template, not the code.
2. For new code, edit the block in `src/receipt/blocks.ts` and the model in `layout.ts`. Keep the server's schema in step (OpenAPI, then regenerate types, chapter 1).
3. Run the golden tests. A golden diff is either a bug or an intentional change. If intentional, update the golden file in the same pull request and say why.
4. Check both widths (58 and 80 mm) and the worst case (`worstCase.test.ts`): long names, Indonesian text, large type.
5. Test on a real printer. The preview cannot show what Bluetooth does. Use the staging app and "Tes Cetak".
6. The printer package is shared. The Backoffice imports it for previews and test prints, so run the Backoffice tests too.
7. A change to printed bytes of an old receipt format must keep reprints of archived receipts working. A tablet that rolls back to an older bundle refuses to reprint receipts in a newer archive format rather than printing a wrong receipt (this fails closed).

Receipts for customers on a screen or a link (the digital receipt page and the rating page) are rendered by the backend, not by this package. Their look is covered in chapter 9.
