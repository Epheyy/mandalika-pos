# Slice 2 plan: stored number chosen by default in the Riwayat WhatsApp sheet

Spec: `2026-12-02-digital-receipt-page-spec.md` (slice 2). Owner approved 2026-12-02 ("Yes, plan
slice 2"). POS only, ships as an OTA (next 2.26.0). No backend, API or Backoffice change.

## Today

`OrderHistoryPanel.tsx:498-510` opens `WaReceiptSheet` with `initialPhone=""` and
`allowEmptyPhone={!!waOrder.customerId}`: an empty field plus the hint "Kosongkan untuk memakai
nomor pelanggan (pesanan 7 hari terakhir)". Cashiers think they must retype the number. The Riwayat
order has no phone on the tablet. `POST /receipt-links` without `phone` uses the stored number when
the sale is from the last 7 business days at the active outlet; otherwise it answers 400
"Ketik nomor WhatsApp pelanggan." (`msgRLTypePhone`), or 400 "Nomor WhatsApp wajib diisi" when the
customer has no usable stored number. The response carries `phoneMasked`, not shown today.

## Design

When `allowEmptyPhone` is true and `initialPhone` is blank (Riwayat order with a customer):

```
Kirim ke
( • ) Nomor pelanggan (tersimpan)        <- selected on open
      Rina                               <- customer name, if the order has one
(   ) Nomor lain
      [ 0812 3456 7890 ]                 <- input only while "Nomor lain" is selected
[ Buat pesan ]
```

- Two large radio rows (min 44 px touch height, Kertas & Emas tokens as the rest of the sheet; a
  native radio group with a visible label, keyboard and screen-reader friendly).
- "Nomor pelanggan (tersimpan)": nothing to type; Buat pesan sends no `phone`.
- "Nomor lain": shows the number input (focus it), Buat pesan sends the typed number; a blank one is
  refused on the tablet with `WA_PHONE_REQUIRED` (no silent fallback to the stored number).
- Switching mode clears a made link and the error (as editing the number does today).
- In stored mode, a 400 with exactly `Ketik nomor WhatsApp pelanggan.` switches to "Nomor lain" and
  shows "Nomor tersimpan hanya untuk pesanan 7 hari terakhir di outlet ini. Ketik nomor WhatsApp.";
  exactly `Nomor WhatsApp wajib diisi` switches and shows "Pelanggan belum punya nomor WhatsApp
  tersimpan. Ketik nomornya." (match the server texts like `WA_SERVER_NOT_SYNCED` does; any other
  error shows as today and keeps the mode).
- After the link is made (either mode), show "Dikirim ke {phoneMasked}" above the read-only
  message. The message stays read-only.
- The old hint text goes away.

Unchanged: the checkout path (`CashierScreen.tsx:1712-1728`, prefilled number, `allowEmptyPhone`
false: just the input as today); offline / not-synced / 429 handling; Buka WhatsApp / Kirim ulang /
Selesai; an order without a customer (input only).

## Task (Sonnet implementer, then Opus review)

- `apps/pos/src/cashier/waReceipt/WaReceiptSheet.tsx`: optional prop `customerName?: string | null`;
  state `mode: 'stored' | 'typed'` (initial `stored` only when `allowEmptyPhone && !initialPhone.trim()`);
  call `createWaLink` with `phone: mode === 'stored' ? '' : phone` and
  `allowEmptyPhone: mode === 'stored'`; the mode switch on the two server texts; the masked number row.
- `sendWaReceipt.ts`: export the two server texts and a pure helper, e.g.
  `storedPhoneRefusal(e): string | null` (returns the cashier copy for the two 400s, else null), so the
  rule is unit-tested without rendering.
- `OrderHistoryPanel.tsx`: pass `customerName={waOrder.customerName}`; nothing else.
- Tests: update `WaReceiptSheet.test.tsx` (Riwayat opens with the stored option checked and no input;
  checkout still shows the prefilled input and no radios; no-customer Riwayat shows the input only;
  old hint gone; masked row after a link if testable), `sendWaReceipt.test.ts` (the helper: both
  texts, other 400, 409, non-ApiError), interaction test for "switch to Nomor lain on refusal" and
  "stored mode sends no phone" if the POS test setup can render interactively (check for
  @testing-library / jsdom in apps/pos; otherwise test the pure helpers and leave the click flow to
  the browser check). Keep `waEntryPoints.test.tsx` passing (add a pin for `customerName`).
- `corepack pnpm --filter pos test`, POS typecheck/lint as the package scripts define.

## Check (me)

POS dev server (localhost, test data only) or the sheet rendered in a test harness: Riwayat sheet
at tablet width in stored mode, Nomor lain, the refusal switch, the made link with the masked
number. Screenshots to `docs/plans/2026-12-02-digital-receipt-page/slice2-*.png`.

## Release (owner go-ahead each step)

Gates green on `gate/riwayat-wa-number`; merge to prod-hardening (`[CF-Pages-Skip]` head; the
Backoffice does not change); `make ota-release VERSION=2.26.0` (POS web layer only; targets the
current APK versionCode). Then check `/ota/check` offers 2.26.0. Rollback: publish the previous
bundle again (2.25.0) as a new version.
