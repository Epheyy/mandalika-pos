# Inventory reports: EXPLAIN ANALYZE on the load-test data (2026-12-02)

Statements measured: `Repo.StockHealth` (`backend/internal/read/stock_health.go`: Daftar Stok list, its CSV export,
the per-location `stock-health`), `Repo.MovementLedgerTotals` and the existing Pergerakan summary rows
(`backend/internal/read/movements.go`). The SQL and arguments were captured from the real calls (a pgx query tracer
around the real repo methods), then run as `EXPLAIN (ANALYZE, BUFFERS)` with the same arguments. Nothing was rewritten by hand.

## Data

`mandalika_load` (see `loadtest/README.md`), migrated to head (0110), then `loadtest/sql/02_stock_ledger.sql`:

| | rows |
|---|---|
| outlets (all `Asia/Jakarta`) | 30 |
| variants | 375 (80 sold + 295 never sold) |
| `stock_movements` | 2,661,837 |
| `sale` rows (one per order item) | 2,602,212 |
| `opening` rows (0 to stock, 400 days back) | 11,625 (11,250 outlet + 375 warehouse) |
| warehouse ledger (one warehouse, weekly receipt + transfer_out per variant) | 45,375 |
| worst-case probe key (one never-sold variant, 3,000 adjust rows at outlet L01) | 3,000 |
| `order_voids` (2% of completed orders) | 19,778 |
| `in_transit` transfers of 5 lines | 200 |
| dead rows at N=90 (all 295 never-sold variants x 30 outlets) | 8,850 |

The seed is a year old, so "now" for every read is the newest order, `2026-11-11 09:09:45Z`, passed as the `now`
argument (the reads never call `time.Now()`). The ledger is about 4.5x the real MOKA volume (see
`docs/qa/2026-11-10-load-test-local.md`). Postgres 16 in the shared `roletest` container, `max_parallel_workers_per_gather = 0`,
JIT off and on, `shared_buffers` 128MB, `work_mem` 4MB (container defaults). The machine was busy (Docker disk at 95% of C:,
another worktree running its browser gate for part of the run), so single runs vary a lot; the first run after
a cold cache was 4 to 24 s on the same statement that later took 0.2 to 6 s. The table gives the min and median of three
`EXPLAIN ANALYZE` runs and the median wall time of three real calls (Go, including scan).

## Timings

JIT off. JIT on made no consistent difference (list N=90 4.5 / 6.8 s, list N=365 8.7 / 9.7 s, `stock-health` busiest outlet 573 / 766 ms, totals 404 / 436 ms; min / median).

| Statement | Target | EXPLAIN min / median | Wall (Go) | Result |
|---|---|---|---|---|
| list, Semua outlet, N=90, page 1 of 50 | <= 1,000 ms | 7,074 / 7,512 ms | 6,728 ms | **over** |
| list, Semua outlet, N=365, page 1 of 50 | <= 1,000 ms | 5,825 / 10,221 ms | 6,362 ms | **over** |
| list, N=90, search `LT-DEAD-00` | <= 1,000 ms | 8,090 / 19,790 ms | 6,144 ms | **over** |
| export (limit 100,001), N=90 | no target | 5,923 / 7,666 ms | 5,300 ms | |
| export (limit 100,001), N=365 | no target | 6,011 / 6,424 ms | 4,916 ms | |
| `stock-health`, busiest outlet (375 rows) | <= 300 ms | 408 / 469 ms (warm re-runs 225 to 410 ms) | 679 ms | **borderline, over** |
| `stock-health`, the 295 never-sold variants only | <= 300 ms | 290 / 382 ms | 505 ms | borderline |
| Pergerakan summary rows, busiest outlet, 93 days | (baseline) | 634 / 810 ms | 635 ms | |
| `MovementLedgerTotals`, same outlet and window | <= 2x summary | 393 / 453 ms | 404 ms | ok (0.5x) |
| Pergerakan summary rows, warehouse, 93 days | (baseline) | 170 / 228 ms | 377 ms | |
| `MovementLedgerTotals`, warehouse, 93 days | <= 2x summary | 99 / 101 ms | 127 ms | ok (0.6x) |

The Pergerakan summary is polled and now runs the CTE twice (rows, then totals): together about 1.5x the old
cost on the busiest outlet (about 1.2 s of database time per refresh at 4.5x the real volume), 0.6 s on a warehouse.

## Where the list time goes (target missed, cause found)

`list_all_N90` plan, 7.5 s in total:

- `sales` CTE: a **sequential scan of all 2.6M ledger rows** (1.4 s) joined to `ow` with a join filter, then a sort spilling
  to disk (15 MB). The planner prefers the seq scan because `ow` is a CTE (no row statistics) and the per-outlet
  window predicate is a join filter, not an index condition.
- `refunds` CTE: another **sequential scan of the 2.6M sale rows** (hash on `dedupe_key`, 64 batches, 31 MB temp) because
  all 125,598 refund items are joined to the ledger before the 30-day filter (`r.refunded_at >= ow.w30`) is applied
  (the seed's refunds are spread over a year; only 3,981 are in the window). 4.5 s.
- The probes are not the problem: the four per-key index probes (`ls`, `lsold`, `lc`, `fr`) over 11,250 keys cost about
  0.2 s together.
- Neither CTE feeds the Daftar Stok row: `DeadStockRow` has no sold-last-30 field. They are only needed for the per-location
  `stock-health` (days of inventory).

### Remedies tried (rolled back, nothing committed)

| Variant | list N=90, EXPLAIN (two runs) |
|---|---|
| baseline | 24.0 s cold, 6.1 s |
| the brief's partial index `stock_movements (location_id, product_id, variant_size, occurred_at) WHERE kind='sale' AND location_type='outlet'` | 8.4 s, 10.5 s: **no help** (the sales and refund CTEs do not select by variant) |
| `sales` as a `LATERAL` per outlet (forces the `stock_movements_loc_recorded` range) | 8.5 s, 5.1 s |
| `refunds` with a static `r.refunded_at >= $3 - interval '31 days'` bound | 3.5 s, 3.8 s |
| both rewrites | 2.3 s, 2.5 s (still over: 30 outlet range scans of about 10k rows each) |
| **skip `sales` and `refunds` when `$5` (dead only) is true**, by adding `NOT $5::bool AND` to both WHERE clauses | **316 ms, 285 ms, 298 ms, 556 ms (noisy)** |

The last one meets the 1,000 ms target with room to spare, for the list, the page, the search and the export, because
the dead-only rows never use `sold30`. It changes `HealthRow.SoldLast30` for `DeadOnly` reads from the real value
to 0 (`SellingDays` is unaffected: it comes from `ow.start_at`) (the handler of Daftar Stok does not read them); the integration tests that read `SoldLast30` use the
non-dead-only reads, but `health(..., deadOnly)` at `inventory_reports_integration_test.go:94` takes the flag, so the IR
gate must be re-run with the change. **Superseded by Fix round 1 below: applied after the controller approved it.**

For `stock-health` (not dead only) the cost is the refund join (the 10,104 refund items of all outlets in the window
are looked up by `dedupe_key` before the join to the one requested outlet, about 170 to 250 ms):

| Variant | `stock-health` busiest outlet, EXPLAIN (three runs) |
|---|---|
| baseline | 4,251 ms (cold), 990 ms, 225 ms |
| static `refunded_at` 31-day bound | 410, 173, 187 ms |
| refund joined to `orders.outlet_id` of the requested outlets | 2,148 (cold), 85, 87 ms |
| both | 143, 95, 128 ms |

## Index decision

No index migration was added (0110 is the dead-stock setting; an index would be 0111): the one index the brief names
does not change the plan or the timing, and the target misses come from two sequential scans that a different statement
shape removes (above), not from a missing index.

## Review notes

(a) A key that never sold: the "latest sale" probes are `ORDER BY seq DESC LIMIT 1` with the sale filter, so they walk a
key's whole history. Measured with the 295 opening-only variants (history of 1 row): 0.01 ms per probe, 8,850 keys,
about 0.2 s for all probes. Worst case, one never-sold variant with **3,000** non-sale rows at one outlet
(`LT-DEAD-001` at outlet L01): the three probes removed 3,001, 3,001 and 3,000 rows by filter, 12 ms for the first
probe cold, about 1 ms each warm, so a 3,000-row history costs about 3 ms per key. Not a problem unless many keys have
history that long and never sold.

(b) Pergerakan totals: see the table. On the busiest outlet the totals take 0.5x the summary rows; on the warehouse
0.6x. Both well inside the 2x target. The polled endpoint now costs about 1.5x what it did.

## Reproduce

```sh
# migrate mandalika_load to head (DATABASE_URL pointing at mandalika_load), then
docker exec -i roletest-postgres-1 psql -U mandalika -d mandalika_load -v ON_ERROR_STOP=1 < loadtest/sql/02_stock_ledger.sql   # about 25 minutes, needs about 4 GB free
```

then capture each statement with a pgx `QueryTracer` around `read.New(pool)` and `EXPLAIN (ANALYZE, BUFFERS)` it with
`max_parallel_workers_per_gather = 0` and `jit` off/on (the throwaway harness is not committed).

## Fix round 1: after the change (same data, same harness)

`stock_health.go`: the `sales` and `refunds` CTEs are skipped for dead-only reads (`NOT $5::bool`), and the refund join
is bounded by `r.refunded_at >= $3 - interval '31 days'` and goes through `orders.outlet_id`.

Why this changes no result:
- Dead-only readers (the list, the CSV, the OpenAPI `DeadStockRow`) show no sold-last-30, selling-days, average or days-of-inventory (the guard only zeroes `SoldLast30`);
  the dead flag and the last sale come from the per-key probes, not from the two CTEs.
- Refunds feed only `sold30`, from `w30` (outlet-zone start of the day 29 days before today). `w30` is 29 to 30 days
  before `$3`, so the 31-day static bound is always looser than the `w30` test and never drops a refund the window counts. Nothing else reads refunds, so 365 days is not needed.
- A sale ledger row is written at the order's outlet (`ledger_hooks.go`), so `orders.outlet_id = sm.location_id` for every `sale:<item>` row.

| Statement | Target | Before (min / median) | After, jit off (min / median) | After, jit on |
|---|---|---|---|---|
| list, all outlets, N=90, p1/50 | <= 1,000 ms | 7,074 / 7,512 ms | 483 / 490 ms | 471 / 776 ms |
| list, N=365 | <= 1,000 ms | 5,825 / 10,221 ms | 565 / 697 ms | 450 / 452 ms |
| list, N=90 + search | <= 1,000 ms | 8,090 / 19,790 ms | 279 / 281 ms | 251 / 257 ms |
| export N=90 | none | 5,923 / 7,666 ms | 570 / 624 ms | 832 / 861 ms |
| export N=365 | none | 6,011 / 6,424 ms | 689 / 740 ms | 512 / 518 ms |
| `stock-health`, busiest outlet | <= 300 ms | 408 / 469 ms | 284 / 287 ms | 86 / 94 ms |
| `stock-health`, never-sold only | <= 300 ms | 290 / 382 ms | 116 / 122 ms | 80 / 81 ms |

The totals and summary statements are unchanged code (their rows in this run: totals 699 / 1,061 ms jit off, 403 ms jit on; the
machine was again noisy). `stock-health` with JIT off is under 300 ms with little margin; with JIT on, 90 ms.
Gates after the change: IR and MV Postgres gates pass, `go vet ./...` clean, `go test ./internal/read/... ./internal/handlers/...` ok.

## Fix round 2

- The 483 / 490 ms list timing of Fix round 1 was measured on the SQL of commit 455ed676: `sales` skipped, the `refunds` CTE bounded
  and joined through `orders.outlet_id` but **not** guarded (the "both CTEs are skipped" wording above was wrong at that commit).
  Round 2 adds `NOT $5::bool AND` to `refunds` too.
- Re-measured on the round 2 SQL (jit off, min / median of 3): list N=90 288 / 390 ms, list N=365 676 / 738 ms, list N=90 + search 43 / 44 ms,
  export N=90 341 / 357 ms, export N=365 340 / 501 ms, `stock-health` busiest outlet 135 / 140 ms, never-sold only 104 / 105 ms
  (jit on: list N=90 346 / 380 ms, `stock-health` 98 / 99 ms). All inside the targets.
- `SellingDays` is not affected by the dead-only guard (it comes from `ow.start_at`); only `SoldLast30` is zeroed. `w30` is 29 to 30 days before
  `$3`, so the 31-day refund bound is always looser than the `w30` test.

### Generic plan check

pgx caches prepared statements, so after five executions Postgres may switch to a generic plan (`order_search.go` forces custom plans for the
same reason). `PREPARE` + 7 `EXECUTE` with `plan_cache_mode` forced, EXPLAIN ANALYZE execution time per run, jit off:

| Statement | force_custom_plan (ms) | force_generic_plan (ms) |
|---|---|---|
| list N=90, p1/50 | 566, 484, 494, 700, 475, 496, 494 | 536, 599, 420, 452, 404, 431, 422 |
| list N=365, p1/50 | 478, 394, 337, 340, 367, 386, 362 | 471, 480, 452, 405, 409, 397, 438 |
| `stock-health`, busiest outlet | 226, 128, 108, 105, 112, 97, 114 | **1,262, 1,206, 1,226, 1,230, 1,203, 1,224, 1,222** |

The list is fine either way. **The generic plan of `stock-health` misses the 300 ms target by 4x**: with `$1`/`$2` unknown the planner assumes
15 outlets and seq-scans all 2.6M sale rows for the `sales` CTE (`Filter: CASE WHEN $1 THEN is_active ELSE (id = $2) END`). Smallest fix
run the `StockHealth` query with the existing prelude pattern (`set_config('plan_cache_mode',
'force_custom_plan', true)` in a transaction, as `pagedBatchPrelude` does for the order search), or only when `AllOutlets` is false. **Superseded by Fix round 3 below: applied.**

### Seed re-run

`02_stock_ledger.sql` reset `outlet_variant_stock` by product, which deleted the stock rows of the 80 seeded variants on a second run (the extra
variants sit on the seeded products). It now deletes by variant (`USING product_variants v ... s.variant_size = v.size`). The final file was run end to end twice
on `mandalika_load`; counts after each run (outlet stock rows / of them on the 80 seeded variants / sale rows / ledger rows / variants / voids / in-transit transfers):

| Run | Counts |
|---|---|
| 1 | 11,250 / 2,400 / 2,602,212 / 2,661,837 / 375 / 19,778 / 200 |
| 2 | 11,250 / 2,400 / 2,602,212 / 2,661,837 / 375 / 19,778 / 200 |

## Fix round 3: custom plans forced

`StockHealth` now runs through `pagedBatchPrelude` with `searchPreludeSQL` (`jit` off and `plan_cache_mode = force_custom_plan`, transaction-local),
the helper the order search uses, so every path (per-location, dead-only list, export) is planned for its own arguments.

Measured through the real repo code path (`Repo.StockHealth`, a pool with one connection, nine consecutive calls, wall ms including scan; the
first call is cold):

| Call | Wall per call (ms) | Round 2: custom / generic EXPLAIN (ms) |
|---|---|---|
| `stock-health`, busiest outlet | 2058 (cold), 448, 180, 118, 111, 107, 113, 109, 108 | 97-226 / 1,203-1,262 |
| list N=90, page 1 of 50 | 1277 (cold), 302, 289, 312, 285, 293, 786, 474, 476 | 475-700 / 404-599 |
| list N=365, page 1 of 50 | 458, 585, 956, 692, 887, 493, 390, 533, 385 | 337-478 / 397-480 |

No jump after the fifth call (where a generic plan would take over): `stock-health` stays at about 110 ms. The list timings are noisy on this
machine (the list N=365 median is about 530 ms, inside the 1 s target; the 956 ms outlier is within noise of the same plan).
