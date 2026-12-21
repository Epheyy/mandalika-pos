# 5.3 Offline outbox and sync, and 5.4 Stock

**In short:** the tablet must keep selling without internet and must never lose or double a financial event.
The server must accept each event once and refuse what is wrong. Stock is a ledger: every change is a
movement, and the balance is the sum of the movements. Test the edges: kills, retries, clashes, caps.

## 5.3 Offline outbox and sync

### What the system does

- The tablet saves every financial event as an item in a durable queue (key `mandalika.pos.outbox`;
  `packages/sync/src/outbox.ts`). Item types: order, refund, void, shift open, shift close, cash flow,
  customer create, transfer receive. Item states: pending, sent, acked, failed.
- On Android the queue is kept in a native journal (`packages/sync/src/journalBoot.ts` and the native
  `OutboxJournalPlugin`). The browser POS does not have it.
- The engine sends the queue to `POST /sync/batch` in chunks of 25 items (`BATCH_MAX_ITEMS` in
  `packages/sync/src/engine.ts`). The server accepts at most 200 items and 8 MiB per request and answers 413
  beyond that (`backend/internal/handlers/batch_envelope.go`).
- Each item has an idempotency key. The server records a receipt per key (migration 0045). Result per item:
  `ok`, `duplicate` or `error`. An error carries a code and a `retryable` flag. Only items refused for a
  business reason are non-retryable and go to review. Anything unclassified (timeouts, dropped connections,
  server bugs) is treated as retryable so that a deploy can fix it.
- Work budget: the server stops after about 20 seconds per batch and answers the rest as retryable "Ditunda".
- **Offline cap (A05).** A tablet offline for more than 12 hours locks new sales, refunds and cash in/out
  until it reconnects. A warning shows from 10 hours. Shift close, shift open and customer create are not
  capped (the drawer must always close). Transfer receive is not capped either; its approval grant expires 12
  hours after it is minted, on the server clock. The server also refuses capped items (sale, refund, void,
  cash flow) it can prove were captured after 12 hours offline (`offline_expired`) and parks them for review. Evidence is a server-signed contact
  time plus the tablet's own offline measure; evidence that does not add up is flagged, never refused on its
  own (`backend/internal/sync/offlinecap.go`).
- The queue chip next to the shift bar shows connection state. Tapping it opens **"Koneksi & antrean"**
  (connection and queue): items saved on the tablet, items in **"Perlu ditinjau"** (needs review), and the
  actions **"Kirim sekarang"** (send now), **"Perbarui data"** (refresh data) and **"Bagikan log"** (share log).
- Items the server refuses appear in the Backoffice **"Tinjauan Sinkron"** (tabs "Terbuka" and "Selesai").
  A manager with `resolve_sync_review` decides. The nav badge shows the open count.
- Reference data (catalog, prices, outlets, settings) is pulled automatically while the cart is empty
  (`/sync/pull`, `/sync/version`).

### Preconditions

- The staging APK on a tablet (most cases are BLOCKED without it) and a QA cashier account bound to one outlet.
- The tablet at 0 items in the queue before each case.

### Test cases

**QA-SYNC-01: offline sale, reconnect, one order** (BLOCKED until staging APK)

1. Open a shift online. Turn on airplane mode. Make three sales (cash, non-cash, one with a promotion).
2. Look at the chip: it shows offline and a count of saved items.
3. Turn airplane mode off. Wait, or tap **Kirim sekarang**.

Expected: the count falls to 0. Each sale appears once in "Laporan" > "Transaksi" with the offline capture time
and the right outlet. Stock fell by the right units. ERP outbox has three sale rows. Compare each order total,
tender and promotion breakdown with the same cart sold online; they must match.

**QA-SYNC-02: duplicate delivery** (BLOCKED until staging APK)

1. Make an offline sale. Reconnect, and kill the app while the batch is in flight (or cut the connection
   after the request leaves). Restart and let it send again.

Expected: one order only. The second send returns `duplicate`. Stock and shift cash moved once. Using the API,
replay the same `POST /sync/batch` body twice and check the same.

**QA-SYNC-03: kill and restart with a full queue** (BLOCKED until staging APK)

1. Make five offline sales. Force-stop the app. Reopen it offline.
2. Reboot the tablet. Reopen.

Expected: all five items are still in the queue after each restart and sync once online. No empty queue after a
failure. (A boot problem must show an error, never an empty queue.)

**QA-SYNC-04: order of events** (BLOCKED until staging APK)

1. Offline: open a shift, sell twice, add a cash flow, close the shift. Reconnect.

Expected: the server applies them so that the shift, its sales and its close agree. A close that arrives
before an earlier sale is held ("Tutup shift ditunda") until the sale is stored, then applied. The shift
recap equals the sum of the events.

**QA-SYNC-05: clash goes to review**

1. Two tablets (or one tablet and the API) at the same outlet: refund the same sale's units twice while one is
   offline. Reconnect the offline one.

Expected: the second refund is refused and parked. The tablet shows it under "Perlu ditinjau" with a plain
sentence and "Detail teknis". The Backoffice "Tinjauan Sinkron" > "Terbuka" shows it with who, when and why.
A manager resolves it; the item moves to "Selesai". Nothing is deleted by the system.

**QA-SYNC-06: offline cap** (BLOCKED until staging APK)

1. Leave a tablet offline past 10 hours (overnight is simplest). Check the warning at 10 hours.
2. After 12 hours try a sale, a refund, a cash flow, and a shift close.

Expected: sale, refund and cash flow are locked with "Tablet offline lebih dari 12 jam…". Shift close works.
After reconnecting, sales are possible again and existing queued items remain safe. Do not "test" this by
moving the tablet clock: a changed clock is a different test (`QA-SYNC-07`).

**QA-SYNC-07: clock changes** (BLOCKED until staging APK)

1. Move the tablet clock forward a day, sell offline (once with a promotion applied), reconnect, then restore
   the clock.

Expected: sales are accepted, but the server logs the evidence as inconsistent. A `clock_skew` discount
warning is added to the order only when a promotion or code was applied. The sale's business day is its
shift's date; with no shift, the tablet's capture time counts only between 7 days before and 5 minutes
after the server's receive time, otherwise server time wins (migration `0059`). Record what you see.

**QA-SYNC-08: batch limits (API)**

1. Post a batch with 201 items, a body above 8 MiB, an item with an unknown field, an item with a missing
   idempotency key, and a malformed envelope.

Expected: 201 items and an oversize body get 413 "batch too large". A missing or blank idempotency key, or a
malformed envelope, gets 400 "invalid body" for the whole batch, and nothing in it is applied. An unknown
field on an item is ignored, not refused (only `type`, `idempotencyKey`, `payload` and `envelope` are read;
`backend/internal/handlers/batch_envelope.go`). Use throwaway items (such as an empty-cart attempt) so you
do not create real sales.

**QA-SYNC-09: tablet bound to a user and outlet**

1. Queue items as cashier A. Try to sign in on the same tablet as cashier B with items still queued. Use
   **Lepas terminal** with items queued.

Expected: queued events keep their original actor and outlet; B cannot send A's items as B. "Lepas terminal"
(in Pengaturan on the tablet) stays disabled while items wait to be sent ("Tunggu sampai terkirim") or a
review item has no owner stamp ("Hubungi admin untuk yang perlu ditinjau"). Review items that carry an
owner stamp stay in the queue and do not block it (`apps/pos/src/lib/queueGuard.ts`).

**QA-SYNC-10: reference data pull**

1. In the Backoffice change a product price and add a product. On the tablet, with the cart empty, wait.
2. Offline: sell, reconnect, and check the stock shown on the tablet.

Expected: the tablet picks up the change without a restart (or after **Perbarui data**). Sold stock does not
reappear after reconnect (the server stock sequence prevents a stale pull from restoring units).

**QA-SYNC-11: bad parent**

1. Queue an order that points at a customer not yet created on the server (create the customer offline too).

Expected: both sync in order. A missing parent is retried, not sent to review.

### Negative and edge cases

- Queue 60 items to test chunking (3 batches of 25 at most). Everything arrives once, in order.
- A very slow network (throttle the tablet's connection): items stay queued, no duplicates, no data loss.
- Server error mid-batch (ask the backend dev for a way to induce a 5xx on staging): the items become
  retryable and finish later.
- Corrupt queue rows are moved to a quarantine key, never deleted.

### ERP side effects to verify

- A queued sale creates its ERP outbox row when the server stores it, not when the tablet captured it.
- A duplicate delivery creates no second ERP row.

## 5.4 Stock

### What the system does

- Stock is a ledger. `ledger.Record` (`backend/internal/ledger/ledger.go`) is the single door: every sale,
  refund, void, receipt, adjustment, write-off, count, transfer and stock-in/out writes movements inside the
  caller's transaction, with ids derived from dedupe keys. The balance equals the sum of the movements.
- The "Stok Produk" view, the stock card ("Kartu stok") and the exports read the ledger.
- **Guard D13:** renaming or deleting a variant, deleting a product or deleting a warehouse is refused with 409
  while stock is non-zero.
- **Stok Masuk/Keluar** (stock in/out, under "Inventori"): a document with up to 500 lines, each with a
  direction and a reason code. In reasons: factory delivery, warranty, found, data entry, other. Out reasons:
  damaged, expired, lost, tester or sample, gift or promo, data entry, other. The flow is draft, submit,
  approve (a different person) or reject (needs a note). The person who touched a document cannot approve it;
  the submitter cannot reject it (use cancel). A document may be dated up to 7 days back, but not before the
  outlet's last stock count. The reason code goes to the ERP as the flag `reason:<code>`.
- **Adjustments** need approval (the adjustment request flow in "Persetujuan Stok") only while the inventory
  approval setting is on (`inventory_approval_required`, default off, migration `0072`). Then a direct
  adjustment answers 409 `approval_required`, and every count with a difference also waits for approval.
  With the setting off, an adjustment applies at once. Approve routes have their own rate bucket.
- **Approvers** (adjustments, counts, Stok Masuk/Keluar, store returns): an admin, or a user whose role is
  listed in the approver-roles setting (`receive_approver_roles`, default empty, so admins only) and who
  covers the outlet. Nobody who took part in the document may approve it, admins included
  (`backend/internal/write/inventory_approval.go`).
- **Stock count ("Opname")**: freeze, count, submit with a reason, approve. A completed count applies deltas
  against the frozen or baseline quantity, so later sales are not overwritten (A14).
- **Transfers** (product): create, send, receive, cancel. A concurrency fix (A13) stops two receivers from
  applying the same transfer twice. The POS can receive a transfer (queued item type `transfer_receive`).
- **Permintaan Barang** (requisition) and **Retur ke Gudang** (store return) are requested by an outlet and
  approved by a different person.
- **Stock levels:** the "Stok rendah" and "Stok berlebih" views use the min and max per outlet.
- **Oversell:** a sale that drives stock below zero is accepted and recorded as an exception (A44). The "Stok
  Minus" report tab and the badge in the sidebar show it until it is acknowledged.

### Preconditions

- Two or more outlets and at least one warehouse with stock; two supervisor accounts that both have
  `manage_inventory`; an admin (ask the SA) for approvals that need it.
- Ask the SA what staging has for the approver-roles setting and the inventory approval setting (not
  verified). A supervisor can approve only if `manager` is in the approver roles; otherwise the second
  person must be an admin.
- Note the starting stock of every product you use at every location.

### Test cases

**QA-STK-01: sale and refund movements**

1. Sell 2 of product P at outlet A. Refund 1. Open the stock card of P at A.

Expected: two movements (sale -2, refund +1), each with the order number, in time order, with a running
balance that matches "Stok Produk". The ledger export for the same range sums to the same net.

**QA-STK-02: goods receipt ("Barang Masuk")**

1. Receive 10 units of P into warehouse W through "Barang Masuk" and then into outlet A.

Expected: W rises by 10 (stock card: receipt). A document number is assigned. The ERP outbox row for a
warehouse document stays "ditahan" (held) for the real ERP (warehouse documents are not accepted yet; this is
expected).

**QA-STK-03: Stok Masuk/Keluar, happy path**

1. As supervisor 1 create a document with one "in" line (reason "found") and one "out" line (reason "damaged"),
   a note, and today's date. Submit.
2. As supervisor 2 (an approver, see Preconditions) open "Persetujuan Stok" and approve.

Expected: stock changes only after approval. The stock card shows the movements with the document number and
reason. The ERP outbox has stock documents carrying `reason:<code>` flags.

**QA-STK-04: Stok Masuk/Keluar, rules**

1. Try: approve your own document; reject your own; reject with no note; a line with a reason from the wrong
   direction; 501 lines; a date 8 days back; a date before the outlet's last stock count; a note over 500
   characters; zero lines.

Expected: each is refused with a clear message. No stock changes.

**QA-STK-05: adjustment with approval** (needs the inventory approval setting on; ask the SA)

1. Create an adjustment request (for example -3 on P). Reject one request and approve another. Click approve
   many times fast.

Expected: stock changes only on approval and only once. A burst of approvals is rate limited with 429.

**QA-STK-06: stock count lifecycle**

1. Create a count for outlet A. Count some items with a variance. Make a sale of one counted item after the
   freeze. Submit with a count reason. Have a second person approve.

Expected: deltas are computed against the frozen quantity. The sale made after the freeze is not undone. The
approved count shows in the stock card as a count movement. A completed count cannot be edited again. Reject
and cancel paths leave stock unchanged.

**QA-STK-07: stock count import**

1. Import a CSV count file with a bad row, then a good file. Re-upload the same good file.

Expected: the preview lists errors per row. Apply is all or nothing. A retry does not duplicate.

**QA-STK-08: transfer**

1. Create a transfer from warehouse W to outlet A. Send it. Receive on the POS (or Backoffice). Try to receive
   twice, from two sessions at once.

Expected: stock leaves W on send, arrives at A on receive, once. A second receive is refused. Cancel before
send restores nothing because nothing moved; cancel after send follows the documented rule (record it).

**QA-STK-09: transfer receive offline** (BLOCKED until staging APK)

1. Queue a transfer receive while offline. Reconnect.

Expected: it applies once. A competing receive is parked for review, not retried forever (A03).

**QA-STK-10: requisition and store return**

1. As an outlet user with `request_stock` create a "Permintaan Barang" and send it. As a different manager
   approve it. Do a "Retur ke Gudang" from the outlet.

Expected: the requester cannot approve their own request. Stock moves follow the documents. The ERP row for a
warehouse side stays held.

**QA-STK-11: min and max**

1. Set a par (min) and a max for P at A. Sell down below the min. Stock above max.

Expected: "Stok rendah" and "Stok berlebih" views list P correctly. Changes to par or max need `manage_inventory`.

**QA-STK-12: guard on delete and rename**

1. Try to delete a variant that has stock, rename a linked variant, delete a product with stock, delete a
   warehouse with stock.

Expected: 409 for each. Variants linked to the ERP also lock size and SKU.

**QA-STK-13: oversell exception**

1. Sell more units than are in stock.

Expected: the sale is accepted, stock goes negative, an exception row appears in "Stok Minus" and the badge
in the sidebar. Acknowledge it. A later refund of that sale behaves (check the stock card).

**QA-STK-14: ledger invariant**

1. After a day of tests, compare for three products: "Stok Produk" balance, the stock card running balance,
   and the sum of the ledger export.

Expected: all three agree. Any difference is a high severity bug. Also compare with the ERP document totals
for the same product (see 5.5).

### Negative and edge cases

- Two users approve the same document in the same second: one wins, the other is refused.
- Backdated documents must not change the stock of the days already counted.
- A very large stock count import (several thousand rows) finishes or fails cleanly; it is limited to 50,000
  rows and 16 MiB.

### Offline, sync and ERP side effects to verify

- Every movement that matters to the ERP creates an `erp_outbox` row in the same transaction. Check the
  count of outbox rows against the count of documents you made.
- Warehouse documents stay "ditahan" (held) on the real ERP by design.
