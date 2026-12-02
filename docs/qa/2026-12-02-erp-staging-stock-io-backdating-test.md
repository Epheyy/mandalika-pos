# POS -> staging ERP test: backdated Stok Masuk/Keluar (phase 2)

Date: 2026-12-02 (sent about 02:25 UTC, 09:25 WIB). Owner approval typed in the sending session: "Yes, run staging test".
Status: **PASS. Both backdated documents were `applied` with `occurred_at` in the previous month; net zero on staging.**

## Setup

- Local backend at `prod-hardening` `d9fc5f37` (same code as the released `21d6d41a`, backend `00244-geh`), port 8092,
  fresh database `erp_bd` in the `roletest` Postgres. Two local test admins were made: a seeded creator and an approver
  added through `POST /users`. The database and the scratch credentials were deleted after the test.
- ERP: `https://staging-erp.mandalika.web.id/api/integration/v1`, client `pos_mandalika`. The key was read from
  Secret Manager (`ERP_STAGING_API_KEY`) into the process env only.
- A full catalog pull (read-only) linked the outlets and finished goods. Local BSD (`MANDALIKA AEON BSD`, zone
  `Asia/Jakarta`) was switched active in the throwaway DB. There were no stock counts, so there was no date floor.
- Staging BSD `PP100E-24H` was 0 before sending (left at net zero by the 2026-12-01 test).

## Scenario

Made through the normal API paths, with `inventory_approval_required` left at its default (off):

1. Create `SMK-2026-00001`, **Tanggal transaksi 2026-11-28** (4 days back, previous month): In 2 Kiriman
   pabrik/gudang, Out 2 Rusak.
2. Kirim at 2026-12-02 09:24:13 WIB: status `pending_approval`, `backdated: true`. A past date waits for approval
   even with approval off and a factory line.
3. Approved by the second admin at 09:24:24 WIB. Ledger rows: `receipt +2` (0 -> 2) and `write_off -2` (2 -> 0),
   both `occurred_at` 2026-11-28 09:24:13 WIB (`02:24:13Z`, the Kirim clock time on the chosen date) and
   `recorded_at` 2026-12-02 09:24:24 WIB.
4. Both outbox rows were parked right after approval, then each was released alone and sent with one
   `POST /admin/erp/relay` pass, followed by `GET /outlets/BSD/stock`.

## Results

| # | Wire kind | ref | occurred_at sent | Line (fg, qty, reason, flags) | ERP answer | Staging BSD PP100E-24H |
|---|---|---|---|---|---|---|
| 1 | `receipt` | stock_io / SMK-2026-00001 | `2026-11-28T02:24:13Z` | PP100E-24H +2, `receipt`, `reason:factory_delivery` | 200 `applied` (doc `23c8399a-66f9-57a4-a5f2-519b57dddd3b`) | 2 |
| 2 | `write_off` | stock_io / SMK-2026-00001 | `2026-11-28T02:24:13Z` | PP100E-24H -2, `write_off`, `reason:damaged` | 200 `applied` (doc `9ab01d45-f90b-579c-814d-f29ccde56d1f`) | 0 |

Each relay pass: claimed 1, delivered 1, held 0, dead 0. No 4xx or 5xx answers.

This is also the first time the `reason:<code>` flag (PR #186) was seen accepted by staging.

## Not checked

- Whether the ERP stores and reports the movement on 28 Nov: the integration API has no movements read
  (`GET /outlets/BSD/movements` is 404), so only the acceptance and the balance were seen.
- A document older than the ERP's period close, if the ERP has one: none was refused here.

## Left behind on staging (the ERP has no delete)

Two applied documents at BSD on `PP100E-24H` dated 2026-11-28 (receipt +2, write_off -2), net zero.
