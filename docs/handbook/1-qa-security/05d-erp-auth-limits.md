# 5.5 and 5.6 ERP, auth and permissions (5.7 to 5.9 are private)

**In short:** the ERP link has two halves (catalog pull in, stock documents out) and a simple state machine
you can watch in the Backoffice. Auth is token based with instant rights revocation. Test each one on staging.
Sections 5.7 to 5.9 (rate limits, CORS, client IP) are in the private supplement.

## 5.5 ERP relay and catalog pull

### What the system does

**Stock documents out (relay).** Every stock movement that matters to the ERP queues one row in `erp_outbox` in
the same transaction (`ledger.Record`). The relay (`backend/internal/integration/erp`) sends due rows to the
ERP (`POST /api/integration/v1/stock-documents`). A POS write never waits for the ERP. The contract is
`docs/integration/stock-documents.v1.yaml`; the runbook is `docs/runbooks/erp-relay.md`.

- Triggers: Cloud Scheduler every 2 minutes on staging (`erp-relay-staging`), the admin button **"Kirim
  sekarang"** on "Integrasi ERP", or the CLI. One run claims at most 50 documents and stops after 20 seconds.
  Concurrent runs are safe (`FOR UPDATE SKIP LOCKED`).
- States (labels in the Backoffice):

| State | Backoffice label | Meaning | What to do |
|---|---|---|---|
| `pending` | Menunggu | Due, or waiting for its next try | Nothing |
| `held` | **Ditahan** | A variant or outlet has no ERP mapping, or the ERP answered 422 about the location only (outlet unknown to the ERP). Re-checked every 5 minutes, no attempt counted | Fix the mapping or the ERP outlet setup; the row then flows |
| `sending` | Mengirim | Claimed by a run for 60 seconds | Nothing |
| `delivered` / `replayed` | **Terkirim** / Diulang (the run summary says "Sudah ada di ERP") | The ERP answered `applied` or `replayed` | Nothing |
| `dead` | **Gagal** | The ERP refused (400, 409, 413, or 422 not about the location) or the attempt limit (10) was reached | Fix the cause, then **"Kirim ulang"** (admin) |

- Retries: 401 or 403 stops the run and leaves rows pending (5 minute back-off, no attempt counted, so a bad
  key cannot dead-letter everything). 429 waits `max(Retry-After, 1 minute)`. 5xx and network errors back off
  `min(2^attempts minutes, 60 minutes)`.
- "Kirim ulang" rebuilds the body only after a 400 or 422 (the ERP wrote nothing). After 409, 5xx or timeout it
  resends the frozen body byte for byte, because the ERP may already hold it.
- ERP rules seen in the joint test (`docs/qa/2026-11-18-erp-staging-joint-test.md`): a sale document has
  negative quantities, a refund has positive ones; `location.code` is the outlet's ERP code; `occurred_at`
  must be within the ERP's accepted window; the document id is the idempotency key. The staging ERP knows
  stock outlets BSD, LWB and MKS (as of that test). A document for an outlet the ERP does not know is
  held, not dead (`backend/internal/integration/erp/classify.go`).
- Warehouse documents are refused by the real ERP this phase, so warehouse mappings stay empty and those rows
  stay "Ditahan" by design.

**Catalog in (pull).** The POS pulls finished goods and outlets from the ERP and keys them on the ERP
`slug`. Staging runs an incremental pull every 15 minutes (`erp-catalog-pull-incremental-staging`); an admin
can trigger a pull (`POST /admin/erp/catalog-pull`) and read run rows (`GET /admin/erp/sync-runs`).
Rules (`docs/runbooks/erp-catalog-sync.md`, mapping v3):

- One ERP finished good is one POS variant. The ERP `code` becomes the SKU. Items flagged "others" (displays,
  testers, packaging) become their own non-sellable products in the category "ERP: bukan untuk dijual".
- A new sellable item joins the product of its fragrance code, or becomes a new product that is **not sellable
  until it is priced**. A variant whose resolved price is 0 never reaches a tablet.
- ERP status DISCONTINUE or a deleted flag switches the variant off (never deletes it). The pull never
  overwrites a POS-owned name, price, category, image or outlet name.
- A missing item in a full run is switched off, at most the larger of 5 items or 20 percent per run; more is
  refused and reported.
- A new ERP outlet is created switched off with "setup pending". Outlets are never switched off by reconcile.
- One run at a time; a second call answers `skipped_locked`.
- Outlet push from the POS to the ERP is **off**.

**Runbook.** `docs/runbooks/erp-catalog-sync.md` was fixed on 2026-12-21 (PR #233): it now names the Supabase
secret, and its full-pull CLI step tells you to use the key secret the live service maps. A full pull still writes
the target database, so it needs the System Analyst's go-ahead.

### Preconditions

- Test at a staging outlet that the ERP knows (BSD, LWB or MKS).
- An admin (the SA) for "Kirim sekarang", "Kirim ulang" and the pull trigger.
- Never resend an outbox row created before the staging copy date (chapter 2.3).

### Test cases

**QA-ERP-01: sale reaches the ERP**

1. Make a cash sale of one mapped item at an ERP-known outlet. Note the order number.
2. Open "Integrasi ERP". Find the row. Wait up to 2 minutes, or ask the SA to press "Kirim sekarang".

Expected: the row goes Menunggu to **Terkirim**. The detail shows the document id, outlet code, item code, a
negative quantity, the unit price and the tender. No error body.

**QA-ERP-02: refund and void documents**

1. Refund the sale (full), and void another sale.

Expected: two documents with positive quantities and the original sale's movement referenced. The refund
carries one tender in its payout method for minus the refund amount; the void has reference type void and
the sale's tenders negated. Both **Terkirim**. ERP stock for the item returns to its start.

**QA-ERP-03: held, then released**

1. Sell a variant that has no ERP mapping (create a new variant in "Produk" with no ERP link).

Expected: the row is **Ditahan**, and the page shows the reason. It stays held (not dead) and does not consume
attempts. After the SA links the variant (or the pull does), it sends.

**QA-ERP-04: idempotent replay**

1. Ask the SA to resend one document you created today ("Kirim ulang" on a delivered row you made).

Expected: the ERP answers replayed (status "Diulang"); no double count in the ERP. Only do this for rows
you created after the copy date.

**QA-ERP-05: dead letter handling** (needs the SA to arrange a refusal)

1. Create a document the ERP refuses with 400, 409 or a 422 that is not about the location (ask the SA how
   to arrange one). An outlet code unknown to the ERP is not a dead-letter case: that row is held
   ("Ditahan") with the ERP's text as the reason.

Expected: the row ends **Gagal** with the ERP's error text, and the nav badge "N dokumen ERP gagal" shows.
After the cause is fixed, "Kirim ulang" asks for confirmation, and re-sends. A 400 or 422 case rebuilds the
body; a 409 case resends the frozen body.

**QA-ERP-06: relay off or key refused** (read only; covered by Go tests)

1. Read `backend/internal/integration/erp/*_test.go` for the 401, 403, 429 and 5xx cases. Do not try to break
   the shared ERP key.

Expected: tests exist and pass in CI. On staging you may only observe, never force, a 401 or 429.

**QA-ERP-07: catalog pull rules**

1. Ask the SA to trigger an incremental pull and read the run row.
2. In the Backoffice check: a new ERP item has appeared as a non-sellable product until priced; a discontinued
   item is inactive; names and prices you set are unchanged.

Expected: run status completed; no duplicates; the POS tablet shows only priced, active, sellable variants.

**QA-ERP-08: pull while a sale is in flight**

1. Run a pull and a relay at the same time as you sell.

Expected: sales complete; the pull and relay never block the sale (a second run says `skipped_locked`).

**QA-ERP-09: totals tie out**

1. After a day of tests, for three items compare: net units sold minus refunded from "Laporan", the sum of the
   quantities in delivered outbox rows, and the ERP stock for the item (ask the ERP team for read access, or
   check through the ERP screen they allow).

Expected: they agree after the relay has caught up. Mixed production and staging data in the ERP means you must
compare only the change caused by your own documents.

### Negative and edge cases

- Hold the relay: the SA pauses `erp-relay-staging`; keep selling; documents accumulate as Menunggu; resume and
  check they all deliver, in a sensible order, once.
- A sale older than the ERP's window (backdated Stok Masuk/Keluar) is a ERP-side refusal case; see the
  backdating joint test record in `docs/qa/`.
- Send a very long note or reason in a stock document and check the ERP body stays valid.

### ERP side effects to verify (summary)

- One outbox row per document, created with the stock movement.
- Payload is frozen at the first build; retries and rollbacks resend the same bytes.
- ERP errors are stored and shown; no secret appears in an error text.

## 5.6 Auth and permissions

### What the system does

- Sign in: `POST /auth/login` returns an access token (15 minutes) and a refresh token (168 hours)
  (`JWT_ACCESS_TTL_MIN`, `JWT_REFRESH_TTL_HOURS`). Refresh tokens rotate in families
  (`backend/internal/auth/sessions.go`).
- Every private route runs `RequireAuth`: bearer token, rights-version check, active outlet from the token or
  the `X-Outlet-Id` header (chapter 3.4).
- Rights version `pv`: a changed role, permission or outlet bumps it. An old token gets 401 "token revoked".
- Each sign-in attempt is recorded for "Riwayat Login" with an outcome: wrong password, unknown email, rate
  limited, account locked, password changed, server error.

### Test cases

**QA-AUTH-01: sign in and sign out**

1. Sign in on the Backoffice, then on the POS. Sign out.

Expected: success; a wrong password shows a generic message (no hint whether the email exists); the sign-in
appears in "Riwayat Login" with outlet and app; after sign out the refresh token no longer works.

**QA-AUTH-02: refresh rotation**

1. Run `scripts/smoke/smoke-auth.mjs` against staging (admin token from the SA), or call `POST /auth/refresh`
   twice with the same refresh token.

Expected: the first call returns a new pair; the second call with the old token is refused (401). Record
whether the new token still works after that replay (the design revokes the family).

**QA-AUTH-03: tampered and missing tokens**

1. Call a private route with: no header, `Bearer` with garbage, a token with a changed payload, or an expired
   token.

Expected: 401 with "missing bearer token" or "invalid or expired token". Never 200, never 500.

**QA-AUTH-04: rights revocation is immediate**

1. As supervisor, keep a token. The SA removes `view_reports` from that account.
2. Use the old token on `/reports/summary`.

Expected: 401 "token revoked" within seconds (not after 15 minutes). A fresh sign-in is refused or limited
accordingly. The Backoffice signs the user out or shows the refusal.

**QA-AUTH-05: user removed with an open shift**

1. The SA tries to delete a user who has an open shift.

Expected: 409 refusal (`auth.ErrOpenShiftDelete` in `backend/internal/handlers/users.go`; a "nonaktifkan"
state is planned). A deleted user's token stops working.

**QA-AUTH-06: queued work after rights change** (BLOCKED until staging APK)

1. Queue a refund offline as a user who has `process_refund`. Meanwhile the SA removes the permission.
   Reconnect.

Expected: the refund is refused and parked, not applied (events keep their original actor, and permission is
checked on the queued path too).

**QA-AUTH-07: outlet isolation**

1. As a manager of outlet A call with `X-Outlet-Id` set to outlet B; with `?outletId=<B>`; `GET /orders/<order of
   B>`; list endpoints with `outletId=all`.

Expected: 403 "outlet not permitted" for header and query on an uncovered outlet; 404 for another outlet's
order; `outletId=all` is ignored for a manager with limited coverage, so you get your active outlet only
(it never widens; `scope()` in `backend/internal/handlers/handlers.go`). For an admin, a header with a
non-UUID (including `all`) is 400.

**QA-AUTH-08: role matrix**

1. With a cashier, a supervisor and an analyst token, call a sample of admin and permission routes: `/users`,
   `/custom-roles`, `/error-logs`, `/admin/erp/*`, `/products` (POST), `/outlets` (PUT), `/settings/*`,
   `/inventory/*`, `/stock-counts` (POST), `/ota/publish`.

Expected: admin routes 403 for non-admins; permission routes open only to holders; the cashier is refused on
every gated route. Update `docs/qa/2026-11-10-role-test-local.md` style results in your own notes.

**QA-AUTH-09: manage_outlets scope**

1. As a manager of outlet A with `manage_outlets`, `PUT /outlets/<B>`.

Expected: 403. (The older finding that this returned 200 is fixed in code; retest to confirm on staging.)

**QA-AUTH-10: cashier in the Backoffice**

1. Sign in to the Backoffice with the cashier account.

Expected: refused with a message. (The wording was English in an older test; note any copy issue as low.)

**QA-AUTH-11: password reset by admin**

1. The SA resets a QA account's password. Use the old refresh token.

Expected: all sessions of that user end; the old password stops working.

**QA-AUTH-12: customer and order id guessing (IDOR)**

1. As a cashier at outlet A, request customers, orders, shifts and stock counts by id from outlet B.

Expected: 404 or 403, never data.

### Negative and edge cases

- Unknown JSON fields are refused with 400 only on the strict routes (sign-in, refresh, logout, users,
  imports, receipt links, oversell acknowledge and a few settings). Most writes, `POST /orders` included,
  ignore them. A server-owned field sent by a client must change nothing.
- Very long strings and special characters (quotes, emoji) in names, notes and references are stored and
  shown correctly.
- Unusual input in a search box returns normal results or nothing, never a 500.

## 5.7 to 5.9 Rate limits, CORS and client IP

Private supplement (ask the SA): rate limit, CORS and client-IP test cases.
