-- 0108: Stok Masuk/Keluar backdating (phase 2). transaction_date is the outlet-local day the
-- stock really moved; backdated is decided at submit (transaction_date < today) and stored.
-- Additive: the DEFAULT lets a rolled-back backend still insert documents; the new write path
-- always sets transaction_date explicitly.
SET LOCAL lock_timeout = '5s';

ALTER TABLE stock_io_documents ADD COLUMN transaction_date date;
ALTER TABLE stock_io_documents ADD COLUMN backdated boolean NOT NULL DEFAULT false;

UPDATE stock_io_documents d
   SET transaction_date = (COALESCE(d.posted_at, d.submitted_at, d.created_at) AT TIME ZONE COALESCE(o.timezone, 'Asia/Jakarta'))::date
  FROM outlets o
 WHERE o.id = d.outlet_id;

ALTER TABLE stock_io_documents ALTER COLUMN transaction_date SET NOT NULL;
ALTER TABLE stock_io_documents ALTER COLUMN transaction_date SET DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date);
