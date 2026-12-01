-- 0107: go-live stock opname. A stock count has a type: regular (default) or go_live. A completed
-- go_live count writes ledger kind 'opening' (sent to the ERP as the outlet's opening stock) instead
-- of 'count', so it is outlet-only and at most one non-cancelled go-live exists per outlet.
-- Additive only: the previous revision ignores the column and reads every count as regular.
SET LOCAL lock_timeout = '5s';

ALTER TABLE stock_counts ADD COLUMN type text NOT NULL DEFAULT 'regular' CHECK (type IN ('regular','go_live'));
ALTER TABLE stock_counts ADD CONSTRAINT stock_counts_go_live_outlet CHECK (type <> 'go_live' OR outlet_id IS NOT NULL);
CREATE UNIQUE INDEX stock_counts_one_go_live ON stock_counts (outlet_id) WHERE type = 'go_live' AND status <> 'cancelled';
