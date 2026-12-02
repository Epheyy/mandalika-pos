-- 0111: Riwayat Login. One row per login attempt (success or failure, with a reason code), read by the
-- Backoffice login history report. No foreign keys: rows must outlive a deleted user or outlet, and
-- user_name / email are snapshots taken at attempt time. Never holds passwords, hashes or tokens.
-- Retention (app_settings.login_history_days, 30-730, default 180) is applied by the app. Additive.
SET LOCAL lock_timeout = '5s';

CREATE TABLE login_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at     timestamptz NOT NULL DEFAULT now(),
  result          text NOT NULL CHECK (result IN ('success', 'failure')),
  reason          text CHECK (reason IN ('wrong_password', 'unknown_email', 'rate_limited',
                                         'account_locked', 'password_changed', 'server_error')),
  CHECK ((result = 'success') = (reason IS NULL)),
  user_id         uuid,
  user_name       text NOT NULL DEFAULT '',
  email           text NOT NULL DEFAULT '',
  app             text NOT NULL CHECK (app IN ('backoffice', 'pos', 'other')),
  outlet_id       uuid,
  device_id       uuid,
  terminal_code   text,
  terminal_status text NOT NULL DEFAULT 'none' CHECK (terminal_status IN ('none', 'verified', 'unverified')),
  CHECK (terminal_status = 'verified' OR (outlet_id IS NULL AND device_id IS NULL AND terminal_code IS NULL)),
  user_agent      text NOT NULL DEFAULT '' CHECK (char_length(user_agent) <= 256),
  ip              text NOT NULL DEFAULT ''
);
CREATE INDEX idx_login_events_occurred ON login_events (occurred_at);
CREATE INDEX idx_login_events_outlet ON login_events (outlet_id, occurred_at) WHERE outlet_id IS NOT NULL;

ALTER TABLE app_settings
  ADD COLUMN login_history_days integer NOT NULL DEFAULT 180 CHECK (login_history_days BETWEEN 30 AND 730);

-- The statements between the markers are data-only and re-runnable by the integration test
-- (TestLoginHistoryPostgres/grants); the migration runner executes the file as one script.
-- migrate:data-begin
-- Grants. No perm_version bump: the grant reaches a tablet at its next token refresh; revocation
-- stays instant through #138.
INSERT INTO user_permissions (user_id, permission)
  SELECT id, 'view_login_history' FROM users WHERE role = 'manager'
  ON CONFLICT DO NOTHING;
INSERT INTO custom_role_permissions (role_id, permission)
  SELECT id, 'view_login_history' FROM custom_roles WHERE name ~* '(manajer|manager)'
  ON CONFLICT DO NOTHING;
-- migrate:data-end
