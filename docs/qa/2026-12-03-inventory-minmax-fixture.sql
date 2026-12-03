-- Local-only fixture for the inventory min/max walkthrough. LOCALHOST ONLY: refuses to run unless the database is the
-- local roletest one (mandalika_pos). Two outlets with realistic product names and ledger rows backdated relative to
-- now(): "QA MM BSD" (first sale 28 days ago, 29 selling days) and "QA MM Bali" (first sale 9 days ago, 10 selling days),
-- plus stock in the existing "QA Gudang" warehouse. No PAR, Maks or settings are set here: the walkthrough sets them.
-- Safe to rerun (it deletes its own rows first); recreate the DB to re-anchor nothing else.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'mandalika_pos' THEN
    RAISE EXCEPTION 'min/max fixture refused: database is %, expected the local mandalika_pos', current_database();
  END IF;
END $$;
BEGIN;
DELETE FROM stock_movements WHERE location_id::text LIKE 'a0000000-0000-4000-8000-0000000002a%';
DELETE FROM outlet_variant_stock WHERE outlet_id::text LIKE 'a0000000-0000-4000-8000-0000000002a%';
DELETE FROM warehouse_variant_stock WHERE product_id::text LIKE 'a0000000-0000-4000-8000-0000000002%';
DELETE FROM product_variants WHERE product_id::text LIKE 'a0000000-0000-4000-8000-0000000002%';
DELETE FROM products WHERE id::text LIKE 'a0000000-0000-4000-8000-0000000002%';
DELETE FROM outlets WHERE id::text LIKE 'a0000000-0000-4000-8000-0000000002a%';

INSERT INTO outlets (id, name, code, timezone, is_active) VALUES
  ('a0000000-0000-4000-8000-0000000002a1', 'QA MM BSD',  'QAMMBSD',  'Asia/Jakarta', true),
  ('a0000000-0000-4000-8000-0000000002a2', 'QA MM Bali', 'QAMMBALI', 'Asia/Makassar', true);

CREATE TEMP TABLE fx (n int, name text, size text, sku text) ON COMMIT DROP;
INSERT INTO fx VALUES
 ( 1, 'Mandalika EDP Amber Oud',          '50ml',   'MDL-EDP-AMBR-50'),
 ( 2, 'Mandalika EDP Vanilla Musk',       '50ml',   'MDL-EDP-VNMS-50'),
 ( 3, 'Flamboyan Extrait Rose Santal',    '30ml',   'FLB-EXT-RSST-30'),
 ( 4, 'Performance Cologne Citrus Noir',  '100ml',  'PRF-COL-CTNR-100'),
 ( 5, 'Mandalika Body Mist Melati',       '100ml',  'MDL-BMS-MLTI-100'),
 ( 6, 'Flamboyan EDP Sandalwood Dream',   '50ml',   'FLB-EDP-SNDW-50'),
 ( 7, 'Mandalika Hair Mist Kopi Susu',    '50ml',   'MDL-HMS-KPSS-50'),
 ( 8, 'Performance EDP Midnight Leather', '50ml',   'PRF-EDP-MDLT-50'),
 ( 9, 'Mandalika Gift Set Trio Classic',  '3x10ml', 'MDL-GFT-TRIO-3X10'),
 (10, 'Flamboyan EDT Bunga Kamboja Segar','50ml',   'FLB-EDT-KMBJ-50'),
 (11, 'Mandalika Limited Edition Extrait de Parfum Collector Series Amber Oud Royale', '100ml', 'MDL-LTD-ROYL-100');

INSERT INTO products (id, name, brand) SELECT ('a0000000-0000-4000-8000-0000000002' || lpad(n::text, 2, '0'))::uuid, name,
  split_part(name, ' ', 1) FROM fx;
INSERT INTO product_variants (product_id, size, price, sku)
  SELECT ('a0000000-0000-4000-8000-0000000002' || lpad(n::text, 2, '0'))::uuid, size, 450000, sku FROM fx;

-- (outlet 1 = BSD, 2 = Bali; product n; stock on hand; units sold in the last 30 days; days since the receipt)
CREATE TEMP TABLE sp (o int, n int, stock int, sold int, rdays int) ON COMMIT DROP;
INSERT INTO sp VALUES
 (1, 1,  8, 58, 40), (1, 2, 30, 29, 40), (1, 3,  3, 14, 40), (1, 4, 40, 87, 40), (1, 5, 25,  0, 40),
 (1, 6, 50,  0,120), (1, 7,  2, 30, 40), (1, 8,  0,  6, 40), (1, 9, 12,  0,120), (1,10,  4, 20, 40),
 (1,11,  5, 40, 40),
 (2, 1,  2, 20, 12), (2, 2, 40,  5, 12), (2, 4,  3, 10, 12), (2, 6, 30,  0,100), (2, 7,  9,  0, 12),
 (2, 9, 10,  0,100), (2,10, 20,  4, 12);

-- ledger rows: one receipt, then (when sold > 0) three sale rows at the outlet's anchor day, half of it and 2 days ago
CREATE TEMP TABLE lg (ord int, o int, n int, kind text, qty int, days int, dk text) ON COMMIT DROP;
INSERT INTO lg SELECT 1, o, n, 'receipt', stock + sold, rdays, 'qamm:' || o || ':' || n || ':r' FROM sp;
INSERT INTO lg SELECT 2, o, n, 'sale', -(sold - 2 * (sold / 3)), CASE o WHEN 1 THEN 28 ELSE 9 END, 'qamm:' || o || ':' || n || ':s1' FROM sp WHERE sold > 0;
INSERT INTO lg SELECT 3, o, n, 'sale', -(sold / 3), CASE o WHEN 1 THEN 14 ELSE 5 END, 'qamm:' || o || ':' || n || ':s2' FROM sp WHERE sold / 3 > 0;
INSERT INTO lg SELECT 4, o, n, 'sale', -(sold / 3), 2, 'qamm:' || o || ':' || n || ':s3' FROM sp WHERE sold / 3 > 0;

INSERT INTO stock_movements (document_id, dedupe_key, kind, location_type, location_id, product_id, variant_size,
                             qty, qty_before, qty_after, ref_type, ref_id, occurred_at, recorded_at)
SELECT gen_random_uuid(), l.dk, l.kind, 'outlet', ('a0000000-0000-4000-8000-0000000002a' || l.o)::uuid,
       ('a0000000-0000-4000-8000-0000000002' || lpad(l.n::text, 2, '0'))::uuid, f.size, l.qty,
       COALESCE(sum(l.qty) OVER (PARTITION BY l.o, l.n ORDER BY l.ord ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0),
       sum(l.qty) OVER (PARTITION BY l.o, l.n ORDER BY l.ord),
       CASE l.kind WHEN 'receipt' THEN 'stock_io' ELSE 'order' END,
       CASE l.kind WHEN 'receipt' THEN NULL ELSE gen_random_uuid() END,
       now() - make_interval(days => l.days), now() - make_interval(days => l.days)
FROM lg l JOIN fx f ON f.n = l.n
ORDER BY l.days DESC, l.ord;

INSERT INTO outlet_variant_stock (outlet_id, product_id, variant_size, stock)
SELECT ('a0000000-0000-4000-8000-0000000002a' || s.o)::uuid, ('a0000000-0000-4000-8000-0000000002' || lpad(s.n::text, 2, '0'))::uuid, f.size, s.stock
FROM sp s JOIN fx f ON f.n = s.n;

-- the source warehouse for the Permintaan Barang walk
INSERT INTO warehouses (id, name, code) VALUES ('a0000000-0000-4000-8000-0000000000c1', 'QA Gudang', 'QAGUD') ON CONFLICT DO NOTHING;
INSERT INTO warehouse_variant_stock (warehouse_id, product_id, variant_size, stock)
SELECT 'a0000000-0000-4000-8000-0000000000c1', ('a0000000-0000-4000-8000-0000000002' || lpad(n::text, 2, '0'))::uuid, size, 500 FROM fx;
COMMIT;
