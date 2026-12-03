-- Stock ledger for the load database (mandalika_load ONLY), for the inventory-reports EXPLAIN run.
-- Run AFTER 01_seed.sql and after the schema is migrated to the current head (go run ./cmd/seed does that):
--   docker exec -i roletest-postgres-1 psql -U mandalika -d mandalika_load -v ON_ERROR_STOP=1 < loadtest/sql/02_stock_ledger.sql
-- Re-runnable: it empties stock_movements and the objects it adds, then rebuilds them. Never run it on a real database.
--
-- Adds, relative to the data's own "now" (the newest order, because the seed is a year old):
--   * 295 extra variants (80 -> 375) stocked at every outlet, with only a 0 -> stock opening row, 400 days back
--     (nothing ever sells them, so they are dead stock);
--   * a 0 -> stock `backfill` opening per outlet_variant_stock row, 400 days back, sized so that the ledger
--     closes on the live stock;
--   * one `sale:<order_item_id>` row per seeded order item, at the order's outlet, occurred_at = order created_at;
--   * 200 `in_transit` transfers of 5 lines between outlets;
--   * 2% of the completed orders voided (order_voids rows; their sale rows stay in the ledger, as in production);
--   * one warehouse with a weekly receipt and transfer_out per variant (about 45,000 rows), the warehouse case of
--     the Pergerakan totals;
--   * the worst case of the "latest sale" probe: one never-sold variant of the first outlet with 3,000 non-sale rows
--     (adjust +1/-1, occurred over the 400 days, recorded last so the outlet's seq order still follows recorded_at).
-- Then ANALYZE.

\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'mandalika_load' THEN
    RAISE EXCEPTION 'load ledger refused: database is %, expected mandalika_load', current_database();
  END IF;
END $$;
SET work_mem = '512MB';
SET maintenance_work_mem = '1GB';
SET synchronous_commit = off;

CREATE TEMP TABLE ref AS SELECT max(created_at) AS now_ref FROM orders;

-- reset (the ledger is rebuilt from the orders, so a previous load run's rows go too)
TRUNCATE stock_movements;
DELETE FROM warehouses WHERE code = 'LT-WH';
DELETE FROM transfers WHERE note = 'load-test in transit';
-- by variant (product + size): the extra variants sit on the seeded products, whose 80 sold variants must keep their stock rows
DELETE FROM outlet_variant_stock s USING product_variants v
WHERE v.sku LIKE 'LT-DEAD-%' AND s.product_id = v.product_id AND s.variant_size = v.size;
DELETE FROM product_variants WHERE sku LIKE 'LT-DEAD-%';
ALTER TABLE order_voids DISABLE TRIGGER order_voids_append_only;
DELETE FROM order_voids WHERE erp_document_key LIKE 'load-void:%';
ALTER TABLE order_voids ENABLE TRIGGER order_voids_append_only;

-- 295 extra variants, spread over the 40 products, and their stock at every outlet
INSERT INTO product_variants (product_id, size, price, stock, sku)
SELECT p.id, 'D' || lpad(n::text, 3, '0'), 100000, 0, 'LT-DEAD-' || lpad(n::text, 3, '0')
FROM generate_series(1, 295) n
JOIN (SELECT id, row_number() OVER (ORDER BY id) AS k FROM products) p ON p.k = ((n - 1) % 40) + 1;

INSERT INTO outlet_variant_stock (outlet_id, product_id, variant_size, stock, available)
SELECT o.id, v.product_id, v.size, 20, true
FROM outlets o CROSS JOIN product_variants v
WHERE v.sku LIKE 'LT-DEAD-%';

-- Opening rows: live stock + everything sold at the outlet, so the ledger closes on the live stock.
INSERT INTO stock_movements (document_id, dedupe_key, kind, location_type, location_id, product_id, variant_size,
                             qty, qty_before, qty_after, ref_type, occurred_at, recorded_at)
SELECT md5('opening:' || s.outlet_id)::uuid,
       'opening:outlet:' || s.outlet_id || ':' || s.product_id || ':' || s.variant_size,
       'opening', 'outlet', s.outlet_id, s.product_id, s.variant_size,
       s.stock + COALESCE(sold.q, 0), 0, s.stock + COALESCE(sold.q, 0), 'backfill',
       (SELECT now_ref FROM ref) - interval '400 days', (SELECT now_ref FROM ref) - interval '400 days'
FROM outlet_variant_stock s
LEFT JOIN (SELECT o.outlet_id, i.product_id, i.variant_size, sum(i.quantity)::int AS q
           FROM order_items i JOIN orders o ON o.id = i.order_id GROUP BY 1, 2, 3) sold
       ON sold.outlet_id = s.outlet_id AND sold.product_id = s.product_id AND sold.variant_size = s.variant_size;

-- One sale row per order item, in time order (so seq follows occurred_at like production), with a running balance.
INSERT INTO stock_movements (document_id, dedupe_key, kind, location_type, location_id, product_id, variant_size,
                             qty, qty_before, qty_after, ref_type, ref_id, ref_number, ref_line, occurred_at, recorded_at)
SELECT t.order_id, 'sale:' || t.item_id, 'sale', 'outlet', t.outlet_id, t.product_id, t.variant_size,
       -t.quantity, op.qty_after - (t.cum - t.quantity), op.qty_after - t.cum,
       'order', t.order_id, t.order_number, t.item_id::text, t.created_at, t.created_at
FROM (SELECT i.id AS item_id, i.order_id, o.outlet_id, i.product_id, i.variant_size, i.quantity, o.created_at, o.order_number,
             sum(i.quantity) OVER (PARTITION BY o.outlet_id, i.product_id, i.variant_size
                                   ORDER BY o.created_at, i.id ROWS UNBOUNDED PRECEDING)::int AS cum
      FROM order_items i JOIN orders o ON o.id = i.order_id) t
JOIN stock_movements op ON op.dedupe_key = 'opening:outlet:' || t.outlet_id || ':' || t.product_id || ':' || t.variant_size
ORDER BY t.created_at, t.item_id;

-- 200 in-transit transfers of 5 lines (outlet to the next outlet)
INSERT INTO transfers (id, status, source_outlet_id, dest_outlet_id, note, created_at, sent_at)
SELECT md5('lt-transfer-' || n)::uuid, 'in_transit', so.id, d.id, 'load-test in transit',
       (SELECT now_ref FROM ref) - interval '2 days', (SELECT now_ref FROM ref) - interval '2 days'
FROM generate_series(1, 200) n
JOIN (SELECT id, row_number() OVER (ORDER BY id) AS k FROM outlets) so ON so.k = (n % 30) + 1
JOIN (SELECT id, row_number() OVER (ORDER BY id) AS k FROM outlets) d ON d.k = ((n + 7) % 30) + 1;

INSERT INTO transfer_items (transfer_id, product_id, variant_size, sent_qty)
SELECT md5('lt-transfer-' || n)::uuid, v.product_id, v.size, 5
FROM generate_series(1, 200) n
CROSS JOIN generate_series(0, 4) j
JOIN (SELECT product_id, size, row_number() OVER (ORDER BY sku, size) AS k FROM product_variants) v
  ON v.k = ((n * 7 + j * 13) % 375) + 1;

-- 2% of the completed orders voided
ALTER TABLE order_voids DISABLE TRIGGER order_voids_append_only;
INSERT INTO order_voids (order_id, outlet_id, business_date, after_close, counted_in_close, source, authority, mode,
                         reason_code, voided_at, original_total, original_payment_method, original_tenders,
                         visit_reversed, erp_document_key)
SELECT o.id, o.outlet_id, o.business_date, false, true, 'pos', 'own_shift', 'none',
       'salah_barang', o.created_at + interval '5 minutes', o.total, o.payment_method, '[]'::jsonb,
       false, 'load-void:' || o.id
FROM orders o
WHERE o.status = 'completed' AND abs(hashtextextended(o.id::text, 0)) % 50 = 0;
ALTER TABLE order_voids ENABLE TRIGGER order_voids_append_only;

-- === warehouse
INSERT INTO warehouses (id, name, code) VALUES (md5('lt-warehouse')::uuid, 'Gudang Uji Beban', 'LT-WH');

INSERT INTO stock_movements (document_id, dedupe_key, kind, location_type, location_id, product_id, variant_size,
                             qty, qty_before, qty_after, ref_type, occurred_at, recorded_at)
SELECT md5('lt-wh-opening')::uuid, 'opening:warehouse:' || w.id || ':' || v.product_id || ':' || v.size,
       'opening', 'warehouse', w.id, v.product_id, v.size, 1000, 0, 1000, 'backfill',
       (SELECT now_ref FROM ref) - interval '400 days', (SELECT now_ref FROM ref) - interval '400 days'
FROM warehouses w CROSS JOIN product_variants v WHERE w.code = 'LT-WH';

-- week w: a receipt of +100, then a transfer_out of -80 (the balance grows by 20 a week)
INSERT INTO stock_movements (document_id, dedupe_key, kind, location_type, location_id, product_id, variant_size,
                             qty, qty_before, qty_after, ref_type, ref_id, occurred_at, recorded_at)
SELECT md5('lt-wh-' || x.kind || x.w)::uuid, 'ltwh:' || x.kind || ':' || x.w || ':' || v.product_id || ':' || v.size,
       x.kind, 'warehouse', wh.id, v.product_id, v.size, x.qty, x.before, x.before + x.qty,
       CASE x.kind WHEN 'receipt' THEN 'goods_receipt' ELSE 'transfer' END, md5('lt-wh-doc-' || x.kind || x.w)::uuid,
       (SELECT now_ref FROM ref) - interval '399 days' + x.w * interval '6 days' + x.ord * interval '1 hour',
       (SELECT now_ref FROM ref) - interval '399 days' + x.w * interval '6 days' + x.ord * interval '1 hour'
FROM warehouses wh
CROSS JOIN product_variants v
CROSS JOIN LATERAL (
  SELECT w, k.kind, k.ord, k.qty, 1000 + 20 * w + CASE WHEN k.kind = 'receipt' THEN 0 ELSE 100 END AS before
  FROM generate_series(0, 59) w
  CROSS JOIN (VALUES ('receipt', 0, 100), ('transfer_out', 1, -80)) AS k(kind, ord, qty)) x
WHERE wh.code = 'LT-WH'
ORDER BY 13, 2;

-- === walk
INSERT INTO stock_movements (document_id, dedupe_key, kind, location_type, location_id, product_id, variant_size,
                             qty, qty_before, qty_after, ref_type, occurred_at, recorded_at)
SELECT md5('lt-walk')::uuid, 'ltwalk:' || n, 'adjust', 'outlet', o.id, v.product_id, v.size,
       CASE WHEN n % 2 = 1 THEN 1 ELSE -1 END, CASE WHEN n % 2 = 1 THEN 20 ELSE 21 END, CASE WHEN n % 2 = 1 THEN 21 ELSE 20 END,
       'stock_adjustment', (SELECT now_ref FROM ref) - interval '399 days' + n * interval '3 hours',
       (SELECT now_ref FROM ref) + n * interval '1 second'
FROM generate_series(1, 3000) n
CROSS JOIN (SELECT id FROM outlets ORDER BY code LIMIT 1) o
CROSS JOIN (SELECT product_id, size FROM product_variants WHERE sku = 'LT-DEAD-001') v
ORDER BY n;

ANALYZE stock_movements;
ANALYZE outlet_variant_stock;
ANALYZE product_variants;
ANALYZE transfers;
ANALYZE transfer_items;
ANALYZE order_voids;

SELECT 'now_ref' AS what, (SELECT now_ref FROM ref)::text AS value
UNION ALL SELECT 'stock_movements', count(*)::text FROM stock_movements
UNION ALL SELECT 'sale rows', count(*)::text FROM stock_movements WHERE kind = 'sale'
UNION ALL SELECT 'opening rows', count(*)::text FROM stock_movements WHERE kind = 'opening'
UNION ALL SELECT 'variants', count(*)::text FROM product_variants
UNION ALL SELECT 'voids', count(*)::text FROM order_voids
UNION ALL SELECT 'in_transit transfers', count(*)::text FROM transfers WHERE status = 'in_transit';
