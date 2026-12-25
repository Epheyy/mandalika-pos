-- 0120: deleting a customer keeps an empty record. deleted_at marks it; NULL = not deleted.
-- customer_deletions records rows removed from the table itself, so a sale that arrives later can be
-- told apart from a sale whose new customer has not arrived yet. No foreign key on purpose.
-- A deleted customer's personal discount code keeps its row, switched off for good, with a placeholder
-- as its text; retired_code_hash (SHA-256 of the old text) recognises the code on a sale made before
-- the delete. NULL = an ordinary code. Additive.
SET LOCAL lock_timeout = '5s';

ALTER TABLE customers ADD COLUMN deleted_at timestamptz;

ALTER TABLE discount_codes ADD COLUMN retired_code_hash text;
ALTER TABLE discount_codes ADD CONSTRAINT discount_codes_retired_off
  CHECK (retired_code_hash IS NULL OR (NOT is_active AND customer_id IS NOT NULL));
CREATE INDEX idx_discount_code_retired ON discount_codes(retired_code_hash) WHERE retired_code_hash IS NOT NULL;

CREATE TABLE customer_deletions (
  customer_id uuid PRIMARY KEY,
  deleted_at  timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION customers_record_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO customer_deletions (customer_id) VALUES (OLD.id) ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_customers_record_deletion AFTER DELETE ON customers
  FOR EACH ROW EXECUTE FUNCTION customers_record_deletion();

-- Backfill: a tablet-created customer whose creation was stored and whose row is gone was deleted since.
INSERT INTO customer_deletions (customer_id)
SELECT DISTINCT x.id::uuid
  FROM (SELECT outcome->>'orderId' AS id FROM operation_receipts WHERE op_type = 'customer_create') x
 WHERE x.id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.id::text = lower(x.id))
ON CONFLICT DO NOTHING;
