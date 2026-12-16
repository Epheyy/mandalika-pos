# Pencapaian Mingguan: report speed on the load-test copy (2026-12-16)

Database `mandalika_load` (local Postgres 16.13, shared container): 1,040,907 orders, 2.6M sale lines, 50,073
refunds, 30 outlets, one year. One month (October 2026), migration 0118 applied inside a transaction and rolled
back, so the copy is unchanged. Three runs each, after one warm-up run.

| Scope | JIT on | JIT off |
|---|---|---|
| All outlets | 1.39-1.67 s | 0.94-1.03 s |
| One outlet | 0.35-0.42 s (first run 1.57 s) | 0.13-0.15 s |

The report runs with JIT off. Pass mark for reports: under 2 s. Real volume is about 220,000 orders a year, so this
is roughly 4.5 times what production will hold.

What still grows with history for all outlets: one full read of `order_items` (the planner prefers it to one index
lookup per order of the month). The start date of each outlet uses `idx_orders_outlet_business_date`, one row per
outlet, also for outlets that have never sold.
