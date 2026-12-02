-- Local-only fixture for the dead-stock proof. LOCALHOST ONLY: it refuses to run unless the database is the local
-- roletest one (mandalika_pos); never run it on a deployed or load database.
-- One outlet "QA Stok Mati" (QADEAD) with 8 product variants whose ledger rows are backdated
-- relative to now(). Run once: order_voids is append-only, so a second run fails at the first DELETE of it
-- (the transaction rolls back and nothing changes). Re-anchoring the dates means recreating the roletest DB.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'mandalika_pos' THEN
    RAISE EXCEPTION 'dead-stock fixture refused: database is %, expected the local mandalika_pos', current_database();
  END IF;
END $$;
BEGIN;
DELETE FROM transfer_items WHERE transfer_id IN (SELECT id FROM transfers WHERE id::text LIKE 'a0000000-0000-4000-8000-0000000000b%');
DELETE FROM transfers WHERE id::text LIKE 'a0000000-0000-4000-8000-0000000000b%';
DELETE FROM warehouses WHERE id::text LIKE 'a0000000-0000-4000-8000-0000000000c%';
DELETE FROM order_voids WHERE order_id = 'a0000000-0000-4000-8000-0000000000a1';
DELETE FROM orders WHERE id = 'a0000000-0000-4000-8000-0000000000a1';
DELETE FROM stock_movements WHERE location_id = 'a0000000-0000-4000-8000-000000000001';
DELETE FROM outlet_variant_stock WHERE outlet_id = 'a0000000-0000-4000-8000-000000000001';
DELETE FROM product_variants WHERE product_id::text LIKE 'a0000000-0000-4000-8000-0000000001%';
DELETE FROM products WHERE id::text LIKE 'a0000000-0000-4000-8000-0000000001%';
DELETE FROM outlets WHERE id = 'a0000000-0000-4000-8000-000000000001';

INSERT INTO outlets (id, name, code, timezone, is_active) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'QA Stok Mati', 'QADEAD', 'Asia/Jakarta', true);

CREATE TEMP TABLE fx (n int, name text, size text, sku text) ON COMMIT DROP;
INSERT INTO fx VALUES
 (1, 'QA Dead Lama',        '50ml', 'QA-DEAD-50'),
 (2, 'QA Laku Baru',        '50ml', 'QA-FRESH-50'),
 (3, 'QA Restock 45 Hari',  '50ml', 'QA-RESTOCK-50'),
 (4, 'QA Belum Terjual Dengan Nama Produk Yang Sangat Panjang Sekali Untuk Menguji Pembungkusan Baris',
     '100ml EXTRAIT DE PARFUM', 'QA-NEVER-SOLD-VERY-LONG-SKU-0001234567890-EXTRA'),
 (5, 'QA Void Saja',        '50ml', 'QA-VOID-50'),
 (6, 'QA Giveaway',         '50ml', 'QA-GIVE-50'),
 (7, 'QA Stok Baru 20 Hari','50ml', 'QA-NEWSTOCK-50'),
 (8, 'QA Jual 45 Hari',     '50ml', 'QA-SOLD45-50');

INSERT INTO products (id, name) SELECT ('a0000000-0000-4000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, name FROM fx;
INSERT INTO product_variants (product_id, size, price, sku)
  SELECT ('a0000000-0000-4000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, size, 100000, sku FROM fx;

-- the order that gets voided (case 5)
INSERT INTO orders (id, order_number, order_uuid, idempotency_key, outlet_id, cashier_id, cashier_name,
                    subtotal, total, payment_method, status, business_date)
SELECT 'a0000000-0000-4000-8000-0000000000a1', 'QA-VOID-0001', gen_random_uuid(), 'qa-void-0001',
       'a0000000-0000-4000-8000-000000000001', u.id, 'QA', 100000, 100000, 'cash', 'completed', current_date - 5
  FROM (SELECT id FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1) u;
INSERT INTO order_voids (order_id, outlet_id, business_date, after_close, counted_in_close, source, authority, mode,
                         reason_code, original_total, original_payment_method, original_tenders, visit_reversed, erp_document_key)
VALUES ('a0000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000001', current_date - 5, false, false,
        'backoffice', 'any', 'none', 'transaksi_tes', 100000, 'cash', '[]', false, '');

-- ledger rows: (variant n, kind, qty, days ago, ref_type, dedupe key, ref_id)
CREATE TEMP TABLE lg (ord int, n int, kind text, qty int, days int, ref_type text, dk text, ref_id uuid) ON COMMIT DROP;
INSERT INTO lg VALUES
 -- 1 dead: stocked 120 d ago, last sale 100 d ago
 (1,1,'receipt', 10,120,'stock_io','qa:r1',NULL), (2,1,'sale',-2,100,'order','qa:s1',gen_random_uuid()),
 -- 2 fresh sale 10 d ago -> not dead
 (1,2,'receipt', 10,120,'stock_io','qa:r2',NULL), (2,2,'sale',-1, 10,'order','qa:s2',gen_random_uuid()),
 -- 3 ran out 100 d ago, restocked 45 d ago (stocked-spell rule)
 (1,3,'receipt', 10,120,'stock_io','qa:r3a',NULL), (2,3,'sale',-10,100,'order','qa:s3',gen_random_uuid()),
 (3,3,'receipt',  5, 45,'stock_io','qa:r3b',NULL),
 -- 4 never sold, stocked 120 d ago
 (1,4,'receipt', 20,120,'stock_io','qa:r4',NULL),
 -- 5 only sale was voided 5 d ago
 (1,5,'receipt', 10,120,'stock_io','qa:r5',NULL), (2,5,'sale',-1, 5,'order','qa:s5','a0000000-0000-4000-8000-0000000000a1'),
 (3,5,'void',     1,  5,'order','void:qa:s5','a0000000-0000-4000-8000-0000000000a1'),
 -- 6 giveaway 5 d ago, real sale 100 d ago
 (1,6,'receipt', 10,120,'stock_io','qa:r6',NULL), (2,6,'sale',-1,100,'order','qa:s6',gen_random_uuid()),
 (3,6,'sale',    -1,  5,'order','giveaway:qa-order-6',gen_random_uuid()),
 -- 7 new product stocked 20 d ago, never sold
 (1,7,'receipt', 10, 20,'stock_io','qa:r7',NULL),
 -- 8 sold 45 d ago: dead at N=30, not at N=90
 (1,8,'receipt', 10,120,'stock_io','qa:r8',NULL), (2,8,'sale',-1, 45,'order','qa:s8',gen_random_uuid());

INSERT INTO stock_movements (document_id, dedupe_key, kind, location_type, location_id, product_id, variant_size,
                             qty, qty_before, qty_after, ref_type, ref_id, occurred_at, recorded_at)
SELECT gen_random_uuid(), l.dk, l.kind, 'outlet', 'a0000000-0000-4000-8000-000000000001',
       ('a0000000-0000-4000-8000-0000000001' || lpad(l.n::text, 2, '0'))::uuid, f.size,
       l.qty,
       COALESCE(sum(l.qty) OVER (PARTITION BY l.n ORDER BY l.ord ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0),
       sum(l.qty) OVER (PARTITION BY l.n ORDER BY l.ord),
       l.ref_type, l.ref_id, now() - make_interval(days => l.days), now() - make_interval(days => l.days)
FROM lg l JOIN fx f ON f.n = l.n
ORDER BY l.days DESC, l.ord;

INSERT INTO outlet_variant_stock (outlet_id, product_id, variant_size, stock)
SELECT 'a0000000-0000-4000-8000-000000000001', ('a0000000-0000-4000-8000-0000000001' || lpad(l.n::text, 2, '0'))::uuid, f.size, sum(l.qty)
FROM lg l JOIN fx f ON f.n = l.n GROUP BY l.n, f.size;
COMMIT;

-- Part 2 (browser walkthrough): a warehouse and two in-transit transfers so "Dalam perjalanan" has values.
-- Run after the block above.
BEGIN;
DELETE FROM transfer_items WHERE transfer_id IN ('a0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-0000000000b2');
DELETE FROM transfers WHERE id IN ('a0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-0000000000b2');
DELETE FROM warehouses WHERE id = 'a0000000-0000-4000-8000-0000000000c1';
INSERT INTO warehouses (id, name, code) VALUES ('a0000000-0000-4000-8000-0000000000c1', 'QA Gudang', 'QAGUD');
INSERT INTO transfers (id, source_warehouse_id, dest_outlet_id, status) VALUES
  ('a0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-000000000001', 'in_transit');
INSERT INTO transfers (id, source_outlet_id, dest_warehouse_id, status) VALUES
  ('a0000000-0000-4000-8000-0000000000b2', 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-0000000000c1', 'in_transit');
INSERT INTO transfer_items (transfer_id, product_id, variant_size, sent_qty) VALUES
  ('a0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-000000000102', '50ml', 6),
  ('a0000000-0000-4000-8000-0000000000b2', 'a0000000-0000-4000-8000-000000000101', '50ml', 3);
COMMIT;
