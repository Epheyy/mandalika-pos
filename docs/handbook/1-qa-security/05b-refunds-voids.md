# 5.2 Refunds and voids

**In short:** a refund pays money back for returned goods. A void cancels a wrong sale as a whole. They are
different records and they behave differently in stock, reports and the ERP. Refunds and voids are where
money mistakes cost most, so test every rule here, offline as well as online.

## What the system does

**Refund** (`backend/internal/service/refund*.go`, `backend/internal/sync/sync.go`):

- A refund needs the `process_refund` permission. The same rule applies on the direct route
  (`POST /orders/{id}/refund`) and on the queued path (a refund item in `POST /sync/batch`). The audit found
  the queued path once bypassed it (A06); it is listed as fixed, so retest it (`QA-REF-07`).
- Only a completed (or partly refunded) order can be refunded. A refund needs a reason (up to 500
  characters). The reason code is optional; when sent it must be a short valid code
  (`backend/internal/service/refund_input.go`). Errors end with: "Data tetap tersimpan. Jika uang sudah dikembalikan, jangan bayar ulang." (the data is
  saved; if the cash was already paid out, do not pay again).
- **Per-line refund (C4a).** A refund can return some units of some lines. The value of a unit is the line's
  allocated net share after discounts, in whole rupiah. Quantity beyond what is left is refused. Promotion
  groups (bundle, buy-get-free items) must be refunded together, all at once.
- Older tablets send a whole-order refund (no item list). If another tablet already part-refunded that order,
  the old shape is refused with "Perbarui aplikasi lalu refund sisa barang" so the remainder is never paid
  twice.
- A refund puts stock back and restores or claws back points. The payout method is recorded (cash or a
  non-cash method). Refunded units return to sellable stock when the server accepts the refund (owner
  decision, no inspection hold).
- **Cross-outlet return (A18).** A customer bought at outlet X and returns at outlet Y. Online only
  (`POST /orders/{id}/cross-outlet-refund`). The cashier at Y finds the sale by exact order number or by
  customer phone (`GET /cross-outlet-returns/lookup`; no browsing of X's day list). Stock goes back to Y.
  Y's open shift pays the money. X's net sales drop; X's shift cash does not. A queued cross-outlet refund is
  refused, never applied late. Lookups are limited and logged ("Log Pencarian Outlet Lain", admin only).

**Void** (`backend/internal/service/void*.go`, `backend/internal/sync/void.go`):

- A void cancels a whole sale and writes one append-only record (`order_voids`). It never touches the
  refund records.
- Reasons: wrong payment method, wrong items, wrong promotion, wrong customer, duplicate, test transaction,
  other.
- Modes: no replacement, a replacement sale made in the same step, or a replacement to be made later.
- Who may void: `void_any` (Backoffice, within the void window; replacement on the POS) or a cashier with
  `void_own_shift` for a sale in their own open shift (POS). The window is 7 days by default and can be set
  from 1 to 30 days in settings.
- A void puts stock back, except for lines a later approved stock count already covered; the user chooses
  per line (restock or "skip counted").
- Policy decisions (2026-11-24): a shift close that has a void parked waits for it; own-shift voids are limited to
  the cashier's own sales; reports count standing replacements only.

## Preconditions

- Two cashier accounts at two outlets (A and B) and a supervisor with coverage of both, `process_refund`
  and `void_any`.
- At least three completed test sales at outlet A: a plain sale, a multi-line sale with a promotion, and a
  sale with a bundle or buy-get-free item. Keep their order numbers.
- Open shifts at A and B for the cashier cases.

## Order states

```mermaid
stateDiagram-v2
    [*] --> completed: sale accepted
    completed --> partially_refunded: refund returns some units
    partially_refunded --> partially_refunded: another partial refund
    partially_refunded --> refunded: refund returns the last units
    completed --> refunded: refund returns every unit
    completed --> cancelled: void inside the void window, no refund yet
    refunded --> [*]
    cancelled --> [*]
```

Figure 1: the status of an order. A void is refused once any refund exists, and a refund is refused on a cancelled order
(`backend/internal/service/void_rules.go`, `backend/internal/service/refund.go`).

## Test cases: refunds

**QA-REF-01: full refund, cash**

1. At outlet A, open Riwayat on the tablet as the supervisor. Open the plain sale and choose refund.
2. Pick all lines, enter a reason and the reason code, choose cash payout, confirm.

Expected: the order status becomes refunded. Stock of each variant rises by the units refunded (stock card
shows a refund movement). The shift's cash goes down by the payout. "Laporan" > "Refund" lists it.
"Ringkasan" net sales drop on the refund day (net sales rule: refunds come off on the refund day). The ERP
outbox has a refund document with positive quantities and one tender in the payout method for minus the
refund amount (only a void negates the sale's own tenders).

**QA-REF-02: per-line partial refund**

1. Refund one unit of a line that has quantity 3.
2. Refund the remaining two units from a second refund.
3. Try a third refund of that line.

Expected: the first refund pays one unit's net share; the status is partially refunded. The second finishes
the order (refunded). The third is refused ("Jumlah refund melebihi sisa barang yang belum direfund"). Sum
of payouts equals the order total (allow rounding of whole rupiah; record any difference).

**QA-REF-03: promotion group refund**

1. On the sale with the bundle or buy-get-free item, try to refund only one item of the group.

Expected: refused with "Barang promo paket/beli-gratis harus direfund bersamaan seluruhnya". Refunding the
whole group works.

**QA-REF-04: refund reasons and input rules**

1. Submit a refund with no reason, a 501-character reason, an invalid reason code, an unknown line, and a
   duplicate line.

Expected: each is refused with the matching message and no stock or cash moves.

**QA-REF-05: double refund**

1. Refund a sale. Refund it again from the same tablet. Then from a second tablet (or the API) refund the
   same lines.

Expected: "Transaksi ini sudah pernah direfund." No second payout, no second stock return, no second ERP
document.

**QA-REF-06: refund while offline**

BLOCKED until the staging APK is on a tablet.

1. Put the tablet in airplane mode. Refund an order that was synced earlier (same outlet).
2. Reconnect. Open the connection sheet ("Koneksi & antrean") and send now.

Expected: the refund queues, then syncs once. The order shows the refund; stock and shift cash are right. If
the refund clashes with one already made elsewhere, the server refuses and parks it in "Tinjauan Sinkron"
(see `QA-SYNC-05`). No payout is ever repeated.

**QA-REF-07: refund permission bypass**

1. With the QA cashier account (no `process_refund`) try to refund through the API
   (`POST /orders/{id}/refund`) and by queuing a refund item through `POST /sync/batch`.

Expected: the route answers 403. The queued refund is refused or parked, never applied. A cashier on the tablet
sees "Butuh izin refund" instead of a refund action. Any applied refund is a critical finding: report it
privately (chapter 7).

**QA-REF-08: cross-outlet return, success**

1. A sale was made at outlet A (note the order number). As the supervisor at outlet B with an open shift at B,
   open Riwayat and search the other outlet by exact order number.
2. Refund one line.

Expected: the result shows outlet name, date, items, amounts and what was refunded already. After the refund:
stock rises at B, B's open shift shows the payout, A's open shift cash is unchanged, A's net sales fall in
"Laporan" and "Ringkasan". The ERP refund document location is outlet B.

**QA-REF-09: cross-outlet return, limits**

1. Offline tablet: try the cross-outlet lookup. At B with no open shift: try the return.
2. Search with a partial order number, and with an order number from an outlet you do not cover.
3. Repeat the same return request (same client refund id) twice.
4. Run lookups past the per-user lookup limit with one account (ask the SA for the staging value).

Expected: offline shows "Butuh internet". No open shift: refused ("Shift di outlet ini belum dibuka atau
sudah berganti…"). A partial number returns nothing (exact match only). A sale from an outlet you do not
cover IS found: the lookup searches every other outlet by design (A18). Check that the result holds only
the outlet name, date, items, amounts, payment methods and earlier refunds, and no customer, cashier,
notes, refund reasons or payment references (`backend/internal/read/cross_outlet.go`). The repeat is a
replay, not a second payout. The lookup limit is per user (`XO_LOOKUP_LIMIT` lookups per
`XO_LOOKUP_WINDOW_SECONDS`): the next lookup gets 429 "Terlalu banyak pencarian. Coba
lagi dalam N menit." with `Retry-After`. Each lookup appears in "Log Pencarian Outlet Lain".

**QA-REF-10: refund and loyalty**

1. Refund a sale that earned points, and a sale where points were redeemed.

Expected: redeemed points are restored first, then earned points are clawed back. If the customer already
spent the points, the balance stops at 0 and the shortfall is recorded as points debt, recovered from future
earnings (rule A20, `backend/internal/service/refund.go`). The balance never goes negative.

**QA-REF-11: Backoffice refund**

1. As admin (ask the SA) open an order in "Laporan" > "Transaksi" and refund from the detail panel.
2. As the supervisor, open the same order.

Expected: refund works for admin. The supervisor with `process_refund` may or may not see a refund action in the
Backoffice (an older test found Backoffice refunds are admin only while the API accepts `process_refund`
holders: record the current behaviour and report the gap to the SA as a policy question).

## Test cases: voids

**QA-VOID-01: void with no replacement**

1. At outlet A, sell one item (cash). Void it from the POS as a cashier with `void_own_shift`, reason "salah
   barang".

Expected: the sale shows voided, stock returns, shift cash drops, "Laporan" > "Pembatalan" lists it. The ERP
gets a refund document with the reference type void.

**QA-VOID-02: void and replace**

1. Void a sale and make a corrected replacement in the same step (different item, same total).

Expected: two records: the voided original and the new sale. Totals in reports count the replacement only.
The replacement keeps the original total. Stock shows the original units back and the replacement units out.

**QA-VOID-03: void later**

1. Void with "make the replacement later". Close the shift before the replacement exists.

Expected: the shift close is held until the parked void is settled (policy 2026-11-24). No money is lost.

Edge: a queued (offline) close that is still held when its business day (Asia/Jakarta) has passed is refused
for good on the sync path and parked in "Tinjauan Sinkron" with the shift, counted cash and reason (owner
decision 2026-11-24, "review item"). It never lands later with totals that include sales after the count.
Same-day closes keep waiting. Test both.

**QA-VOID-04: who may void, and when**

1. As a plain cashier, void a sale from yesterday and a sale made by another cashier in the open shift.
2. As the supervisor with `void_any`, void a sale older than the window (default 7 days).

Expected: own-shift voids work only for the cashier's own sales in the open shift. A sale outside the window is
refused with the configured number of days in the message.

**QA-VOID-05: void after a stock count**

1. Void a sale whose stock was covered by a later approved stock count.

Expected: the void asks per line to restock or "skip counted". The choice is respected in the stock card.

**QA-VOID-06: double void and refund conflicts**

1. Void a sale, then try to refund it. Refund a sale, then try to void it. Void twice.

Expected: every second action is refused. No double stock return.

## Negative and edge cases

- A refund of a sale made before per-line support (older than migration 0077) can only be whole
  ("Transaksi lama hanya bisa direfund seluruhnya").
- Refund exactly at a shift boundary: the payout belongs to the shift open at refund time. Check "Laporan" >
  "Shift" for both shifts.
- A refund on a business day different from the sale day: net sales fall on the refund day in "Ringkasan",
  but "Jam Ramai" and "Bandingkan Periode" take the refund off the sale's own hour (owner decision
  2026-12-03). Do not report this difference as a bug; check each report follows its own rule.

## Offline, sync and ERP side effects to verify

- A queued refund or void that reaches the server twice (retry after a timeout) changes the books once.
  Idempotency uses the item's key and the client refund id.
- A refund or void item carries the original actor and outlet. A queued item whose rights were removed
  meanwhile must not be applied (see `QA-AUTH-06`).
- Every refund and void creates an ERP outbox row. Refund and void documents have positive quantities. A
  refund carries one tender: the payout method, for minus the refund amount. A void is sent as a refund
  document with reference type void and the sale's tenders negated. A void
  that moved no stock is never sent. An older design held voids until the sale was delivered; migration 0094
  removed that hold, so a void now goes out as soon as it is due. Check the sale and void documents in
  "Integrasi ERP" and confirm the ERP can apply the void (it needs the sale's movement to exist).
