-- 0121: why a sale was stored without the customer it named (customer_deleted, customer_not_created).
-- NULL = nothing to report, or a sale from before this column. Additive.
SET LOCAL lock_timeout = '5s';

ALTER TABLE orders ADD COLUMN customer_warning_reason text;
