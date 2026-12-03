-- 0110: company-wide dead-stock cut-off (days without a sale before stock counts as dead).
-- Additive: the DEFAULT keeps a rolled-back backend working; the new read/write path owns the column.
SET LOCAL lock_timeout = '5s';

ALTER TABLE app_settings ADD COLUMN dead_stock_days integer NOT NULL DEFAULT 90 CHECK (dead_stock_days BETWEEN 7 AND 365);
