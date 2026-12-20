-- Neutralise a COPY of production data restored into the staging database (S5).
-- Run once, in one transaction, by scripts/staging/copy-prod-to-staging.sh neutralise (never by hand,
-- never against production: the wrapper refuses a target that matches a production secret).
-- Plan: docs/plans/2026-12-20-staging-plan.md section 1.2.
\set ON_ERROR_STOP on
BEGIN;

-- Already neutralised? (sequence rows move to 90000+; running again would add 90000 a second time.)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM doc_sequences WHERE next_seq >= 90000) THEN
    RAISE EXCEPTION 'doc_sequences already moved up by 90000: this database was neutralised before (refresh the copy first)';
  END IF;
END $$;

-- Top risk: copied OTA rows point at production bundles built with production's API address.
DELETE FROM ota_releases;

-- Production sessions are useless on staging (other JWT secrets).
TRUNCATE refresh_tokens;

-- Copied undelivered ERP documents belong to production; a staging relay would send them too and the
-- ERP would answer 409 IDEMPOTENCY_CONFLICT to whichever system sends second. Delivered history stays.
DELETE FROM erp_outbox WHERE status IN ('pending', 'held', 'sending', 'dead');

-- Receipt codes: the next code is one after the highest (length desc, then code desc). A 3-letter
-- placeholder makes staging hand out STB, STC, ... apart from production's AA, AB, ...
INSERT INTO pos_devices (device_id, outlet_id, code, registered_at)
SELECT gen_random_uuid(), (SELECT id FROM outlets ORDER BY created_at, id LIMIT 1), 'STA', now()
 WHERE EXISTS (SELECT 1 FROM outlets) AND NOT EXISTS (SELECT 1 FROM pos_devices WHERE code = 'STA');

-- Document numbers (every kind the code allocates): staging numbers start at 90001 so they never repeat
-- production's. Rows missing for this and next year start at 90000 (still 5 digits).
UPDATE doc_sequences SET next_seq = next_seq + 90000;
INSERT INTO doc_sequences (kind, year, next_seq)
SELECT k.kind, y.year, 90000
  FROM (VALUES ('SJ'), ('TT'), ('ISJ'), ('ITT'), ('ADJ'), ('PB'), ('SMK'), ('RT')) AS k(kind)
  CROSS JOIN (VALUES (2026), (2027)) AS y(year)
ON CONFLICT (kind, year) DO NOTHING;

-- A production customer's receipt link would open on staging too (ratings keep, link_id becomes NULL).
DELETE FROM receipt_links;
DELETE FROM receipt_test_prints;
TRUNCATE error_logs;

-- Read back: refuse (roll back) unless every neutralisation holds.
DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM ota_releases;
  IF n <> 0 THEN RAISE EXCEPTION 'ota_releases not empty (%)', n; END IF;
  SELECT count(*) INTO n FROM refresh_tokens;
  IF n <> 0 THEN RAISE EXCEPTION 'refresh_tokens not empty (%)', n; END IF;
  SELECT count(*) INTO n FROM erp_outbox WHERE status IN ('pending', 'held', 'sending', 'dead');
  IF n <> 0 THEN RAISE EXCEPTION 'undelivered erp_outbox rows left (%)', n; END IF;
  SELECT count(*) INTO n FROM receipt_links;
  IF n <> 0 THEN RAISE EXCEPTION 'receipt_links not empty (%)', n; END IF;
  IF (SELECT code FROM pos_devices ORDER BY length(code) DESC, code DESC LIMIT 1) IS DISTINCT FROM 'STA' THEN
    RAISE EXCEPTION 'highest device code is not STA';
  END IF;
  SELECT count(*) INTO n FROM doc_sequences WHERE next_seq < 90000;
  IF n <> 0 THEN RAISE EXCEPTION 'doc_sequences below 90000 (%)', n; END IF;
END $$;

COMMIT;
