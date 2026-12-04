-- 0115_promo_spin_wheel.sql — Spin Wheel promotion: a prize wheel earned by buying bundles.
SET LOCAL lock_timeout = '5s';
ALTER TABLE promotions DROP CONSTRAINT promotions_type_check;
ALTER TABLE promotions ADD CONSTRAINT promotions_type_check
  CHECK (type IN ('percentage','fixed','bogo','buy_x_get_y','tiered','bundle','bundle_discount','spin_wheel'));
ALTER TABLE promotions ADD COLUMN spin_wheel_config jsonb;
-- The promotion that granted a prize line. No FK: a deleted promotion must not block or rewrite sales history.
ALTER TABLE order_items ADD COLUMN reward_promotion_id uuid;
-- Kartu Stok finds the spin prize lines through this (promotions -> order_items); covering (index-only) and partial, as most lines are not rewards.
CREATE INDEX order_items_reward_promotion_idx ON order_items (reward_promotion_id) INCLUDE (id) WHERE reward_promotion_id IS NOT NULL;
