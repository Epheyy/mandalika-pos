# Tablet app versions + version in Riwayat Login — spec (2026-12-05)

Status: approved by the owner ("Yes, build it", 2026-12-05).

## Why

Before switching on a feature that needs a newer POS bundle (spin wheel needs OTA 2.28.0), the owner must
know every tablet runs it. Today the only trace is Cloud Run logs of `/ota/check`, which carry the version
but no device, outlet or terminal.

## What the tablet already sends (reused)

- `GET /sync/version?deviceId=…`: polled every 20 s while the app is open; authenticated; the device id is
  in the query and the outlet is the active outlet. A 2xx is already the tablet's "last online contact" (A05).
- `POST /auth/login` from the POS: `deviceId` + `outletId` (bound tablets), used by Riwayat Login.
- `POST /ota/check` (Capgo): public, unauthenticated, version only. The POS never sets the Capgo custom id,
  so it names no outlet or terminal. Not used (see Known gap).
- No call carries the app version today (the sync envelope has an unused `appVersion` field).

## Tablet change (POS OTA)

- Read once at boot, bounded, never blocking boot or selling: OTA bundle version from Capgo
  `current().bundle.version` (`builtin` when running the APK's own bundle) and the APK versionCode from
  `App.getInfo().build` (`@capacitor/app` is already in APK 2.3). Off-device (browser, dev) sends nothing.
- Add both as optional query params on the `/sync/version` poll and as optional fields on the POS sign-in.
- New module, passed into the sync engine as an option (not in `native.ts`).

## Server change

- Migration 0116 (additive): `pos_devices` gains `app_version`, `native_version_code`, `version_seen_at`;
  `login_events` gains `app_version`, `native_version_code`.
- On a 2xx `/sync/version` with a device id: update that terminal's `pos_devices` row (device + active
  outlet): `last_seen_at`, plus the version when sent. Only registered terminals. At most once per 5 minutes
  per tablet per server instance, or at once when the version changes. Inline with a short timeout; a failed
  write never fails the poll. Tablets already in the field get "Terakhir terhubung" from the backend release
  on, because they already send the device id.
- Accepted values: version `x.y` to `x.y.z.w` (digits) or `builtin`, at most 32 characters; versionCode
  1..2147483647. Anything else is stored as unknown, never refused.
- `GET /pos/devices` (permission `manage_settings`): one row per tablet (its most recent outlet), scoped to
  the caller's outlets and the header outlet choice like other screens.
- Sign-in decoding is strict, so an old backend would refuse the new login fields (the client then retries
  without them). Releasing the backend first avoids that.

## Backoffice: Pengaturan > Tablet POS (new read-only tab next to Outlet & Gudang)

Summary line, e.g. "Versi terbaru (APK 14): 2.29.0 · 5 dari 6 tablet aktif sudah terbaru".

| Outlet | Terminal | Versi aplikasi | APK | Terakhir terhubung | Status | Terakhir masuk |
|---|---|---|---|---|---|---|
| BSD | AA | 2.29.0 | 14 | 3 menit lalu | Terbaru | Rina |
| LWB | AB | — | 14 | 2 jam lalu | Belum dilaporkan | Andi |

Status rule (behind-first sort):

- **Terbaru**: the updater would offer this tablet nothing (the same check `/ota/check` runs, against the
  newest OTA published for its APK versionCode).
- **Tertinggal (terbaru X)**: the updater would offer it a bundle (an older bundle, or the APK's own bundle).
- **Perlu APK baru**: a newer APK has OTAs (owner 2026-12-05: also when the tablet's own APK still has an older OTA, so it is never counted as up to date).
- **Belum dilaporkan**: connected, but no version yet: it runs an OTA from before this change. Counts as
  NOT up to date.
- **Tidak aktif**: not connected for 7 days. Listed muted, left out of the summary count.

"Terakhir masuk" is the last verified sign-in on that terminal (from Riwayat Login), to help tell tablets
apart. No save bar or unsaved-changes marker on this tab.

## Riwayat Login

New column "Versi aplikasi": POS rows show "2.29.0 · APK 14" ("Bawaan APK · APK 14" for `builtin`); POS rows
from before this release or from old tablets show "Tidak diketahui"; Backoffice rows show "—". The version is
stored for every POS sign-in row that sends it, verified terminal or not (display only).

## Known gap

- Every tablet shows "Belum dilaporkan" until it installs the first OTA that carries this change (2.29.0 if
  nothing else ships first). After that, any tablet showing a version runs at least that OTA, so it also has
  the spin-wheel code from 2.28.0.
- A tablet on an APK versionCode that no OTA targets never gets the reporting OTA and stays "Belum
  dilaporkan" until it gets the newer APK.
- The device id is client-asserted on an authenticated call: a signed-in user at an outlet could mislabel
  that outlet's tablet versions. Display only; accepted.

## Not built

Warning on the spin-wheel form, per-promo minimum version, forcing an update remotely, recording `/ota/check`.

## Release

Gate (5 workflows) → PR → backend (0116) → Backoffice → POS OTA (no APK). Rollback: previous backend
revision (0116 is additive). Migration number: re-check origin before merging (the POS layout session may take
0116 too).
