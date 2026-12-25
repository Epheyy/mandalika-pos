# 5. Test scenarios for the critical flows

**In short:** every critical flow is written as test cases with an ID. Each case says what to do on staging
and what you must see in the apps, Backoffice, reports and stock. Chapter 5 is split in five files: 5.1
sales and payments (this file), 5.2 refunds and voids, 5.3 offline sync, 5.4 stock, 5.5 ERP, 5.6 auth
(5.7 to 5.9 are private), 5.10 to 5.12 OTA, APK and reports.

## 5.0 How to read the test cases

- **Run on staging.** Use the staging browser POS for sale logic, and the staging APK for anything that
  needs offline durability, printing or updates.
- **BLOCKED** means the case needs the staging APK on a tablet or the staging OTA bundle. As of 2026-12-21
  neither exists. Do not report a BLOCKED case as passed or failed.
- "Ask the SA" means the step needs admin access or a change you may not make yourself.
- Use made-up customers. Do not use real names or phone numbers from the copied data.
- Amounts are Indonesian rupiah, whole numbers in practice. The payment tolerance is Rp1.
- Write the order number of every test sale in your notes. You need it to cross-check reports, stock and ERP.
- After each flow, check the **three places**: the Backoffice order or report, the stock card
  ("Inventori" > "Stok Produk" or the stock card of the variant), and the "Integrasi ERP" outbox.

Common preconditions for all POS cases:

1. A QA cashier account (profile Sales) bound to a staging outlet that has stock for the products you sell.
2. A shift open on that outlet ("Buka Shift" with an opening cash amount) unless the case says otherwise.
3. At least two sellable products with a price and stock. Note the stock before you start.
4. The payment methods you need exist and are on (Backoffice "Pengaturan" > "Transaksi", payment methods card).

## 5.1 Sales and payments

### What the system does

- An online sale is `POST /orders` (`backend/internal/service/order.go`). The server re-prices the cart, applies
  promotions, judges the payment, writes the order, its lines, its payment lines (`order_tenders`), the stock
  movements and the ERP outbox row in one transaction.
- An offline sale is queued in the tablet outbox and arrives through `POST /sync/batch`
  (`backend/internal/sync/`). The server judges it the same way, but never refuses a short payment: it
  accepts and flags it.
- Payment judging (`backend/internal/service/tender.go`, `tender_split.go`): the tolerance is Rp1. A single
  cash line shorter than the total is **refused online** (HTTP 422) and **accepted with a flag**
  (`cash_short`) from the queue. A non-cash line that differs from the total by more than Rp1 is accepted
  and flagged (`noncash_amount_mismatch`). A split sale has at most 4 payment lines (each reference at most
  64 characters), and only one cash line online (a second cash line online is refused with 422; in a queued
  sale the cash lines are merged and flagged `tender_cash_merged`). In a split sale, money that does not
  cover the total is refused online (422) and flagged `tender_short` from the queue; non-cash lines that
  together exceed the total are flagged `noncash_overpay`.
- "Split-Payment" is offered on the tablet only when the setting is on in "Pengaturan" > "Transaksi".
- The Backoffice shows tender warnings with these labels (`apps/backoffice/src/lib/splitPayment.ts`):
  "Tunai kurang dari total" (`cash_short`), "Nominal non-tunai beda dari total" (`noncash_amount_mismatch`),
  "Uang yang diterima kurang dari total" (`tender_short`), "Pembayaran non-tunai melebihi total"
  (`noncash_overpay`), "Beberapa baris tunai digabung jadi satu" (`tender_cash_merged`).

### Test cases

**QA-SALE-01: cash sale, exact amount**

1. Add one product, quantity 1, to the cart. Tap **Bayar**.
2. Choose cash, enter exactly the total. Confirm.

Expected: the sale completes and a receipt number appears. In "Laporan" > "Transaksi" the order shows the
right total, cash method and your outlet. Stock of the variant drops by 1 (stock card shows a sale movement
with that order number). The shift's expected cash rises by the total. An ERP outbox row of kind sale exists
in "Integrasi ERP".

**QA-SALE-02: cash sale with change**

1. Sell a product. At payment enter a cash amount larger than the total (for example Rp 100.000 for a
   Rp 85.000 sale).

Expected: the screen shows the change due. The order stores the amount received and the change. The shift
cash rises by the total (not by the amount received).

**QA-SALE-03: non-cash sale**

1. Sell a product and pay with a non-cash method (card, transfer or QRIS, whichever is on). Enter a
   reference if the screen asks.

Expected: the order shows that method and reference. The shift summary counts it as non-cash, not as drawer
cash. The ERP document carries the tender.

**QA-SALE-04: split payment, cash plus non-cash**

1. Make sure "Split-Payment" is on (ask the SA if it is off).
2. Sell items worth Rp 200.000. Choose split. Add a QRIS line of Rp 120.000 and a cash line of Rp 100.000.

Expected: the order shows the split method with both lines; applied amounts sum to the total; change is Rp
20.000 on the cash line. "Laporan" shows the order once, not twice.

**QA-SALE-05: split payment limits**

1. In split mode try to add a fifth payment line.
2. Add a method reference longer than 64 characters.
3. Try two cash lines.

Expected: the tablet blocks the fifth line, the long reference and the second cash line. Over the API
(`POST /orders`) five tender lines or a reference over 64 characters get 400; two cash lines get 422 "Hanya
boleh satu pembayaran tunai per transaksi, gabungkan menjadi satu baris tunai". No order is written.

**QA-SALE-06: cash shortfall**

1. On the tablet, try to pay a Rp 85.000 total with cash of Rp 50.000.
2. Using the API with your token, post an online order with a cash payment smaller than the total.

Expected: the tablet does not let you finish. The API answers 422 with a message that starts "Uang tunai yang
diterima kurang dari total pembayaran" (followed by the amounts), and no order exists.

**QA-SALE-07: non-cash mismatch and overpay**

1. Via the API, post an online sale paid by a non-cash method with an amount more than Rp1 away from the
   total.

Expected: the sale is accepted and flagged `noncash_amount_mismatch` ("Nominal non-tunai beda dari total")
rather than refused. Check the flag shows in the order detail. This is the documented behaviour; if the team decides otherwise it is a policy change,
not a bug.

**QA-SALE-08: percentage and fixed promotions**

1. Ask the SA to create two promotions in "Promosi" for one product: 10 percent off, and Rp 5.000 off.
2. Sell the product on the tablet.

Expected: the cart shows the discount and the correct total. After the sale the order shows the promotion
breakdown. "Laporan" > "Hadiah Promo" and the order agree with the cart. A promotion outside its dates or
for another outlet does not apply. A promotion limited to sizes ("Varian Spesifik") discounts only those sizes,
and a fixed amount never exceeds what those lines cost.

**QA-SALE-09: buy-X-get-Y, tiered and bundle promotions**

1. With the SA, create a buy-two-get-one promotion, a tiered discount (more units, bigger discount) and a
   bundle in "Produk" > "Bundle".
2. Sell the matching items.

Expected: the tablet price equals the server price (they use the same rules; any difference is a bug).
Stock drops for every unit including the free one. A bundle consumes the stock of its component variants. A gift line does not count as a bought unit for
buy-one-get-one or for a buy-X-get-Y on the same products. Gift and bundle promotions use the outlet's own
price where it has one.

**QA-SALE-10: stacking and discount codes**

1. Apply a discount code in the promotion panel ("Masukkan kode…"). Try a valid code, an expired code, a
   code over its per-customer cap, and a code assigned to another customer.
2. Combine a code with an automatic promotion that is allowed to stack, and with one that is not.

Expected: valid codes apply once; invalid ones show a clear message and change nothing; combinations follow
the promotion's stacking rule. "Laporan" > "Kode Diskon" counts the redemption.

**QA-SALE-11: customer, points and loyalty**

1. Create a made-up customer on the tablet. Sell with the customer attached.
2. Sell again and redeem points if the loyalty setting allows.

Expected: points are earned on the first sale and spent on the second; the second sale total falls by the
points value. Redemption never gives money credit for zero points. While the tablet is offline the checkout shows
"Butuh internet" (needs internet) beside points redemption; check that redemption is not possible then.

**QA-SALE-12: guest sale**

1. Sell with no customer attached.

Expected: the sale completes. Guest sales are allowed.

**QA-SALE-13: shift lifecycle and cash**

1. Open a shift with a counted opening cash. Make one cash sale and one non-cash sale. Use "Kas masuk/keluar"
   to add and take out cash with a reason.
2. Close the shift with a counted amount that differs from the expected amount.

Expected: the shift recap shows expected cash = opening + cash sales + cash in - cash out - cash refunds,
the counted amount, and the difference. "Laporan" > "Shift" lists the shift with the same numbers. A shift
cannot be closed twice. A second device cannot open a second shift for the same cashier and outlet while one
is open (it is refused or the existing shift is reused; record which).

**QA-SALE-14: no shift, no sale**

1. Sign in without opening a shift. Try to sell and try to refund.

Expected: selling is blocked until a shift is open (record the exact message); the refund path says "Buka
shift dulu" (open a shift first).

**QA-SALE-15: double submit and idempotency**

1. On the tablet, double-tap **Bayar** quickly. Separately, replay the same `POST /orders` body with the same
   `Idempotency-Key` twice through the API.

Expected: exactly one order exists. The replay returns the first order and writes nothing new (check stock
fell once, and one ERP outbox row exists). A `POST /orders` without the header gets 400 "Idempotency-Key
header required".

**QA-SALE-16: receipt link and rating page**

1. After a sale, create the WhatsApp receipt link. Open the public link `/r/<token>` in a private window.
2. Submit a rating, with and without problem tags at 1 to 3 stars.

Expected: the page shows the receipt (no script on the page) and accepts one rating. A bad token shows
"Tautan tidak berlaku" (404). Repeated rating posts from one address are rate limited (429, as HTML).
"Laporan" > "Performa Sales" shows the rating. Use a made-up customer; the sample phone number must be fake.

**QA-SALE-17: input abuse on the sale**

1. Through the API, post an order with: a negative quantity, quantity 0, a price field that differs from the
   catalog price, a non-existent product, a very large quantity, an unknown JSON field, an empty cart.

Expected: a bad quantity, unknown product or empty cart is refused with 400 or 422 and no order or stock
movement is written. An unknown JSON field is ignored, not refused: `POST /orders` decodes its body loosely
(`decodeWrite` in `backend/internal/handlers/writes.go`), so check only that it changes nothing. A differing
price field is either refused or accepted at the **server's**
catalog price, never at the client's (the server recomputes all money). (The audit backlog item about malformed financial bodies is marked fixed;
treat any accepted zero or default value as a high severity bug.)

### Negative and edge cases to add

- Sell the last unit, then try to sell it again from a second tablet: stock goes negative and the sale is
  recorded with an oversell exception ("Stok Minus" tab). That is the documented behaviour (A44). Check the
  exception shows and can be acknowledged.
- Sell a variant that was deactivated by the ERP pull; it must not appear on the tablet after the next pull.
- Sell near midnight on an outlet in WITA or WIT: the sale's business day follows the shift opening date and
  the outlet time zone, not the server's.

### Offline, sync and ERP side effects to verify

- Every sale creates one ERP outbox row of kind sale. Its status moves from "Menunggu" to "Terkirim" within a
  few minutes (the relay runs every 2 minutes). Variants without an ERP mapping give "Ditahan" (held).
- The ERP rule is: a sale has negative quantity lines. A refund has positive quantity lines.
- A queued (offline) sale must produce exactly the same order and ERP document as an online one. Compare
  them for the same cart (see `QA-SYNC-01`).
