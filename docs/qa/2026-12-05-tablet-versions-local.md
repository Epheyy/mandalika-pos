# Tablet app versions — local check (2026-12-05)

Branch `claude/tablet-versions` at `f94a2270`, local stack only (fresh compose project `tvtest`, migrations through
0116, a local-only admin, three outlets, 10 demo tablets seeded by SQL). No live system was touched.

## API (localhost:8080)

- POS-origin sign-in with terminal + `appVersion: "2.29.0"`, `nativeVersionCode: "14"` → 200; Riwayat Login row
  `pos 2.29.0 14 verified AA`.
- Sign-in with garbage versions (`2.29` number, `1.5`) → 200, stored as unknown. Unknown field `foo` → 400 (strict decode kept).
- `GET /sync/version?deviceId=…AB&appVersion=2.29.0&nativeVersionCode=14` → 200, row updated; a following poll with
  `appVersion=abc&nativeVersionCode=xyz` → 200, version cleared (ruling R2), last contact kept.
- `GET /pos/devices` (admin, all outlets) → 9 rows (the re-bound tablet shows once, at its newest outlet), summary
  `releases [14: 2.29.0, 13: 2.27.1], activeCount 8, upToDateCount 3`. With `X-Outlet-Id` = LWB → only LWB's 3 tablets.

## Screens (localhost:5174)

- Pengaturan > Tablet POS, all outlets: `tablet-pos-all-outlets.jpg`. Every status shows: Perlu APK baru (APK 12),
  Tertinggal (terbaru 2.29.0) for the APK's own bundle, Belum dilaporkan (no version; and a stale 2.28.0 shown muted),
  Terbaru, Tidak aktif (10 days, muted, out of the count). No save bar, no inputs.
- Header outlet = Outlet LWB: `tablet-pos-outlet-lwb.jpg` (single-release summary line "· 0 dari 3 tablet aktif sudah terbaru").
- Riwayat Login "Versi aplikasi": `riwayat-login-versi.jpg` (`2.29.0 · APK 14`, `Bawaan APK · APK 14`,
  `Tidak diketahui` for POS without a version, `—` for Backoffice/other).
- Browser console: no errors.

## Not checked here

- A real tablet: Capgo `current()` / `App.getInfo()` values over adb (after the OTA).
- The live backend and Backoffice (after release).
