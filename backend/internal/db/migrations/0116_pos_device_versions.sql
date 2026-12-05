-- 0116: Tablet app versions. Each POS tablet reports its OTA bundle version and APK versionCode on the
-- sync poll and at sign-in; pos_devices keeps the latest, login_events keeps the value at attempt time.
-- Values are validated by the app (ota.CleanAppVersion / ParseVersionCode); the CHECKs are a backstop.
-- All columns are nullable (NULL = unknown). Additive: no data rewrite.
SET LOCAL lock_timeout = '5s';

ALTER TABLE pos_devices
  ADD COLUMN app_version          text        CHECK (char_length(app_version) <= 32),
  ADD COLUMN native_version_code  integer     CHECK (native_version_code > 0),
  ADD COLUMN version_seen_at      timestamptz;

ALTER TABLE login_events
  ADD COLUMN app_version          text        CHECK (char_length(app_version) <= 32),
  ADD COLUMN native_version_code  integer     CHECK (native_version_code > 0);
