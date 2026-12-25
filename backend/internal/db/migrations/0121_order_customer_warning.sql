-- 0121: why a sale was stored without the customer it named (customer_deleted, customer_not_created).
-- NULL = nothing to report, or a sale from before this column. applied_discount_code_rows maps each code
-- text in applied_discount_codes to the discount_codes row the sale used, so that a later code with the
-- same text is not taken for it. NULL = not known. Additive.
SET LOCAL lock_timeout = '5s';

ALTER TABLE orders ADD COLUMN customer_warning_reason text;
ALTER TABLE orders ADD COLUMN applied_discount_code_rows jsonb;
