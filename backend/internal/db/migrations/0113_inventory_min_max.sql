-- 0113: inventory min/max (Stok rendah / Stok berlebih): company reorder settings, an optional
-- outlet lead time, and a per-outlet Maks beside PAR.
-- Additive: the DEFAULTs and nullable columns keep a rolled-back backend working; the new
-- read/write paths own them. PAR <= Maks is enforced in the upsert, not by a CHECK (a CHECK
-- 23514 would break a rolled-back backend's PAR saves).
SET LOCAL lock_timeout = '5s';

ALTER TABLE app_settings
  ADD COLUMN lead_time_days integer NOT NULL DEFAULT 3  CHECK (lead_time_days BETWEEN 1 AND 60),
  ADD COLUMN cover_days     integer NOT NULL DEFAULT 14 CHECK (cover_days BETWEEN 1 AND 90),
  ADD COLUMN safety_days    integer NOT NULL DEFAULT 3  CHECK (safety_days BETWEEN 0 AND 30);
ALTER TABLE outlets ADD COLUMN lead_time_days integer CHECK (lead_time_days BETWEEN 1 AND 60);
ALTER TABLE outlet_variant_stock ADD COLUMN max_level integer CHECK (max_level >= 0);
