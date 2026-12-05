# Tablet app versions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each POS tablet reports its OTA bundle version and APK versionCode on the 20 s `/sync/version` poll and on sign-in. The Backoffice shows a read-only **Pengaturan > Tablet POS** list (version, status, last contact, last sign-in) and a **Versi aplikasi** column in Riwayat Login.

**Architecture:** Migration 0116 adds version columns to `pos_devices` and `login_events`. `SyncVersion` updates the caller's registered `pos_devices` row inline: throttled in memory, at most 2 s, and a failure never fails the poll. Login stores the version on POS rows. `GET /pos/devices` computes each tablet's status in Go by reusing `ota.Decide` against the newest release per native code. The POS reads Capgo `current()` and `App.getInfo()` once, bounded, in a new module. That module feeds a getter option of the sync engine and the login call.

**Tech Stack:** Go (chi, pgx), OpenAPI-first codegen (`go run ./cmd/codegen`, openapi-typescript into `packages/api`), PostgreSQL 18, React + Tailwind (Backoffice, POS), Capacitor 8 (`@capacitor/app` 8.1.0, `@capgo/capacitor-updater` 8.50.2), Vitest.

**Spec:** `docs/plans/2026-12-05-tablet-versions-spec.md` (APPROVED 2026-12-05; not reopened here).

## Global Constraints

- **Migration `0116_pos_device_versions.sql`.** The latest on the base (34d772a3) is 0115. Re-check `origin/prod-hardening` right before merge and rename if 0116 is taken. Start with `SET LOCAL lock_timeout = '5s';`. Additive only:
  - `pos_devices`: `app_version text NULL CHECK (char_length(app_version) <= 32)`, `native_version_code integer NULL CHECK (native_version_code > 0)`, `version_seen_at timestamptz NULL`.
  - `login_events`: `app_version text NULL CHECK (char_length(app_version) <= 32)`, `native_version_code integer NULL CHECK (native_version_code > 0)`.
- **Accepted values:** version `^[0-9]+(\.[0-9]+){1,3}$` or the literal `builtin`, at most 32 chars. versionCode 1..2147483647. Anything else is stored as NULL. It is never refused and never fails a request.
- **Wire names (exact):** query params `appVersion`, `nativeVersionCode` on `GET /api/v1/sync/version`; login body fields `appVersion` (string) and `nativeVersionCode` (number).
- **Sync write:** happens on a 2xx `/sync/version` with a uuid `deviceId`.
  - It runs `UPDATE pos_devices` for (deviceId, `c.outletID`) only. Never an insert.
  - It always sets `last_seen_at=now()`. When either version param is present it also sets `app_version`, `native_version_code` (NULL if invalid) and `version_seen_at=now()`. With no version params the version columns are left untouched.
  - Throttle (in memory, per instance): write when the key is new, the version changed, or the last attempt is at least 5 min old. Map bounded at 4096 keys (cleared when full).
  - The write runs inline with a 2 s timeout, using `context.WithoutCancel`. It finishes before the response is written; no goroutine.
  - A failed write logs one `slog.Warn("pos_device_seen_failed", …)` and never changes the poll response.
- **Login:** `loginReq` gains `AppVersion`/`NativeVersionCode` as **`json.RawMessage`**. The decode is strict (`httpx.Decode`, DisallowUnknownFields), so a typed `int` would turn `"14"`/`1.5` into a 400. The values are stored only when `ev.App == AppPOS` and valid, for verified and unverified rows alike.
- **`GET /api/v1/pos/devices`:** needs permission `manage_settings`, uses the standard envelope `{data:{summary,devices}}` and the outlet scope from `scope(r)`.
  - One row per `device_id`: its most recent outlet by `COALESCE(last_seen_at, registered_at)`, picked across ALL outlets first, then filtered by scope.
  - Row fields: `deviceId, outletId, outletName, code, appVersion|null, nativeVersionCode|null, lastSeenAt|null, versionSeenAt|null, status, latestVersion|null, active, lastUserName|null`.
- **Status (Go, platform `android`):**
  - **`needs_apk`:** a release exists for a higher code (owner 2026-12-05, Task 8: also when the tablet's own code has an older release).
  - **`unreported`:** the version or the code is NULL, or the version is stale (`lastSeenAt - versionSeenAt > 15 min`).
  - **`behind`:** `ota.Decide(latest, appVersion, "").URL != ""`.
  - **`up_to_date`:** anything else.
  - **active:** `COALESCE(last_seen_at, registered_at) >= now() - 7 days`. Inactive rows are listed but left out of the summary counts. No new semver code.
- **Indonesian copy, verbatim:**
  - Tab: `Tablet POS` (path `tablet-pos`).
  - Columns: `Outlet` · `Terminal` · `Versi aplikasi` · `APK` · `Terakhir terhubung` · `Status` · `Terakhir masuk`.
  - Status labels: `Terbaru`, `Tertinggal (terbaru {x})`, `Perlu APK baru`, `Belum dilaporkan`, `Tidak aktif`.
  - Builtin bundle: `Bawaan APK`.
  - Summary: `Versi terbaru (APK {code}): {version} · {n} dari {m} tablet aktif sudah terbaru`.
  - Riwayat Login column `Versi aplikasi`: `2.29.0 · APK 14`, `Bawaan APK · APK 14`, POS without a version `Tidak diketahui`, Backoffice/other rows `—`.
- **POS files touched (only):** new `apps/pos/src/appVersion.ts` (+ test), `apps/pos/src/auth.tsx`, `apps/pos/src/lib/apiClient.login.test.ts`, `apps/pos/src/cashier/SyncProvider.tsx` (one option line), `packages/sync/src/engine.ts`, `packages/api/src/client.ts`. **Do not touch** `native.ts`, `CashierScreen.tsx` or any cashier layout file. Leave the sync envelope's `appVersion` field (`ActorContext`) alone.
- **POS ships by OTA only** (`make ota-release VERSION=x.y.z`); no native change, no APK. No `package.json` change is expected (any change ships with `pnpm-lock.yaml`).
- **OpenAPI first, per task:** edit `backend/api/openapi.yaml`, then `cd backend && go run ./cmd/codegen` and `corepack pnpm --filter @mandalika/api gen`. Each backend task commits its own spec slice, so `corepack pnpm gen:check` and `cd backend && go run ./cmd/codegen -check` pass at every commit.
- **CI registration:**
  - All new DB subtests go inside the existing LH gate `TestLoginHistoryPostgres` (port 26491), so **no `scripts/ci/postgres_gate.py` change**. Run it with `python scripts/ci/postgres_gate.py --go-runner docker --only LH --output artifacts/postgres/lh.json`.
  - No test is added in `backend/internal/api` or `backend/internal/codegen`, so **no `scripts/ci/codegen_gate.py` change**. The new nullable fields are scalars, so `TestApprovedNullableFields` is unaffected.
- **Per-task gates:**
  - backend: `cd backend && go test ./... && go vet ./... && gofmt -l .` (prints nothing);
  - POS: `corepack pnpm --filter @mandalika/pos test`;
  - sync: `corepack pnpm --filter @mandalika/sync test`;
  - Backoffice: `corepack pnpm --filter @mandalika/backoffice test`;
  - types: `corepack pnpm typecheck:ci`.
- **Final gate:** `corepack pnpm quality:ci`, plus the LH Postgres gate.
- **Files and commits:** UTF-8 without BOM, LF. `git add` and `git commit` are separate commands; never `--no-verify`. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Execution:** a Sonnet 5.5 (medium) implementer per task, then an Opus 5.5 (high) review per task (the work touches sync, auth and generated types).

## Review Focus

1. **The 20 s poll hits the DB every time, or a slow or failed write delays or fails the poll.** This covers unregistered ids, DB outages and old tablets with no params. Task 2: `TestDeviceSeenThrottle*`, `TestNoteDeviceSeenFailureKeepsResponse`, and LH `sync_version_touch/unregistered_no_insert`.
2. **Garbage, oversized or wrongly typed versions refuse a sign-in or break a CHECK,** which drops the whole login_events row. Task 1 `TestCleanAppVersion`, and LH `tablet_version_checks`. Task 3 `TestLoginVersionGarbageStillSignsIn`.
3. **Status is wrong on edge releases:**
   - a rollback publish (latest lower than the device) must not count as behind;
   - `builtin` must count as behind;
   - a code with no release and no higher one must be up to date;
   - a NULL code must be unreported.
   Task 4 `TestDeviceStatus`.
4. **A tablet re-bound to another outlet** (two `pos_devices` rows) shows twice or under the old outlet, or a covered manager sees another outlet's tablet. Task 4 LH `pos_devices_list/rebound_one_row` and `/manager_scope`.
5. **The Tablet POS tab trips the Settings unsaved-changes guard or marks itself dirty,** or ignores the header outlet. Task 6 `TabletPosSection.test.tsx`.

## Rulings (Claude, 2026-12-05; the owner can overrule)

| # | Ruling | Cost if wrong |
|---|---|---|
| R1 | Stale version: a tablet that still polls but no longer sends versions (rolled back to a pre-reporting bundle) shows `unreported` once `last_seen_at` is more than 15 min past `version_seen_at`. The stored values are still returned. | A rolled-back tablet would otherwise look "Terbaru" forever. |
| R2 | Version sent but invalid → `app_version`/`native_version_code` set to NULL (not "keep previous"). | One unreadable report blanks the column until the next valid one. |
| R3 | The sign-in sends the version **also from unbound tablets** (no device fields). The client's single 400-retry now covers any extras. | One extra request against an old backend only. |
| R4 | (Replaced by Task 8, owner 2026-12-05: `releases` holds only the highest native code that has a release.) Originally: the highest native code that has a release, plus every code that has a release and is reported by an active in-scope tablet, newest code first. Counts are fleet-wide over active in-scope tablets. `unreported` and `needs_apk` count as not up to date. | Codes no tablet uses are hidden. |
| R5 | A 4-part version (`2.29.0.1`) is accepted and stored. `Decide` cannot parse it, so it shows `up_to_date`, the same as the updater. | Matches what the tablet would actually be offered. |
| R6 | Server-side sort: active first; within that `needs_apk`, `behind`, `unreported`, `up_to_date`; then outlet name, then code. Inactive rows follow in the same order. | Display only. |
| R7 | Builtin: the POS reports `builtin` whenever `current().bundle.id === 'builtin'` (Capgo `BundleInfo.ID_BUILTIN`), whatever `bundle.version` says. | The builtin version string from Capgo would otherwise vary. |

---

### Task 1: Migration 0116 and version parsing helpers

**Files:**
- Create: `backend/internal/db/migrations/0116_pos_device_versions.sql`
- Create: `backend/internal/ota/appversion.go`, `backend/internal/ota/appversion_test.go`
- Modify: `backend/internal/handlers/login_history_integration_test.go` (subtest `tablet_version_checks`)

**Interfaces:**
- Produces (package `ota`):
  - `type ReportedVersion struct { AppVersion *string; NativeVersionCode *int }` (nil = unknown)
  - `func CleanAppVersion(s string) (string, bool)`
  - `func ReportedFromQuery(q url.Values) (v ReportedVersion, sent bool)`: `sent` is true when either key is present
  - `func ReportedFromJSON(appVersion, nativeVersionCode json.RawMessage) ReportedVersion`: the code goes through the existing `ParseVersionCode`; `appVersion` must be a JSON string

- [ ] **Step 1: Write failing tests** in `appversion_test.go`:
  - `TestCleanAppVersion` (table):
    - accepted unchanged: `"2.29.0"`, `"2.1"`, `"1.2.3.4"`, `"builtin"`
    - rejected (`false`): `""`, `"2"`, `"2.29.0-beta"`, `"v2.29.0"`, `" 2.29.0"`, `"1.2.3.4.5"`, `"Builtin"`, and the 33-char, otherwise valid `strings.Repeat("1", 29)+".0.0"` (the 32-char `strings.Repeat("1", 28)+".0.0"` is accepted)
  - `TestReportedFromQuery`:
    - `appVersion=2.29.0&nativeVersionCode=14` → both set, `sent=true`
    - no keys → `sent=false`, both nil
    - `appVersion=x&nativeVersionCode=0` → `sent=true`, both nil
    - `nativeVersionCode=2147483648` → nil
  - `TestReportedFromJSON`:
    - `"2.29.0"`, `14` → set
    - `"14"` as the code → 14
    - `1.5`, `null`, absent, `2.29` (number) as the version → nil, never a panic
- [ ] **Step 2: Run** `cd backend && go test ./internal/ota -run 'TestCleanAppVersion|TestReported' -v`. Expected: FAIL (undefined).
- [ ] **Step 3: Implement** `appversion.go` (one compiled regexp plus the `builtin` literal, `len(s) <= 32`). Write the migration exactly as in Global Constraints.
- [ ] **Step 4: Add LH subtest `tablet_version_checks`**. It uses raw SQL with the existing `mustFail` (SQLSTATE 23514):
  - each of these fails: `pos_devices.app_version` of 33 chars, `native_version_code = 0`, `login_events.native_version_code = -1`
  - 32 chars and 2147483647 succeed
- [ ] **Step 5: Run** `go test ./internal/ota -v` (PASS), then the LH gate command (PASS).
- [ ] **Step 6: Commit** `feat(backend): migration 0116 and tablet version parsing`.

### Task 2: Record the tablet on `/sync/version`

**Files:**
- Create: `backend/internal/handlers/pos_device_seen.go`, `backend/internal/handlers/pos_device_seen_test.go`
- Modify: `backend/internal/handlers/sync.go` (`SyncVersion`, after the successful `Sync.Version`, before `writeJSON`)
- Modify: `backend/internal/handlers/handlers.go` (fields)
- Modify: `backend/internal/write/device.go` (new method)
- Modify: `backend/api/openapi.yaml` (`/api/v1/sync/version` params) and the regenerated `api.gen.go`/`schema.d.ts`
- Test: LH subtest `sync_version_touch`

**Interfaces:**
- Consumes: `ota.ReportedFromQuery`, `ota.ReportedVersion` (Task 1)
- Produces:
  - `func (r *write.Repo) TouchPOSDevice(ctx context.Context, deviceID, outletID string, v ota.ReportedVersion, sent bool) (matched bool, err error)`
  - `type deviceSeenThrottle struct` with `func (t *deviceSeenThrottle) allow(key, version string, now time.Time) bool`. Constants `deviceSeenEvery = 5 * time.Minute`, `deviceSeenMaxKeys = 4096`, `deviceSeenTimeout = 2 * time.Second`.
  - `func (h *Handlers) noteDeviceSeen(r *http.Request, outletID string)`
  - Handlers fields: `seen deviceSeenThrottle` and `deviceSeen func(ctx context.Context, deviceID, outletID string, v ota.ReportedVersion, sent bool) error` (tests only; nil → `h.Write.TouchPOSDevice`; nil `h.Write` → skip)

- [ ] **Step 1: Write failing tests** in `pos_device_seen_test.go` (no DB):
  - `TestDeviceSeenThrottleNewKeyThenQuiet`: first `allow` is true; the same key and version 20 s later is false.
  - `TestDeviceSeenThrottleVersionChange`: `""` then `"2.29.0/14"` 20 s later → true.
  - `TestDeviceSeenThrottleFiveMinutes`: same version at +4m59s → false, at +5m → true.
  - `TestDeviceSeenThrottleBounded`: after 4097 distinct keys the map length is ≤ 4096.
  - `TestNoteDeviceSeenSkipsNonUUID`: `deviceId=abc` → fake recorder never called.
  - `TestNoteDeviceSeenOldTablet`: no version params → recorder called with `sent=false`.
  - `TestNoteDeviceSeenFailureKeepsResponse`: the recorder returns an error → `noteDeviceSeen` returns normally, and a second call within 5 min does not call it (the attempt was recorded).
  - `TestNoteDeviceSeenTimeout`: the recorder's ctx has a deadline ≤ 2 s and is not cancelled by the request ctx.
- [ ] **Step 2: Run** `go test ./internal/handlers -run 'TestDeviceSeen|TestNoteDeviceSeen' -v`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The throttle key is `canonical(deviceId)+"|"+outletID`. The version string for comparison is `appVersion+"/"+code`, using `""` for nil.
  - Mark the attempt before writing, so a failure or a zero-row update is also throttled.
  - `TouchPOSDevice` is one `UPDATE pos_devices SET last_seen_at=now()[, app_version=$3, native_version_code=$4, version_seen_at=now() when sent] WHERE device_id=$1 AND outlet_id=$2`.
  - Call `h.noteDeviceSeen(r, c.outletID)` in `SyncVersion` between the error check and `writeJSON`.
  - OpenAPI: add the optional query params `appVersion` (`type: string, maxLength: 32`) and `nativeVersionCode` (`type: integer, minimum: 1, maximum: 2147483647`). Describe them as "invalid values are ignored, never refused". Regenerate both outputs.
- [ ] **Step 4: Add LH subtest `sync_version_touch`.** Use a registered device plus `GET /sync/version` through the real handler, as other gates do.
  - `with_version`: row gets `2.29.0`/14, `version_seen_at` not null.
  - `old_tablet`: no params → `last_seen_at` set, version columns unchanged.
  - `invalid_sent`: `appVersion=x` → NULL.
  - `unregistered_no_insert`: a fresh uuid → 200 and `count(*)` unchanged.
  - `other_outlet_untouched`: a device with rows at A and B; a poll at A leaves B's `last_seen_at` NULL.
- [ ] **Step 5: Run** the backend per-task gate, the LH gate, `corepack pnpm gen:check` and `cd backend && go run ./cmd/codegen -check`. All PASS.
- [ ] **Step 6: Commit** `feat(backend): record tablet version and last contact on sync poll`.

### Task 3: Version on sign-in and in login events

**Files:**
- Modify: `backend/internal/auth/handlers.go` (`loginReq`, ~59)
- Modify: `backend/internal/auth/loginevents.go` (`LoginEvent`)
- Modify: `backend/internal/auth/loginevents_record.go` (`recordLogin`)
- Modify: `backend/internal/auth/loginevents_store.go` (INSERT `$13,$14`)
- Modify: `backend/internal/read/login_events.go` (`loginEventObj` adds `'appVersion',l.app_version,'nativeVersionCode',l.native_version_code`)
- Modify: `backend/api/openapi.yaml`: the login requestBody gets `appVersion: {type: string}` and `nativeVersionCode: {type: integer}`; `LoginEvent` gets `appVersion: {type: string, nullable: true}` and `nativeVersionCode: {type: integer, nullable: true}`. Both are optional. Regenerate.
- Test: `backend/internal/auth/loginevents_handler_test.go`, LH subtest `login_app_version`

**Interfaces:**
- Consumes: `ota.ReportedFromJSON` (Task 1)
- Produces: `LoginEvent.AppVersion *string`, `LoginEvent.NativeVersionCode *int`; TS `LoginEvent.appVersion?: string | null`, `nativeVersionCode?: number | null`

- [ ] **Step 1: Write failing tests** in `loginevents_handler_test.go`, using the existing fake sink and a native Origin for POS:
  - `TestLoginStoresAppVersionForPOS`: `{"appVersion":"2.29.0","nativeVersionCode":14}` → the event has `2.29.0`/14.
  - `TestLoginStoresVersionWithoutTerminal`: same body, no deviceId → stored, `TerminalStatus == "none"`.
  - `TestLoginVersionGarbageStillSignsIn`: `appVersion: 2.29` (number), `nativeVersionCode: "abc"`, then `1.5` → 200, both nil.
  - `TestLoginIgnoresVersionForBackoffice`: Backoffice Origin → both nil.
  - `TestLoginStillRejectsUnknownField`: `{"foo":1}` → 400 (strictness kept).
- [ ] **Step 2: Run** `go test ./internal/auth -run 'TestLogin.*Version|TestLoginStillRejects' -v`. Expected: FAIL.
- [ ] **Step 3: Implement.** `loginReq` adds ``AppVersion json.RawMessage `json:"appVersion,omitempty"` `` and ``NativeVersionCode json.RawMessage `json:"nativeVersionCode,omitempty"` ``. `recordLogin` fills them only when `ev.App == AppPOS`. Do the OpenAPI edit and regenerate.
- [ ] **Step 4: Add LH subtest `login_app_version`.** Use `RecordLoginEvent` with a version, then `GET /login-events`: the JSON row has `appVersion:"2.29.0"`, `nativeVersionCode:14`; a row without one has both `null`.
- [ ] **Step 5: Run** the backend gate, the LH gate, `gen:check` and `codegen -check`. All PASS.
- [ ] **Step 6: Commit** `feat(backend): store tablet app version on POS sign-ins`.

### Task 4: `GET /pos/devices` with status and summary

**Files:**
- Create: `backend/internal/ota/status.go`, `backend/internal/ota/status_test.go`
- Create: `backend/internal/read/pos_devices.go`
- Modify: `backend/internal/read/ota.go` (`LatestOtaReleases`)
- Create: `backend/internal/handlers/pos_devices_list.go`, `backend/internal/handlers/pos_devices_list_test.go`
- Modify: `backend/internal/server/server.go` (`r.Get("/pos/devices", h.ListPOSDevices)` inside the `manage_settings` group, ~445)
- Modify: `backend/api/openapi.yaml` (path `/api/v1/pos/devices` GET, operationId `listPosDevices`; schemas `PosDevice`, `PosDeviceRelease`, `PosDeviceSummary`, `PosDeviceList`, `PosDeviceListResponse`); regenerate
- Modify: `packages/api/src/client.ts` (types and method)
- Test: LH subtest `pos_devices_list`

**Interfaces:**
- Produces:
  - In `ota`: `const StatusUpToDate, StatusBehind, StatusNeedsAPK, StatusUnreported = "up_to_date", "behind", "needs_apk", "unreported"` and `func DeviceStatus(v ReportedVersion, latest map[int]Release) (status string, latestVersion *string)`.
  - `func (r *read.Repo) LatestOtaReleases(ctx context.Context, platform string) (map[int]ota.Release, error)`. It runs `SELECT DISTINCT ON (native_version_code) … WHERE platform=$1 AND native_version_code IS NOT NULL ORDER BY native_version_code, created_at DESC`, which is the same "newest by created_at" as `LatestOtaRelease`.
  - `type read.POSDeviceRow struct { DeviceID, OutletID, OutletName, Code string; AppVersion *string; NativeVersionCode *int; LastSeenAt, VersionSeenAt *time.Time; RegisteredAt time.Time; LastUserName *string }`
  - `func (r *read.Repo) POSDevices(ctx context.Context, sc read.Scope) ([]read.POSDeviceRow, error)`
  - `func buildPOSDeviceList(rows []read.POSDeviceRow, latest map[int]ota.Release, now time.Time) api.PosDeviceList`
  - `func (h *Handlers) ListPOSDevices(w http.ResponseWriter, r *http.Request)`
  - TS: `export type PosDevice = S['PosDevice']`, `export type PosDeviceSummary = S['PosDeviceSummary']`, `export type PosDeviceList = S['PosDeviceList']`, `listPosDevices: () => Promise<PosDeviceList>`

- [ ] **Step 1: Write failing `TestDeviceStatus`** (table). `latest` = {13: `2.27.1`, 14: `2.29.0`}. Rows show (version, code) → expected status, latestVersion:

  | Version | Code | Status | latestVersion |
  |---|---|---|---|
  | `2.29.0` | 14 | up_to_date | `2.29.0` |
  | `2.28.0` | 14 | behind | `2.29.0` |
  | `2.30.0` | 14 (rollback) | up_to_date | `2.29.0` |
  | `builtin` | 14 | behind | `2.29.0` |
  | `2.27.1` | 13 | up_to_date | `2.27.1` |
  | nil | 14 | unreported | `2.29.0` |
  | `2.29.0` | nil | unreported | nil |
  | any | 12, latest has only {13, 14} | needs_apk | nil |
  | any | 15, nothing higher | up_to_date | nil |
  | `1.2.3.4` | 14 | up_to_date | `2.29.0` |
  | `2.29.0` | 14, empty map | up_to_date | nil |

- [ ] **Step 2: Write failing `TestBuildPOSDeviceList`.** Fixed `now`.
  - `stale_version_unreported`: lastSeen = versionSeen + 16 min → `unreported`; +14 min → computed normally.
  - `inactive_after_7_days`: lastSeen = now − 7d − 1s → `active=false`. A NULL lastSeen falls back to registeredAt.
  - `summary_counts_active_only`: 3 active (up_to_date, behind, unreported) + 1 inactive up_to_date → `activeCount 3, upToDateCount 1`.
  - `summary_releases`: the highest code plus reported codes, newest first.
  - `sort_behind_first`: the R6 order.
- [ ] **Step 3: Run** `go test ./internal/ota ./internal/handlers -run 'TestDeviceStatus|TestBuildPOSDeviceList' -v`. Expected: FAIL.
- [ ] **Step 4: Implement.** `DeviceStatus` calls `Decide(&rel, *v.AppVersion, "")`.
  - `POSDevices` SQL: a CTE `DISTINCT ON (d.device_id) … ORDER BY d.device_id, COALESCE(d.last_seen_at, d.registered_at) DESC`, joined to `outlets` for the name.
  - Scope is applied after the DISTINCT ON: `sc.CrossAll` → all; else `outlet_id = sc.OutletID::uuid`. `read.NoOutlet` → empty, fail closed.
  - `LEFT JOIN LATERAL (SELECT user_name FROM login_events WHERE result='success' AND app='pos' AND terminal_status='verified' AND device_id=… AND outlet_id=… ORDER BY occurred_at DESC LIMIT 1)`.
  - The handler uses `scope(r)` and loads `LatestOtaReleases(ctx, "android")`, then `writeJSON(200, api.PosDeviceListResponse{Data: …})`.
  - OpenAPI: `status` enum `[up_to_date, behind, needs_apk, unreported]`. Nullable scalars as listed in Global Constraints. 403 → `Forbidden`. Regenerate, then add the TS client method.
- [ ] **Step 5: Add LH subtest `pos_devices_list`.** Seed devices, releases and login rows in SQL, then call through the router with `RequirePermission("manage_settings")`.
  - `rebound_one_row`: a device at A (older) and B (newer) → one row with outlet B.
  - `manager_scope`: a manager with `manage_settings` covering A only, header A → B's tablets absent.
  - `admin_all`: no header → every device.
  - `last_user_name`: the newest verified POS success wins; failures and unverified rows are ignored.
  - `forbidden_without_perm`: → 403.
- [ ] **Step 6: Run** the backend gate, the LH gate, `gen:check`, `codegen -check` and `corepack pnpm typecheck:ci`. All PASS.
- [ ] **Step 7: Commit** `feat(backend): list POS tablets with app version status`.

### Task 5: POS reports its version (reader, sync poll, sign-in)

**Files:**
- Create: `apps/pos/src/appVersion.ts`, `apps/pos/src/appVersion.test.ts`
- Modify: `packages/api/src/client.ts` (`login` signature ~418/1017, `AppVersionInfo`)
- Modify: `packages/sync/src/engine.ts` (`SyncEngineOptions` ~236, constructor ~480, `checkVersion` ~967)
- Create: `packages/sync/src/engine.app-version.test.ts`
- Modify: `apps/pos/src/cashier/SyncProvider.tsx` (options object ~123: add `appVersion: currentAppVersion`, nothing else)
- Modify: `apps/pos/src/auth.tsx` (~152)
- Test: `apps/pos/src/lib/apiClient.login.test.ts`

**Interfaces:**
- Produces:
  - In `@mandalika/api`: `export interface AppVersionInfo { appVersion?: string; nativeVersionCode?: number }` and `login(email: string, password: string, device?: { deviceId: string; outletId: string }, version?: AppVersionInfo | null): Promise<AuthData>`.
  - In `appVersion.ts`: `export const APP_VERSION_TIMEOUT_MS = 1500`, `export function readAppVersion(): Promise<AppVersionInfo | null>` (memoized, never rejects), `export function currentAppVersion(): AppVersionInfo | null` (synchronous; starts the read on first call), `export function resetAppVersionForTests(): void`.
  - `SyncEngineOptions.appVersion?: () => AppVersionInfo | null` and an exported pure `versionPollPath(deviceId: string, info: AppVersionInfo | null): string`.

- [ ] **Step 1: Write failing `appVersion.test.ts`.** Mock `@capacitor/core`, `@capacitor/app` and `@capgo/capacitor-updater`.
  - `off-device resolves null and never imports the plugins`.
  - `native reports the bundle version and the APK build as a number` (`{bundle:{id:'abc',version:'2.29.0'}}` and `build:'14'` → `{appVersion:'2.29.0', nativeVersionCode:14}`).
  - `builtin id reports builtin` (`{id:'builtin',version:'2.3'}` → `appVersion:'builtin'`).
  - `a non-integer build is left out` (`'14a'` → no `nativeVersionCode`).
  - `one plugin failing keeps the other`.
  - `hung plugins resolve null after 1500 ms; one hung plugin keeps the other value` (fake timers).
  - `memoized: plugins are called once across readAppVersion and currentAppVersion`.
- [ ] **Step 2: Write failing `engine.app-version.test.ts`:**
  - `no getter keeps the exact old path` (`/api/v1/sync/version?deviceId=<enc>`).
  - `getter returning null keeps the exact old path`.
  - `adds both params, URL-encoded` (`&appVersion=2.29.0&nativeVersionCode=14`).
  - `only the present field is added`.
  - `a throwing getter still polls with the old path`.
- [ ] **Step 3: Extend `apiClient.login.test.ts`:**
  - `sends the version with the device fields` (body has `appVersion`, `nativeVersionCode`).
  - `sends the version without a device` (R3).
  - `a 400 with only version extras retries once with exactly { email, password }`.
  - Rename the existing no-device test to `without a device or version there is one request, and a 400 is not retried`.
- [ ] **Step 4: Run** the POS and sync tests. Expected: FAIL.
- [ ] **Step 5: Implement.**
  - The reader dynamically imports the plugins only when `Capacitor.isNativePlatform()`. It runs `CapacitorUpdater.current()` and `App.getInfo()` in parallel, each raced against its own 1500 ms timer, inside try/catch.
  - The engine reads the getter in a try/catch at each `checkVersion` and builds the path with `versionPollPath`.
  - `login` sends `{email, password, ...device, ...version}` when either extra is present. The single 400-retry is unchanged.
  - `auth.tsx`: `api.login(email, password, loginDeviceFor(getKV()), await readAppVersion())`.
- [ ] **Step 6: Run** the POS and sync tests, plus `corepack pnpm typecheck:ci`. All PASS, including the unchanged `engine.offline-evidence.test.ts`.
- [ ] **Step 7: Commit** `feat(pos): report app version on sync poll and sign-in`.

### Task 6: Backoffice Pengaturan > Tablet POS

**Files:**
- Modify: `apps/backoffice/src/lib/router/routes.ts` (`SETTINGS_TABS`: `tab('tabletPos', 'tablet-pos', 'Tablet POS')` right after `locations`)
- Modify: `apps/backoffice/src/screens/settings/settingsDiff.ts` (`TabId` adds `'tabletPos'`)
- Modify: `apps/backoffice/src/screens/SettingsScreen.tsx`: `{section === 'tabletPos' && <TabletPosSection />}` only. The SaveBar stays screen-wide, as on Struk; this tab contributes no changes.
- Create: `apps/backoffice/src/screens/settings/tabletPosView.ts`, `apps/backoffice/src/screens/settings/tabletPosView.test.ts`
- Create: `apps/backoffice/src/screens/settings/TabletPosSection.tsx`, `apps/backoffice/src/screens/settings/TabletPosSection.test.tsx`

**Interfaces:**
- Consumes: `api.listPosDevices`, `PosDevice`, `PosDeviceList` (Task 4); `usePolledQuery`; `useActiveOutletId()` from `../../outlet`
- Produces (`tabletPosView.ts`):
  - `statusLabel(d: PosDevice): string` (inactive → `Tidak aktif` whatever the status)
  - `appVersionText(v: string | null | undefined): string` (`builtin` → `Bawaan APK`, null → `—`)
  - `summaryLines(s: PosDeviceSummary): string[]`
  - `agoText(iso: string | null | undefined, now: Date): string`

- [ ] **Step 1: Write failing `tabletPosView.test.ts`:**
  - `statusLabel`: `behind` + latest `2.29.0` → `Tertinggal (terbaru 2.29.0)`; `up_to_date` → `Terbaru`; `needs_apk` → `Perlu APK baru`; `unreported` → `Belum dilaporkan`; `active:false` → `Tidak aktif`.
  - `summaryLines`:
    - one release → `['Versi terbaru (APK 14): 2.29.0 · 5 dari 6 tablet aktif sudah terbaru']`
    - two releases → `['Versi terbaru (APK 14): 2.29.0', 'Versi terbaru (APK 13): 2.27.1', '5 dari 6 tablet aktif sudah terbaru']`
    - none → `['5 dari 6 tablet aktif sudah terbaru']`
  - `agoText`: 3 min → `3 menit lalu`; 2 h → `2 jam lalu`; 3 days → `3 hari lalu`; under 1 min → `baru saja`; null → `—`.
- [ ] **Step 2: Write failing `TabletPosSection.test.tsx`** (mock `api.listPosDevices` and the outlet hook):
  - `renders the columns in order` (`Outlet`, `Terminal`, `Versi aplikasi`, `APK`, `Terakhir terhubung`, `Status`, `Terakhir masuk`).
  - `inactive rows are muted` (row has the muted class).
  - `refetches when the header outlet changes`.
  - `has no Simpan button and no inputs`.
  - In `SettingsScreen` (extend an existing settings test or add one): `opening Tablet POS shows no dirty marker and no save bar`.
- [ ] **Step 3: Run** `corepack pnpm --filter @mandalika/backoffice test`. Expected: FAIL.
- [ ] **Step 4: Implement** with the existing `DataTable` and kit tokens (light theme, no new colors). Rows render in server order (R6). Show the load error inline; no toast loop.
- [ ] **Step 5: Run** the Backoffice tests and `corepack pnpm typecheck:ci`. PASS. Grep `Record<TabId` and `TabId` maps (`CARD_TAB` and others) to confirm none needs the new id.
- [ ] **Step 6: Commit** `feat(backoffice): Tablet POS settings tab`.

### Task 7: Riwayat Login "Versi aplikasi" column and export

**Files:**
- Modify: `apps/backoffice/src/screens/loginHistory/loginHistoryView.ts` (+ test)
- Modify: `apps/backoffice/src/screens/LoginHistory.tsx` (`COLUMNS`: new `{ id: 'appVersion', header: 'Versi aplikasi' }` after `device`)
- Modify: `apps/backoffice/src/screens/loginHistory/exportLoginHistory.ts` (`'Versi aplikasi'` key between `Perangkat` and `IP`) (+ test)

**Interfaces:**
- Consumes: `LoginEvent.appVersion`, `LoginEvent.nativeVersionCode` (Task 3)
- Produces: `appVersionLabel(ev: Pick<LoginEvent, 'app' | 'appVersion' | 'nativeVersionCode'>): string`

- [ ] **Step 1: Write failing tests** in `loginHistoryView.test.ts`:
  - pos `2.29.0`/14 → `2.29.0 · APK 14`
  - pos `builtin`/14 → `Bawaan APK · APK 14`
  - pos version only → `2.29.0`
  - pos code only → `APK 14`
  - pos neither → `Tidak diketahui`
  - backoffice → `—`
  - other → `—`

  In `exportLoginHistory.test.ts`: the row keys are in order `…, 'Perangkat', 'Versi aplikasi', 'IP'` and the value is `2.29.0 · APK 14`.
- [ ] **Step 2: Run** the Backoffice tests. Expected: FAIL.
- [ ] **Step 3: Implement** the label, column and export key.
- [ ] **Step 4: Run** the Backoffice tests and `corepack pnpm typecheck:ci`. PASS.
- [ ] **Step 5: Commit** `feat(backoffice): app version in Riwayat Login`.

### Final verification (after Task 7)

- [ ] `cd backend && go test ./... && go vet ./... && gofmt -l . && go run ./cmd/codegen -check`
- [ ] `python scripts/ci/postgres_gate.py --go-runner docker --only LH,DV --output artifacts/postgres/lh.json`. DV (`TestDeviceRegisterPostgres`) also writes `pos_devices`.
- [ ] `corepack pnpm quality:ci` (tests, typecheck, builds, `gen:check`).
- [ ] Re-check `git ls-tree origin/prod-hardening backend/internal/db/migrations/` for a 0116 before opening the PR.
- [ ] Release order (from the spec): gate → PR → backend (0116) → Backoffice → POS OTA. The backend goes first, so the strict login decode never meets the new fields.
