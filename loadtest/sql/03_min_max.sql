-- Min/Maks data for the load database (mandalika_load ONLY), for the Stok rendah / Stok berlebih speed checkpoint.
-- Run AFTER 02_stock_ledger.sql (it needs the LT-WH warehouse) and after the schema is at the current head:
--   docker exec -i roletest-postgres-1 psql -U mandalika -d mandalika_load -v ON_ERROR_STOP=1 < loadtest/sql/03_min_max.sql
-- Re-runnable: it clears its own rows (PAR/Maks values, and the requests and transfers noted 'load-test min-max'),
-- then rebuilds them. Never run it on a real database.
--
-- Adds:
--   * PAR on 30% of the outlet_variant_stock rows, Maks = PAR x 4 on 20% of the rows (10 x 4 when the row has no PAR);
--   * 1,000 stock requisitions of 5 lines across draft / submitted / approved / rejected / cancelled;
--   * 150 draft transfers (warehouse to outlet) of 5 lines;
--   * 60 fulfilled requisitions whose linked transfer was cancelled (they wait to be fulfilled again).
-- Then ANALYZE.

\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'mandalika_load' THEN
    RAISE EXCEPTION 'load min/max refused: database is %, expected mandalika_load', current_database();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM warehouses WHERE code = 'LT-WH') THEN
    RAISE EXCEPTION 'load min/max needs the LT-WH warehouse: run 02_stock_ledger.sql first';
  END IF;
END $$;
SET work_mem = '256MB';
SET synchronous_commit = off;

-- reset (requisitions first: they point at transfers)
DELETE FROM stock_requisitions WHERE note = 'load-test min-max';
DELETE FROM transfers WHERE note = 'load-test min-max';
UPDATE outlet_variant_stock SET par_level = NULL, max_level = NULL WHERE par_level IS NOT NULL OR max_level IS NOT NULL;

-- PAR on 30% of the rows, Maks (4 x PAR) on 20%; the two draws are independent
UPDATE outlet_variant_stock s
SET par_level = CASE WHEN abs(hashtextextended(s.outlet_id::text || s.product_id::text || s.variant_size, 1)) % 10 < 3
                     THEN 5 + abs(hashtextextended(s.outlet_id::text || s.product_id::text || s.variant_size, 2)) % 20 END
WHERE true;
UPDATE outlet_variant_stock s
SET max_level = COALESCE(s.par_level, 10) * 4
WHERE abs(hashtextextended(s.outlet_id::text || s.product_id::text || s.variant_size, 3)) % 5 = 0;

CREATE TEMP TABLE lt_outlet AS SELECT id, row_number() OVER (ORDER BY id) AS k FROM outlets;
CREATE TEMP TABLE lt_variant AS SELECT product_id, size, row_number() OVER (ORDER BY sku, size) AS k FROM product_variants;
CREATE TEMP TABLE lt_n AS SELECT (SELECT count(*) FROM lt_outlet) AS outlets, (SELECT count(*) FROM lt_variant) AS variants;

-- 1,000 requests of 5 lines
INSERT INTO stock_requisitions (id, number, status, outlet_id, warehouse_id, note, requested_by, submitted_at)
SELECT md5('lt-pb-' || n)::uuid, 'LT-PB-' || lpad(n::text, 5, '0'),
       (ARRAY['draft','submitted','approved','rejected','cancelled'])[n % 5 + 1],
       o.id,
       CASE WHEN n % 5 = 2 THEN (SELECT id FROM warehouses WHERE code = 'LT-WH') END,
       'load-test min-max', md5('lt-requester')::uuid,
       CASE WHEN n % 5 <> 0 THEN now() - interval '1 day' END
FROM generate_series(1, 1000) n
JOIN lt_outlet o ON o.k = (n % (SELECT outlets FROM lt_n)) + 1;

INSERT INTO stock_requisition_items (requisition_id, product_id, variant_size, requested_qty, approved_qty)
SELECT md5('lt-pb-' || n)::uuid, v.product_id, v.size, 4 + (n + j) % 9,
       CASE WHEN n % 5 = 2 THEN 2 + (n + j) % 5 END
FROM generate_series(1, 1000) n
CROSS JOIN generate_series(0, 4) j
JOIN lt_variant v ON v.k = ((n * 7 + j * 13) % (SELECT variants FROM lt_n)) + 1;

-- 150 draft transfers (warehouse to outlet) of 5 lines
INSERT INTO transfers (id, status, source_warehouse_id, dest_outlet_id, note)
SELECT md5('lt-draft-' || n)::uuid, 'draft', (SELECT id FROM warehouses WHERE code = 'LT-WH'), o.id, 'load-test min-max'
FROM generate_series(1, 150) n
JOIN lt_outlet o ON o.k = (n % (SELECT outlets FROM lt_n)) + 1;

INSERT INTO transfer_items (transfer_id, product_id, variant_size, sent_qty)
SELECT md5('lt-draft-' || n)::uuid, v.product_id, v.size, 3 + (n + j) % 8
FROM generate_series(1, 150) n
CROSS JOIN generate_series(0, 4) j
JOIN lt_variant v ON v.k = ((n * 11 + j * 17) % (SELECT variants FROM lt_n)) + 1;

-- 60 fulfilled requests whose transfer was cancelled
INSERT INTO transfers (id, status, source_warehouse_id, dest_outlet_id, note, cancelled_at)
SELECT md5('lt-cancelled-' || n)::uuid, 'cancelled', (SELECT id FROM warehouses WHERE code = 'LT-WH'), o.id, 'load-test min-max', now()
FROM generate_series(1, 60) n
JOIN lt_outlet o ON o.k = (n % (SELECT outlets FROM lt_n)) + 1;

INSERT INTO stock_requisitions (id, number, status, outlet_id, warehouse_id, note, requested_by, submitted_at, transfer_id)
SELECT md5('lt-pbf-' || n)::uuid, 'LT-PBF-' || lpad(n::text, 5, '0'), 'fulfilled', o.id,
       (SELECT id FROM warehouses WHERE code = 'LT-WH'), 'load-test min-max', md5('lt-requester')::uuid, now() - interval '2 days',
       md5('lt-cancelled-' || n)::uuid
FROM generate_series(1, 60) n
JOIN lt_outlet o ON o.k = (n % (SELECT outlets FROM lt_n)) + 1;

INSERT INTO stock_requisition_items (requisition_id, product_id, variant_size, requested_qty, approved_qty)
SELECT md5('lt-pbf-' || n)::uuid, v.product_id, v.size, 6, 4
FROM generate_series(1, 60) n
CROSS JOIN generate_series(0, 4) j
JOIN lt_variant v ON v.k = ((n * 19 + j * 23) % (SELECT variants FROM lt_n)) + 1;

ANALYZE outlet_variant_stock;
ANALYZE stock_requisitions;
ANALYZE stock_requisition_items;
ANALYZE transfers;
ANALYZE transfer_items;

SELECT 'rows with PAR' AS what, count(*)::text AS value FROM outlet_variant_stock WHERE par_level IS NOT NULL
UNION ALL SELECT 'rows with Maks', count(*)::text FROM outlet_variant_stock WHERE max_level IS NOT NULL
UNION ALL SELECT 'rows total', count(*)::text FROM outlet_variant_stock
UNION ALL SELECT 'requisitions', count(*)::text FROM stock_requisitions WHERE note = 'load-test min-max'
UNION ALL SELECT 'draft transfers', count(*)::text FROM transfers WHERE note = 'load-test min-max' AND status = 'draft'
UNION ALL SELECT 'cancelled-transfer requisitions', count(*)::text FROM stock_requisitions q JOIN transfers t ON t.id = q.transfer_id WHERE q.note = 'load-test min-max' AND t.status = 'cancelled';
