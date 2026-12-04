# Ringkasan summary speed (`GET /reports/summary`, 2026-12-04)

Local stack only: roletest Postgres 16 on :5433 (Docker, 128 MB shared_buffers, 4 MB work_mem, 2 parallel workers per
Gather, 64 MB /dev/shm), database `mandalika_load` (load-test copy at migration 0113: 1,040,907 orders 2025-11-11..2026-11-10,
30 outlets, 2.6M order lines, 50,073 refunded sales, about 4.5x the real MOKA volume, every sale paid in cash, no partially
refunded sales). The host is shared and its disk cache is small, so single runs swing by 2x; every number below is a median
of alternating old/new runs in one process. Nothing ran against run.app or pages.dev.

## Where the time went (full year, Semua Outlet, before)

`EXPLAIN (ANALYZE, BUFFERS)` of the old statement, 27.1 s:

| Part | Time | Why |
|---|---|---|
| topProducts (`prod`) | 13.4 s | The materialised sale set `sb` was estimated at 5k rows for 990k, so the join with `order_items` ran as 990,834 index probes, then an external sort of 2.5M lines (187 MB on disk). The correlated refund-units subquery also kept it off parallel workers. |
| JIT compile | 4.9 s | The statement costs far above `jit_above_cost`; 255 functions compiled. JIT is on in this container; the live database's setting was not checked, so this part of the gain may not apply there. |
| byPaymentMethod (`sbl` -> `pay`) | 5.8 s | A per-(order, method) aggregate of 1.04M groups, spilled to disk (95 MB). |
| sale set `sb` | 2.2 s (+ JIT) | One scan plus a second scan of `orders` for the refund semi-join, 1.04M rows materialised. |

The request deadline is 25 s, hence the 503.

## Plan and what was applied

1. **JIT off and a custom plan for this statement** (`searchPreludeSQL` in one batch, the pattern the order list and stock
   health use). Pure win; it also stops pgx's cached statement drifting to a generic plan after five runs.
2. **topProducts in two pre-aggregated parts:** lines of completed sales (nearly all) aggregate by product without the refund
   items; lines of partially refunded sales keep `rq` = every refund item of the line (any refund day). Without a method filter
   the completed part reads `orders` under the sale filter directly, so the big join runs on parallel workers; the few
   part-refunded sales come from the materialised sale set (no extra scan of `orders`). Numeric sums are exact, so adding
   the two parts equals one sum over all lines.
3. **Sale side without a method filter (or under `split`):** a lean materialised sale set `so` (five columns, no refund join);
   daily sums from `so` with the sale set's refunds netted per sale day (agg is the sum of the days); the by-method maps from
   per-(method, rid) sums, rid = the order id of a fully refunded sale, NULL otherwise. C6a keeps a per-(order, method) row
   when its order is completed or partially refunded, or when the row nets <> 0, so only refunded sales need their own net; a
   dropped row nets exactly 0, so the condition only decides whether a method key appears.
4. **Under a method filter (D-66):** structure unchanged; it gets 1 and 2 (still reading its per-order `sb`).

Tried and dropped: reading `orders` directly in every part (all parallel). It was faster on paper, but each parallel hash keeps
its shared memory until the statement ends, and two big ones over a year overflowed Docker's 64 MB /dev/shm
(`could not resize shared memory segment`). The statement now has one big parallel hash (topProducts). Splitting the summary
into concurrent statements was ruled out (separate snapshots could disagree).

## Same output

`backend/internal/read` local harness (not committed): the old statement frozen as it was, run beside the new one for 16 filter
shapes (full year, unbounded, month, one day one outlet, status completed / refunded / partially_refunded, cash, qris, split,
legacy instants, q by cashier and by order number, quarter one outlet). Compared byte-for-byte as SQL JSON and after decoding into
`api.ReportSummary` and re-encoding (the HTTP body).

| Data | Result |
|---|---|
| load data as is | 16/16 identical (raw SQL JSON too) |
| inside a rolled-back transaction: a third of the refunded sales turned partially refunded (half the amount, a third of their refund items dropped, a third reduced by one unit), a fifth of those with a second refund of Rp 1.000 paid in QRIS three days later, then ANALYZE | 16/16 identical (raw SQL JSON too) |

Postgres gates (`python scripts/ci/postgres_gate.py --only a27,sp,rl,vd,xo,cr,bn,bd,au --go-runner docker`): all nine pass,
A27 (with the refund-date, Jam Ramai and Bandingkan Periode parity subtests) and SP (subtest 13 compares the summary with the
older statement on split, refunded, cancelled, partially refunded and tenderless fixtures) included; A27, SP and RL re-run on the
final version. The 16-shape comparison above was also re-run on the final version, plain and with partially refunded sales. Opus review of the SQL: no input found where a value
or a map key differs; its comment fixes are applied.

**Not changed, for the owner:** topProducts orders by revenue only, with no tie-break, before and after this change. Two products
with the same revenue at places 10 and 11 (or tied inside the top 10) come back in an arbitrary order, and which one makes the
list can differ between runs. Adding `product_id` (or the name) as a tie-break would make it stable; it was left out because it
changes output where ties exist.

## Speed

Statement only (harness, old with this container's default `jit = on`, new with its prelude), alternating old/new rounds,
min / median / max. Final version:

| Range, scope | Before | After |
|---|---|---|
| 366 days, Semua Outlet | 18.4 / 19.5 / 19.9 s | 5.0 / 5.2 / 10.5 s |
| 366 days, Semua Outlet, status refunded | 1.45 / 1.49 / 1.55 s | 1.19 / 1.19 / 1.21 s |
| 366 days, Semua Outlet, Split-Payment (matches no sale here) | 0.79 / 0.85 / 1.24 s | 1.15 / 1.24 / 1.33 s **(slower)** |
| with partially refunded sales: 366 days, status partially_refunded | 1.53 / 1.54 / 1.78 s | 1.10 / 1.11 / 1.14 s |
| with partially refunded sales: 366 days, Split-Payment | 0.76 / 0.81 / 1.01 s | 1.12 / 1.16 / 1.20 s **(slower)** |

The Split-Payment rows are the cost of the parallel product join: when the sale set is (nearly) empty but the filter cannot use
an index, the completed-sales part still scans `orders` once more than before (about +0.35 s here). Any filter that matches many
sales gains far more.

Measured on the version just before the part-refunded branch moved to the sale set (that change only removes a scan):

| Range, scope | Before | After |
|---|---|---|
| no dates, Semua Outlet | 24.0 / 27.6 / 31.6 s | 4.6 / 8.1 / 11.7 s |
| October, Semua Outlet | 2.9 / 3.3 / 4.5 s | 1.8 / 2.6 / 2.7 s |
| 366 days, Load Outlet 01 | 2.2 / 2.7 / 3.6 s | 1.4 / 1.7 / 1.7 s |
| one day, Load Outlet 01 | 9 / 11 / 48 ms | 10 / 10 / 10 ms |
| October, Load Outlet 01, cash | 0.91 / 0.97 / 2.5 s | 0.73 / 0.85 / 1.4 s |
| 366 days, Semua Outlet, cash (method filter) | 38.0 / 46.1 / 50.3 s | 34.4 / 41.0 / 43.7 s |
| with partially refunded sales: 366 days, cash | 24.6 / 25.6 / 103.4 s | 20.2 / 21.3 / 26.9 s |
| with partially refunded sales: October, qris | 0.73 / 3.46 / 4.43 s | 0.80 / 0.83 / 0.84 s |
| with partially refunded sales: October, Load Outlet 01, cash | 0.70 / 0.71 / 1.21 s | 0.53 / 0.69 / 0.91 s |

Single EXPLAIN runs of the new full-year statement: topProducts 2.4 s (on parallel workers), the sale side 3-5 s, refunds and
daily under 1 s; peak /dev/shm about 37 MB.

Through the API (old = `origin/prod-hardening`, new = this branch, both on localhost against `mandalika_load`, three
alternating rounds, every call `X-Cache: MISS` through a unique no-op query value, admin "Semua Outlet" unless noted; the bodies
of the 200 responses were identical):

| Request | Before | After |
|---|---|---|
| 366 days, Semua Outlet | 25.0 s **503** / 24.9 s / 19.9 s | 7.9 / 6.7 / 5.1 s |
| October, Semua Outlet | 2.25 / 1.86 / 1.84 s | 1.29 / 1.24 / 1.30 s |
| 366 days, Load Outlet 01 | 2.47 / 1.66 / 1.55 s | 1.47 / 1.36 / 1.24 s |
| one day, Load Outlet 01 | 0.19 / 0.01 / 0.01 s | 0.01 / 0.02 / 0.01 s |
| 366 days, Semua Outlet, cash | 24.5 s / **503** / **503** | **503** / **503** / **503** |

(API runs were on the version before the part-refunded branch moved to the sale set.) By the volume ratio, a full year of
Semua Outlet should take about 1.5-2 s at today's real volume.

A localhost-only test admin with a generated password was created for this run and deleted afterwards (with its login events
and refresh tokens).

## Left as it is (follow-ups)

- **A payment-method filter over a long range is still slow** (366 days, Semua Outlet, cash: about 41 s here, so still a 503
  at this volume; about 9 s at today's real volume by the same ratio). That path (D-66) still builds a per-(order, method)
  set and regroups it per order (two 1M-group aggregates that spill at 4 MB work_mem) and reads products from that per-order
  set, which the planner estimates at a few hundred rows. Rebuilding it the way the unfiltered path was rebuilt is its own
  change: per-day sums of the method's lines and refunds, order counts from a "has a line in the method" test, and the maps
  from the same per-(method, rid) sums restricted to the method.
- **No index needed:** an early version scanned `orders` for partially refunded sales on every call (no index on status); the
  final version reads them from the materialised sale set, so the partial index considered at the start is not proposed.
