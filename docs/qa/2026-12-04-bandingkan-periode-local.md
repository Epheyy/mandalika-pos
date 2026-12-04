# Bandingkan Periode: local check, parity and speed (2026-12-04)

Local stack only: roletest Postgres on :5433, database `mandalika_load` (load-test copy at migration 0113,
1,040,907 orders 2025-11-11..2026-11-10, 30 outlets, ~4.5x the real MOKA volume, no partially refunded sales),
backend :8080 and Backoffice :5174 from branch `feat/bandingkan-periode`. Two localhost-only test accounts (one
admin, one single-outlet Manajer on "Load Outlet 01") with a generated password were created for the run and
deleted afterwards. Nothing ran against run.app or pages.dev.

## Parity with Ringkasan

`GET /reports/period-compare` against `GET /reports/summary` (`netSales`, `totalOrders`) for the same range and
scope. Every pair was equal, before and after the speed tuning:

| Scope | Periode A | Periode B | Result |
|---|---|---|---|
| Semua Outlet | 2026-10-01..10-31 | 2026-09-01..09-30 | A and B equal; outlet rows add up to the total |
| Semua Outlet | 2026-11-01..11-10 | 2026-10-01..10-10 | A and B equal |
| Load Outlet 01 | 2026-10-01..10-31 | 2026-09-01..09-30 | A and B equal |
| Load Outlet 01 | 2026-06-15 | 2026-05-15 | A and B equal |

The single-outlet Manajer, with no outlet in the request, gets their own outlet's figures (equal to their own
summary) and a 403 when naming another outlet's id. Performa Sales for October shows 80,642 transactions and
Rp 84.553.900.000, the same as Bandingkan Periode's Periode A.

## Speed

The first version took ~10 s for one full year of Semua Outlet and ~21 s for full year against full year (the
request deadline is 25 s). EXPLAIN showed the product part dominating: a correlated refund-units subquery kept it
off parallel workers and a CTE misestimate forced a 2.5M-row sort. The tuned SQL reads `orders` directly,
pre-aggregates refunded units only for lines of partially refunded sales in the period, and the handler reads A and
B at the same time. Its output was byte-identical to the original SQL on the load data (full year all outlets, one
day one outlet), and the Postgres parity tests (partially refunded sales with refund items, refund-only window,
cross-outlet refunds) pass.

Through the API, warm runs (min / median / max), host shared with other work:

| Request | Before | After |
|---|---|---|
| 366 d Semua Outlet, B empty | 10.4-11.3 s | 5.4 / 6.1 / 6.5 s |
| 366 d Semua Outlet, B = 366 d | 20.8-21.2 s | 8.8 / 9.3 / 11.5 s |
| Oct vs Sep, Semua Outlet | 1.6 s | 0.65 / 0.67 / 0.70 s |
| Load Outlet 01, 1 day vs 1 day | - | 9 / 13 / 17 ms |
| Load Outlet 01, Oct vs Sep | - | 65 / 85 / 100 ms |

Full-year Semua Outlet comparisons stay above the plan's 2 s target at this volume (estimated ~1.5-2.5 s at
today's real volume). For reference on the same database: Jam Ramai 366 d 4-6.5 s, Performa Sales 366 d 3.7-5.4 s,
and Ringkasan's 366-day summary returned 503.

## Side by side (1440x900, A = Oct 2026, B = Sep 2026)

- `docs/plans/2026-12-03-bandingkan-periode/bandingkan-periode@1440x900.png` (admin, Semua Outlet)
- `docs/plans/2026-12-03-bandingkan-periode/bandingkan-periode-manajer@1440x900.png` (single-outlet Manajer: no Per outlet card)
- `docs/plans/2026-12-03-bandingkan-periode/jam-ramai@1440x900.png`
- `docs/plans/2026-12-03-bandingkan-periode/performa-sales@1440x900.png`

Same hub filter card, select and date controls, card tiles and type scale as Jam Ramai and Performa Sales.
Not part of this branch: the Performa Sales "Pendapatan" tile clips a long Rupiah amount at 1440 px (seen in the
shot), and a reviewer noted that Performa Sales labels a single-outlet Manajer "Semua Outlet" from the raw outlet
choice (not checked here).
