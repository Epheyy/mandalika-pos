# 1. Purpose, scope, how to use this part

**In short:** QA and security protect a point-of-sale system that handles money and stock for three perfume
brands. The system is still pre-launch and holds test data, but it is built to go live. You test on staging,
you write test cases down, you report bugs the right way, and you keep security detail private.

## 1.1 What the system is

Mandalika POS is a template used by three brands (Mandalika, Flamboyan, Performance Perfume). It has four
parts:

| Part | What it is | Where the code is |
|---|---|---|
| POS | Offline-first cashier app on Android tablets (Capacitor), also available as a browser app | `apps/pos`, `packages/sync`, `packages/printer` |
| Backoffice | Web app for managers and admins (sales, stock, users, reports, settings) | `apps/backoffice` |
| Backend | Go service on Cloud Run, Postgres, Redis cache | `backend/` |
| ERP link | Pull of the catalog (finished goods, outlets) from the ERP, and a relay that sends stock documents to it | `backend/internal/integration/erp` |

The POS must keep selling without internet. Sales, refunds, voids, shifts and cash movements are saved in a
queue on the tablet (the "outbox") and sent to the server when the tablet is online again. Most hard bugs
live where the tablet, the server and the ERP meet. That is where your tests should spend most time.

## 1.2 What QA and security are responsible for

- Prove that each critical flow works: sale, payment, refund, void, offline sync, stock, ERP relay, login
  and rights, reports.
- Prove that each release did not break an older flow (regression, chapter 6).
- Try to break the system the way real users would: bad input, wrong roles, a tablet that goes offline at
  the worst moment. Security testing follows the private supplement (ask the SA).
- Report what you find so a developer can reproduce it in minutes (chapter 7).
- Keep security detail out of public places.

You do not fix bugs, deploy, or change data directly. You ask the System Analyst (SA) for those.

## 1.3 Scope of this part

In scope:

- The staging server, staging Backoffice, staging browser POS and the staging Android app.
- The traffic the staging server sends to the shared staging ERP.

Out of scope (never test):

- Production in any form.
- The ERP's own host as a direct target. It belongs to another team. Only traffic that goes through our
  staging server is allowed.
- Cloudflare, Google Cloud, Supabase, Upstash and other platform infrastructure.
- Other teams' systems, and social engineering of colleagues.

The full rules of engagement are in the private supplement (ask the SA).

## 1.4 Rules that govern every test

These are owner decisions (2026-12-21):

1. Testing happens on staging, never on production.
2. Load and security testing happen on staging too, within the rules of the private supplement (ask the SA).
   Agree the size and the time window with the SA first.
3. Pushes to `main`, deploys, direct database writes and settings changes need the SA's go-ahead. You
   do not do these yourself.
4. Ordinary bugs go to the public GitHub repository as issues, with no customer data, credentials or
   security detail. Anything with a security angle goes only to the SA, privately (chapter 7).
5. The SA creates one staging Backoffice account per person, with the least role the tests need, and hands
   the password over privately (chapter 3).
6. Staging holds a copy of production test data with customer phone numbers unmasked. Never export customer
   lists off staging. Blur names and phone numbers in screenshots and bug reports. Make up new customers.
7. There are no PINs, no dark theme, and no permission gate on manual discount. These are owner decisions;
   a missing gate is not a bug.

## 1.5 How the test cases are written

Chapter 5 gives every critical flow in the same shape:

- **What the system does**, in a few lines, with the code path so a developer can find it.
- **Preconditions** you must have before you start.
- **Test cases**, each with an ID (for example `QA-SALE-01`), numbered steps on staging, and the expected
  result. The expected result names the Backoffice screen, report or stock view to check.
- **Negative and edge cases.**
- **Offline, sync and ERP side effects** to verify.

A case marked **BLOCKED** cannot be run yet. As of 2026-12-21 the staging OTA bundle has not been
published and no test tablet has the staging app installed. Cases that need the native app are blocked
until the SA confirms both are in place. The browser POS can run many sale cases, but it skips the native
journal and printing, so it cannot prove offline durability (see chapter 2).

## 1.6 Terms

| Term | Meaning |
|---|---|
| SA | System Analyst. Approves pushes, deploys, DB writes, settings changes. Creates test accounts. |
| Outbox | The durable queue on the tablet. Holds sales, refunds, voids, shift events, cash flows until the server acknowledges them. |
| Tinjauan Sinkron | "Sync review". Backoffice screen for queue items the server refused. A manager decides what to do. |
| Relay | The backend job that sends stock documents (`erp_outbox` rows) to the ERP. |
| Kartu stok | "Stock card". The ledger of every stock movement for one product at one location. |
| Opname | Physical stock count. |
| Shift | One cashier's cash drawer session at an outlet. Sales belong to a shift. |
| Business day | The report day of a sale. It follows the shift opening date in the outlet's own time zone (WIB, WITA or WIT). |
| Coverage | The set of outlets a manager may act on: one outlet, a chosen set, or "Semua Outlet" (all). |
