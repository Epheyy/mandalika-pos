# POS -> staging ERP test: Stok Masuk/Keluar and go-live opening

Date: 2026-12-01 (sent about 10:30 UTC). Owner approval typed in the sending session: "Yes, run staging test".
Status: **all 4 documents PASS (`applied`), net zero on staging; idempotent re-send PASS (`replayed`).**

## Setup

- Local backend at `prod-hardening` `af6d4a04` (code = released `c739b683`), port 8091, fresh database `erp_sio`
  in the `roletest` Postgres. A local test admin was seeded. The database was dropped after the test.
- ERP: `https://staging-erp.mandalika.web.id/api/integration/v1`, client `pos_mandalika`. The key was read from
  Secret Manager (`ERP_STAGING_API_KEY`) into the process env only.
- A full catalog pull (read-only) linked the outlets and 375 finished goods. The local outlet BSD
  (`MANDALIKA AEON BSD`, erp_code `BSD`) was switched active in the throwaway DB.
- Before sending, staging BSD had no `PP100E-24H` (24HOURS 100ml EXTRAIT), so its balance was 0. Other BSD FGs had
  been written by someone else about 15 minutes earlier; this test touches only `PP100E-24H`.
- The scenario was made through the normal API paths: a go-live Stok Opname (counted 2 against 0), then Stok
  Masuk/Keluar `SMK-2026-00001`: In 3 Kiriman pabrik/gudang, Out 1 Rusak, Out 4 Salah input. Approval was off, so
  the document posted on Kirim.
- All 4 outbox rows were parked (`next_attempt_at = 2100-01-01`). Each was then released alone and sent with one
  `POST /admin/erp/relay` pass, followed by `GET /outlets/BSD/stock`.

## Results

| # | Document | Wire kind | ref | Line (fg, qty, before -> after) | ERP answer | Staging BSD PP100E-24H (got = expected) |
|---|---|---|---|---|---|---|
| 1 | go-live count | `opening` | stock_count / (no number) | PP100E-24H +2, 0 -> 2 | 200 `applied` (doc `a8375d52-d25f-56b1-a3a7-e6c58c514a09`) | 2 |
| 2 | SMK-2026-00001 factory delivery | `receipt` | stock_io / SMK-2026-00001 | +3, 2 -> 5 | 200 `applied` (doc `a0008f6c-d8a3-52e6-a8d5-d62e233b4e20`) | 5 |
| 3 | SMK-2026-00001 Rusak | `write_off` | stock_io / SMK-2026-00001 | -1, 1 -> 0 | 200 `applied` (doc `0a5f499f-ff42-5d55-ba18-690a350b61a1`) | 4 |
| 4 | SMK-2026-00001 Salah input (Out) | `adjust` | stock_io / SMK-2026-00001 | -4, 5 -> 1 | 200 `applied` (doc `08043cd8-5d0a-56ba-9879-12313eb8601d`) | 0 |

Every relay pass reported claimed 1, delivered 1, held 0, dead 0. There were no 4xx or 5xx answers. This was the
first `write_off` and the first `opening` the POS has ever sent.

**Re-send:** the `write_off` row was reset to pending with the same document id. The ERP answered 200 `replayed`
with the same movement id, the outbox status became `replayed` (attempts 2), and BSD stayed at 0.

## Observations (not defects)

- **Posting order.** `qty_before`/`qty_after` follow the posting order receipt -> adjust -> write_off (one kind at a
  time inside the posting transaction), not the line order. The ERP uses only `fg_code` and `qty`.
- **Line `reason`.** It carries the ledger kind (`write_off`, `adjust`), not the Stok Masuk/Keluar reason
  (Rusak, Hilang, ...), so the ERP cannot tell damage from loss. If ERP reporting needs that, it is a follow-up:
  send the reason code in the line `reason` or a flag.
- **Opening `ref`.** It has no `number`, because stock counts have none. The ERP accepts this (optional field).

## Left behind on staging (the ERP has no delete)

Four applied documents at BSD on `PP100E-24H` (opening +2, receipt +3, write_off -1, adjust -4), net zero, plus
the one replayed presentation.
