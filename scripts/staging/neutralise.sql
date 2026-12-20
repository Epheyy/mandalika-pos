-- Neutralise a COPY of production data restored into the staging database (S5).
-- Run once, in one transaction, by scripts/staging/copy-prod-to-staging.sh neutralise (never by hand,
-- never against production: the wrapper refuses a target that matches a production secret).
-- Plan: docs/plans/2026-12-20-staging-plan.md section 1.2.
\set ON_ERROR_STOP on
BEGIN;

-- Only a database that scripts/staging/copy-prod-to-staging.sh restore filled carries this marker;
-- production never has it, so this file cannot run there even if pointed at it by mistake.
DO $$
BEGIN
  IF to_regclass('public._staging_copy') IS NULL THEN
    RAISE EXCEPTION 'public._staging_copy is missing: this is not a restored staging copy, refusing';
  END IF;
END $$;

-- Already neutralised? (sequence rows move to 90000+; running again would add 90000 a second time.)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM doc_sequences WHERE next_seq >= 90000) THEN
    RAISE EXCEPTION 'doc_sequences already moved up by 90000: this database was neutralised before (refresh the copy first)';
  END IF;
END $$;

-- Open documents would post to the shared ERP under the SAME document ids production uses (they derive
-- from the copied ids), and the ERP answers 409 to whichever system sends second. Close every open
-- document with plain SQL (no ledger rows, so nothing is enqueued). Stock quantities of the copy stay as
-- copied; it is test data.
UPDATE transfers SET status = 'cancelled', cancelled_at = now() WHERE status IN ('draft', 'in_transit');
UPDATE ingredient_transfers SET status = 'cancelled' WHERE status IN ('draft', 'in_transit');
UPDATE stock_io_documents SET status = 'cancelled', cancelled_at = now() WHERE status IN ('draft', 'pending_approval');
UPDATE stock_counts SET status = 'cancelled' WHERE status IN ('planned', 'in_progress', 'pending_approval');
UPDATE store_returns SET status = 'cancelled', cancelled_at = now() WHERE status IN ('draft', 'submitted', 'approved', 'sent');
UPDATE stock_requisitions SET status = 'cancelled', cancelled_at = now() WHERE status IN ('draft', 'submitted', 'approved');
UPDATE stock_adjustment_requests SET status = 'cancelled' WHERE status = 'pending_approval';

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

-- Number sequences that live outside doc_sequences (transfer TRF-, ingredient transfer ITRF-, the short
-- order number fallback MND-): move staging's counters apart from production's too.
SELECT setval('transfer_no_seq', nextval('transfer_no_seq') + 90000);
SELECT setval('ingredient_transfer_no_seq', nextval('ingredient_transfer_no_seq') + 90000);
SELECT setval('order_no_seq', nextval('order_no_seq') + 90000);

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
  SELECT count(*) INTO n FROM receipt_test_prints;
  IF n <> 0 THEN RAISE EXCEPTION 'receipt_test_prints not empty (%)', n; END IF;
  SELECT count(*) INTO n FROM error_logs;
  IF n <> 0 THEN RAISE EXCEPTION 'error_logs not empty (%)', n; END IF;
  SELECT (SELECT count(*) FROM transfers WHERE status IN ('draft', 'in_transit'))
       + (SELECT count(*) FROM ingredient_transfers WHERE status IN ('draft', 'in_transit'))
       + (SELECT count(*) FROM stock_io_documents WHERE status IN ('draft', 'pending_approval'))
       + (SELECT count(*) FROM stock_counts WHERE status IN ('planned', 'in_progress', 'pending_approval'))
       + (SELECT count(*) FROM store_returns WHERE status IN ('draft', 'submitted', 'approved', 'sent'))
       + (SELECT count(*) FROM stock_requisitions WHERE status IN ('draft', 'submitted', 'approved'))
       + (SELECT count(*) FROM stock_adjustment_requests WHERE status = 'pending_approval') INTO n;
  IF n <> 0 THEN RAISE EXCEPTION 'open documents left (%)', n; END IF;
  IF (SELECT code FROM pos_devices ORDER BY length(code) DESC, code DESC LIMIT 1) IS DISTINCT FROM 'STA' THEN
    RAISE EXCEPTION 'highest device code is not STA';
  END IF;
  SELECT count(*) INTO n FROM doc_sequences WHERE next_seq < 90000;
  IF n <> 0 THEN RAISE EXCEPTION 'doc_sequences below 90000 (%)', n; END IF;
END $$;

COMMIT;
