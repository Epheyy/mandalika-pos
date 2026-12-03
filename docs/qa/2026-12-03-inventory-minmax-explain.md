# Inventory min/max: Stok rendah and Stok berlebih on the load-test data (2026-12-03)

Statements measured: `Repo.StockLevels` (`backend/internal/read/stock_levels.go`), the code behind
`GET /inventory/stock-levels` and its `/export` (the export is the same read with no limit). Per call it runs, in one
`REPEATABLE READ READ ONLY` transaction, the `StockHealth` statement (stock, in transit, sales, refunds; probes skipped) and the
three level inputs (settings, PAR/Maks, Diminta). The SQL and arguments were captured from the real calls (a pgx query/batch
tracer around the real repo method, FINAL code at commit 65ba30e0), then run as `EXPLAIN (ANALYZE, BUFFERS)` with the same
arguments, `jit` off, `plan_cache_mode = force_custom_plan`. Nothing was rewritten by hand. Two columns below were measured under different
settings: the hand `EXPLAIN` runs used `max_parallel_workers_per_gather = 0`; the wall times are the real Go call, whose session prelude
sets only `jit` and `plan_cache_mode` (`read/order_search.go`), so they ran at the server's default `max_parallel_workers_per_gather`.

## Data

`mandalika_load` (see `loadtest/README.md`), migrated to 0113, with `loadtest/sql/02_stock_ledger.sql` and `loadtest/sql/03_min_max.sql`:
30 outlets, 375 variants, 11,250 outlet stock rows, 2,661,837 `stock_movements` (2,602,212 sales), 200 in-transit transfers.
"Now" is the newest order, `2026-11-11 09:09:45Z`, passed as the `now` argument. About 4.5x the real MOKA volume.
Postgres 16 in the `roletest` container, `shared_buffers` 128MB (the 743 MB ledger does not fit). Result sizes: low 651 rows
over 30 outlets, over 481 rows. Busiest outlet `cc61f0d9-d04a-35f6-1687-e54ce1fc1f5a`. Search term `Parfum Uji 01`.

## Timings

Wall = the real `StockLevels` call in Go including scan, sort and paging, on one pooled connection, default parallel workers.
Warm = runs 2-4 of four consecutive calls (min-max), run set 1. The EXPLAIN column is the main statement's `Execution Time` of a
**single** `EXPLAIN (ANALYZE, BUFFERS)` run (not a min or median of several), parallel workers 0 (the level inputs add about 10 ms together);
expect a few tens of ms of run-to-run noise, more on the search rows (360-667 ms wall in one set).

| Case (page 1 of 50) | Target | Warm wall | EXPLAIN main statement | Result |
|---|---|---|---|---|
| low, all outlets | <= 1,000 ms | 599-619 ms | 618 ms | ok |
| low, all outlets, search | <= 1,000 ms | 360-667 ms | 359 ms | ok |
| low, busiest outlet | <= 1,000 ms | 85-90 ms | 77 ms | ok |
| low export (all outlets, 651 rows, no limit) | none | 594-615 ms | 849 ms | |
| over, all outlets | <= 1,000 ms | 461-464 ms | 502 ms | ok |
| over, all outlets, search | <= 1,000 ms | 307-311 ms | 285 ms | ok |
| over, busiest outlet | <= 1,000 ms | 81-83 ms | 80 ms | ok |
| over export (all outlets, 481 rows, no limit) | none | 455-464 ms | 491 ms | |

Cold (labelled): the first call right after `docker compose up` recreated the container (empty shared_buffers; the OS cache was
not necessarily empty), **low, all outlets, page 1: 5,539 ms**. The same call warm, run set 2 (four calls right after the cold one):
587-628 ms; this is a second run set, so it differs a little from the 599-619 ms of run set 1 in the table (same call, same data).
Right after the cold call the other cases were already warm (over all outlets 459 ms, low export 722 ms, low busiest outlet 160 ms).
In that call `EXPLAIN` shows `Buffers: shared hit=81,727 read=27,049`; `read=` counts blocks that were not in shared_buffers,
which can come from the OS cache or from disk, so these numbers do not separate the two. Task 5's earlier cold readings of 1.0-2.8 s
came after the cache had been evicted by a gate run, not after a restart. Together: a cold first call measured **1.0-5.5 s**.

**The 1,000 ms target is met WARM only.** The cold first call is over the target on this data; it is an open owner decision
(accept it, or add a precomputed daily sales rollup), not something this branch resolves.

## Plans (the main statement, low all outlets, page 1)

- `ow` CTE (per outlet window start): 30 loops of an index scan on `stock_movements_loc_seq` for the first sale, 6 ms.
- `kv` keys: `Seq Scan on outlet_variant_stock` (11,250 rows, 1.6 ms); for over, the `OverMaxOnly` prefilter keeps 481 rows.
- sales CTE: index scan on `stock_movements_occurred` for the static `occurred_at >= $3 - 31 days` bound (the Task 5 fix), hash join
  to `ow`, void anti join, aggregate; refunds probe `stock_movements_dedupe_key_key`. These two carry the ~600 ms.
- Busiest outlet: bitmap scan on `stock_movements_loc_recorded` / `stock_movements_occurred`, 11,584 rows, 77 ms in total.
- The level inputs: settings 0.05 ms, PAR/Maks 4 ms, Diminta 6 ms.
- No sequential scan of the ledger in any case.

Full plan texts were captured to the session scratchpad and are not committed; rerun with a pgx tracer as in
`docs/qa/2026-12-02-inventory-reports-explain.md`.

## Result

Every list is under 1,000 ms warm (worst 667 ms, one noisy search run). No index or migration was needed beyond 0113.
The figures above target are the cold first reads (1.0-5.5 s, see above): an open owner decision.
