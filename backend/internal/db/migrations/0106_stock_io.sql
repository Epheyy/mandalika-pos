-- 0106: Stok Masuk/Keluar documents. A draft -> pending_approval -> posted document of in/out
-- lines with a reason each; posting writes ledger documents (receipt/adjust/write_off) in one
-- transaction. Lines keep product_id without an FK so history survives a product delete (as 0072).
-- The doc_type CHECK on inventory_doc_events is widened with 'stock_io' (own exact allowance in
-- ledger/doc_events_guard_test.go).
SET LOCAL lock_timeout = '5s';

CREATE TABLE stock_io_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,                          -- doc_sequences kind 'SMK'
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','pending_approval','posted','rejected','cancelled')),
  note text,
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_by uuid, submitted_at timestamptz,
  decided_by uuid, decided_at timestamptz, decision_note text,
  posted_at timestamptz, cancelled_by uuid, cancelled_at timestamptz,
  CHECK (status <> 'posted' OR posted_at IS NOT NULL),
  CHECK (status <> 'rejected' OR length(btrim(coalesce(decision_note,''))) > 0)
);
CREATE INDEX stock_io_documents_outlet ON stock_io_documents (outlet_id, created_at DESC);
CREATE INDEX stock_io_documents_pending ON stock_io_documents (submitted_at) WHERE status = 'pending_approval';

CREATE TABLE stock_io_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES stock_io_documents(id) ON DELETE CASCADE,
  position int NOT NULL CHECK (position >= 1),
  product_id uuid NOT NULL,                             -- no FK: history survives a product delete (as 0072)
  variant_size text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('in','out')),
  qty integer NOT NULL CHECK (qty > 0),
  reason_code text NOT NULL,
  CHECK ((direction = 'in'  AND reason_code IN ('factory_delivery','warranty','found','data_entry','other')) OR
         (direction = 'out' AND reason_code IN ('damaged','expired','lost','tester_sample','gift_promo','data_entry','other'))),
  note text,
  CHECK (reason_code <> 'other' OR length(btrim(coalesce(note,''))) > 0),
  UNIQUE (document_id, position),
  UNIQUE (document_id, product_id, variant_size, direction, reason_code)
);

ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;
ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check
  CHECK (doc_type IN ('stock_count','adjustment_request','requisition','outlet_giveaway','app_setting','stock_io'));
