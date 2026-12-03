-- 0114: Retur ke Gudang (store-to-warehouse returns). A draft -> submitted -> approved -> sent ->
-- checked_in document of lines with a reason each; sending creates a transfer (outlet -> gudang)
-- and the warehouse check-in receives it, splitting Baik / Rusak / Hilang. One line per SKU (the
-- transfer keys receive by product+size, as PB 0074). Lines keep an FK to products (as PB).
-- inventory_doc_events gets two widened CHECKs, each with its own exact allowance in
-- ledger/doc_events_guard_test.go: doc_type + 'store_return', action + 'sent','checked_in'.
SET LOCAL lock_timeout = '5s';

CREATE TABLE store_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,                          -- doc_sequences kind 'RT'
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','submitted','approved','sent','checked_in','rejected','cancelled')),
  outlet_id uuid NOT NULL REFERENCES outlets(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  note text,
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_by uuid, submitted_at timestamptz,
  decided_by uuid, decided_at timestamptz, decision_note text,
  sent_by uuid, sent_at timestamptz,
  transfer_id uuid UNIQUE REFERENCES transfers(id),
  checked_in_by uuid, checked_in_at timestamptz, check_in_note text,
  cancelled_by uuid, cancelled_at timestamptz,
  CHECK (status NOT IN ('sent','checked_in') OR transfer_id IS NOT NULL),
  CHECK (status <> 'rejected' OR length(btrim(coalesce(decision_note,''))) > 0)
);
CREATE INDEX store_returns_outlet ON store_returns (outlet_id, created_at DESC);
CREATE INDEX store_returns_pending ON store_returns (sent_at) WHERE status = 'sent';

CREATE TABLE store_return_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id uuid NOT NULL REFERENCES store_returns(id) ON DELETE CASCADE,
  position int NOT NULL CHECK (position >= 1),
  product_id uuid NOT NULL REFERENCES products(id), variant_size text NOT NULL,
  qty integer NOT NULL CHECK (qty > 0),
  reason_code text NOT NULL CHECK (reason_code IN ('damaged','wrong_item','wrong_variant','overstock',
    'not_as_ordered','unsellable','defective','near_expiry','other')),
  note text,
  CHECK (reason_code <> 'other' OR length(btrim(coalesce(note,''))) > 0),
  good_qty integer CHECK (good_qty >= 0), damaged_qty integer CHECK (damaged_qty >= 0), missing_qty integer CHECK (missing_qty >= 0),
  CHECK ((good_qty IS NULL AND damaged_qty IS NULL AND missing_qty IS NULL)
      OR (good_qty IS NOT NULL AND damaged_qty IS NOT NULL AND missing_qty IS NOT NULL
          AND good_qty + damaged_qty + missing_qty = qty)),
  UNIQUE (return_id, position),
  UNIQUE (return_id, product_id, variant_size)
);

ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;
ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check
  CHECK (doc_type IN ('stock_count','adjustment_request','requisition','outlet_giveaway','app_setting','stock_io','store_return'));
ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_action_check;
ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_action_check
  CHECK (action IN ('created','updated','submitted','approved','rejected','cancelled','applied','imported',
                    'fulfilled','refulfilled','sent','checked_in'));
