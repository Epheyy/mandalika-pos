# Riwayat Login Implementation Plan
> **Status (2026-12-21):** PARTLY SUPERSEDED — Backoffice parts replaced by the blue redesign live 2026-12-17 (PR #217); server and POS parts live (Riwayat Login LIVE, HANDOFF commit ad254fd3).

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record every sign-in attempt that reaches `POST /api/v1/auth/login` and show it in a new Backoffice screen
Sistem > Riwayat Login, with a 180-day adjustable retention and a small POS change that adds the tablet and outlet.

**Architecture:** The auth `Login` handler builds one `LoginEvent` per attempt and writes it through a small sink
interface (the `Store` in production, a fake in unit tests), never changing the response. A new read endpoint
lists events with server-side scoping (admin: all; others: POS rows of outlets they cover). Retention lives in
`app_settings.login_history_days`; old rows are purged in bounded batches at server start and at most hourly
from the list endpoint (changed during build, ruling R5; never on the sign-in path).

**Tech Stack:** Go 1.26 (chi, pgx), PostgreSQL 18, OpenAPI codegen (`make gen`), React + TypeScript (vitest),
Capacitor POS, Playwright browser gate.

**Spec:** `docs/plans/2026-12-02-reports-login-history-spec.md` §6 (Riwayat Login), §9-§10. Read it first.

## Global Constraints

- Client IP only from `clientip.ClientIP(r)` / `clientip.ClientIPBucket(r)`; never chi `RealIP` or raw headers.
- Never store or log passwords, hashes, access/refresh tokens, refresh ids or the raw body.
- The login response (status, body, headers) must stay byte-identical to today for every branch.
- `login_history_days`: default 180, allowed 30-730; only an admin may change it.
- UI copy Indonesian; Kertas & Emas light theme only; no PINs.
- Migration number: the next free one on `origin/prod-hardening` right before merge (0111: 0109 is PR #189 digital receipt, 0110 the inventory dead-stock setting; the
  inventory-reports session may take it). Postgres gate port: next free in `scripts/ci/postgres_gate.py`
  (26491 today; re-check before merge).
- Any `package.json` change ships with `pnpm-lock.yaml`. New top-level tests in `internal/api` or
  `internal/codegen` must be added to `scripts/ci/codegen_gate.py` (this plan adds none there).
- Reason codes (exact): `wrong_password`, `unknown_email`, `rate_limited`, `account_locked`,
  `password_changed`, `server_error`. App codes: `backoffice`, `pos`, `other`. Terminal status:
  `none`, `verified`, `unverified`.

## Review Focus

1. The `login_events` write fails (DB error, or the table missing after a rollback/roll-forward mix): the
   sign-in must succeed or fail exactly as before. Test in Task 4.
2. A new POS talking to an older backend (strict body decode answers 400 "invalid body"): the POS retries once
   without the device fields and signs in. Test in Task 9.
3. Hostile input: a 10 KB User-Agent with control characters and emoji, an "email" that is really a password
   (spaces, no `@`): stored cut/masked, never a 500. Tests in Tasks 2 and 4.
4. The client disconnects mid-login (request context cancelled): the event is still written. Test in Task 4.
5. A manager filters by an outlet outside their coverage, or searches for an admin's email: 403 for the
   outlet, and never a Backoffice/unknown-email/other-outlet row. Test in Task 5.

---

### Task 1: Migration and the LH Postgres gate

**Files:**
- Create: `backend/internal/db/migrations/0111_login_events.sql`
- Create: `backend/internal/handlers/login_history_integration_test.go`
- Modify: `scripts/ci/postgres_gate.py` (GATES)

**Interfaces:**
- Produces: table `login_events` (columns below), `app_settings.login_history_days`, grants of
  `view_login_history`; test func `TestLoginHistoryPostgres(t *testing.T)` that later tasks add subtests to.

- [ ] **Step 1: Write the failing test** `TestLoginHistoryPostgres` with subtest `schema`, following
  `TestStockIOPostgres` (`gatePool(t, "LH", 26491)`; the gate migrates a fresh DB). Assertions:
  - `SELECT login_history_days FROM app_settings WHERE id=1` = 180.
  - Inserting `login_history_days = 29` and `731` fails with a check violation; 30 and 730 succeed.
  - Inserting a `login_events` row with `result='success'` and a non-null `reason` fails; `result='failure'`
    with `reason=NULL` fails; `reason='nope'` fails; `app='desktop'` fails; `terminal_status='maybe'` fails.
  - Grants: insert a manager, a cashier and a custom role "Manajer Toko", then re-run the migration's data
    block via `migrationDataBlock(t, "0111_login_events.sql")` (as `sales_staff_integration_test.go:31` does):
    the manager and the role get `view_login_history`, the cashier does not; running it twice is harmless.
- [ ] **Step 2: Run it to verify it fails** — `python3 scripts/ci/postgres_gate.py --only lh --go-runner docker --output artifacts/postgres/lh.json`
  (the "LH gate command" in later tasks; `--only` takes the prefix). Expected: FAIL, relation `login_events` does not exist.
- [ ] **Step 3: Write the migration** (header comment like 0102: why, additive, no FKs so rows outlive users and
  outlets; `SET LOCAL lock_timeout = '5s';`):
  - `login_events`: `id uuid PK DEFAULT gen_random_uuid()`, `occurred_at timestamptz NOT NULL DEFAULT now()`,
    `result text NOT NULL CHECK (result IN ('success','failure'))`, `reason text CHECK (reason IN (<6 codes>))`,
    `CHECK ((result = 'success') = (reason IS NULL))`, `user_id uuid`, `user_name text NOT NULL DEFAULT ''`,
    `email text NOT NULL DEFAULT ''`, `app text NOT NULL CHECK (app IN ('backoffice','pos','other'))`,
    `outlet_id uuid`, `device_id uuid`, `terminal_code text`,
    `terminal_status text NOT NULL DEFAULT 'none' CHECK (terminal_status IN ('none','verified','unverified'))`,
    `CHECK (terminal_status = 'verified' OR (outlet_id IS NULL AND device_id IS NULL AND terminal_code IS NULL))`,
    `user_agent text NOT NULL DEFAULT '' CHECK (char_length(user_agent) <= 256)`, `ip text NOT NULL DEFAULT ''`.
  - Indexes: `(occurred_at)`; `(outlet_id, occurred_at) WHERE outlet_id IS NOT NULL`.
  - `ALTER TABLE app_settings ADD COLUMN login_history_days integer NOT NULL DEFAULT 180 CHECK (login_history_days BETWEEN 30 AND 730);`
  - Grants copied from 0104 lines 55-60 with `'view_login_history'`, both `ON CONFLICT DO NOTHING`, inside
    `-- migrate:data-begin` / `-- migrate:data-end` like 0104:23/61.
- [ ] **Step 4: Register the gate** `("LH", "TestLoginHistoryPostgres", 26491, "lh")` in `GATES`.
- [ ] **Step 5: Run to verify it passes** — the LH gate command. Expected: PASS, `schema` subtest green.
- [ ] **Step 6: Commit** — `feat(login-history): login_events table, retention setting and grants`

### Task 2: Pure helpers (origin, email snapshot, user agent)

**Files:**
- Create: `backend/internal/auth/loginevents.go`, `backend/internal/auth/loginevents_test.go`
- Modify: `backend/internal/config/config.go` (export the native-origin check)

**Interfaces:**
- Produces:
  - `func IsNativeOrigin(origin string) bool` in package `config` (reads the existing `nativeOrigins` map).
  - In package `auth`: `type LoginReason string` + the six consts `ReasonWrongPassword` ... `ReasonServerError`
    with the exact codes; `const AppBackoffice, AppPOS, AppOther = "backoffice", "pos", "other"`;
    `const TerminalNone, TerminalVerified, TerminalUnverified = "none", "verified", "unverified"`.
  - `type LoginEvent struct { Success bool; Reason LoginReason; UserID, UserName, Email, App, IP, UserAgent, DeviceID, OutletID, TerminalCode, TerminalStatus string }`
  - `func ClassifyLoginApp(origin string, allowed []string) string`
  - `func EmailSnapshot(typed string) string`
  - `func TrimUserAgent(ua string) string`

- [ ] **Step 1: Write the failing tests** (table tests):
  - `TestClassifyLoginApp`: `"https://localhost"` and `"capacitor://localhost"` -> `pos` even when also in
    `allowed`; `"https://mandalika-backoffice.pages.dev"` in `allowed` -> `backoffice`; trailing-slash and
    upper-case variants of an allowed origin -> `backoffice`; `""`, `"null"`, `"https://evil.example"` -> `other`.
  - `TestEmailSnapshot`: `" Rey@Mandalika.co.id "` -> `"rey@mandalika.co.id"`; `"rahasia123"`,
    `"Mandalika@2024"`, `"Budi@123"`, `"rey@localhost"`, `"rey @x.id"`, `"a@b@c"`, `"@x.id"`, `"rey@"`,
    a 255-char address -> `"(bukan format email)"`; `""` -> `""`.
  - `TestTrimUserAgent`: a 10,000-byte string of `"Mozilla/5.0 🙂\x00\x1b"` repeats -> no control runes,
    `utf8.RuneCountInString <= 256`, valid UTF-8; a normal Chrome UA is unchanged.
- [ ] **Step 2: Run to verify they fail** — `cd backend && go test ./internal/auth -run 'TestClassifyLoginApp|TestEmailSnapshot|TestTrimUserAgent'`. Expected: FAIL (undefined).
- [ ] **Step 3: Implement** the helpers. Origin compare: trim one trailing `/`, case-insensitive; native
  first. Email: `normalizeEmail` first, then `len <= 254` and the shape
  `^[^@\s]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$` (a dotted domain with an alphabetic TLD, so a password
  like `Mandalika@2024` is masked, not stored).
- [ ] **Step 4: Run to verify they pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(login-history): origin, email and user-agent helpers`

### Task 3: Store methods and the wrong-password distinction

**Files:**
- Create: `backend/internal/auth/loginevents_store.go`
- Modify: `backend/internal/auth/store.go` (`ErrWrongPassword`, `Authenticate`)
- Test: subtests in `backend/internal/handlers/login_history_integration_test.go`

**Interfaces:**
- Consumes: Task 1 schema, Task 2 `LoginEvent`.
- Produces:
  - `var ErrWrongPassword = fmt.Errorf("%w: wrong password", ErrNotFound)`; `Authenticate` returns
    `(copy, "", ErrWrongPassword)` when the email exists and the password does not verify — a copy of the user
    with `passwordHash` cleared, for logging only, documented "never issue a session from it" — and the
    existing `ErrNotFound` for an unknown email.
  - `func (s *Store) RecordLoginEvent(ctx context.Context, ev LoginEvent) error`
  - `func (s *Store) VerifyLoginTerminal(ctx context.Context, deviceID, outletID string) (code string, ok bool, err error)` — a pure `pos_devices` lookup on the (device_id, outlet_id) pair.
  - `func (s *Store) PurgeLoginEvents(ctx context.Context, limit int) (int64, error)` — deletes at most `limit`
    rows older than `now() - login_history_days` (read in the same statement), oldest first.

- [ ] **Step 1: Write the failing subtests** in `TestLoginHistoryPostgres`:
  - `authenticate_distinguishes`: unknown email -> `errors.Is(err, ErrNotFound)` and `!errors.Is(err, ErrWrongPassword)`, nil user;
    wrong password -> `errors.Is(err, ErrNotFound) && errors.Is(err, ErrWrongPassword)`, user id set, hash `""`;
    right password -> nil error, hash non-empty.
  - `record_round_trip`: a failure event with every field set reads back identically; a success event with
    `TerminalStatus` `verified` and outlet/device/code set reads back; an event with `TerminalStatus`
    `unverified` and a non-empty `OutletID` is stored with `outlet_id`, `device_id`, `terminal_code` NULL
    (the store blanks them unless verified).
  - `verify_terminal`: a registered pair -> its code, true; the right device with another outlet -> false;
    unknown device -> false, nil error.
  - `purge_bounded`: with `login_history_days = 30`, 5 rows at now-31d and 2 at now-29d, `PurgeLoginEvents(ctx, 3)`
    returns 3 and leaves 4 rows; a second call returns 2; a third returns 0 and the 2 recent rows remain.
- [ ] **Step 2: Run to verify they fail.** Expected: FAIL (undefined methods).
- [ ] **Step 3: Implement** the three methods and the `Authenticate` change. `RecordLoginEvent` stores `nil`
  for empty `UserID`/`OutletID`/`DeviceID`/`TerminalCode` and `reason` NULL on success.
- [ ] **Step 4: Run to verify they pass** (LH gate). Also `cd backend && go test ./internal/auth` (existing
  `fb.authErr = ErrNotFound` tests still green).
- [ ] **Step 5: Commit** — `feat(login-history): store writes, terminal check, bounded purge`

### Task 4: Record from the Login handler

**Files:**
- Modify: `backend/internal/auth/handlers.go` (`loginReq`, `Login`, `Handler` fields, rate-limit helper)
- Modify: `backend/internal/auth/sessions_handler_test.go` (`fakeBackend` gains the sink methods)
- Create: `backend/internal/auth/loginevents_handler_test.go`
- Modify: `backend/api/openapi.yaml` (login request body: optional `deviceId`, `outletId`, `type: string`, no
  `format`, described as "POS only; ignored when not a registered pair") and run `make gen` from `backend/`
  (it runs gen-go and gen-ts).

**Interfaces:**
- Consumes: Tasks 2-3.
- Produces: `type loginEventSink interface { RecordLoginEvent(...); VerifyLoginTerminal(...); PurgeLoginEvents(...) }`,
  field `events loginEventSink` with accessor `func (h *Handler) ev() loginEventSink`: `h.events` if set, else
  `h.Store` only if it is a non-nil `*Store`, else a no-op sink (existing tests build a Handler with no Store,
  `sessions_handler_test.go:64-72`, `retryafter_test.go:12-17`; a nil `*Store` in the interface would panic).
  `loginReq` gains `DeviceID string \`json:"deviceId,omitempty"\`` and `OutletID string \`json:"outletId,omitempty"\``.

Rules the tests pin (all from spec §6):
- Every branch after the body decodes writes exactly one event (subject to the caps), before the response.
- Caps (all must pass for a failure row; successes are never capped):
  - `rate_limited`: only the first 5 refusals per IP+email key and window;
  - `account_locked`: only the first 5 per email digest per 15 minutes (cache key `"lh:locked:"+emailDigest`);
  - per IP bucket: at most 30 failure rows per 15 minutes (`IncrWindow` key `"lh:fail:"+clientip.ClientIPBucket(r)+":"+<15-min bucket>`, as `ratelimit.go:36`);
  - **global:** at most 500 failure rows per 15 minutes across all IPs (`IncrWindow` key `"lh:fail:all:"+<15-min bucket>`),
    because the outer limiter and the per-IP cap are both keyed on the IP bucket and an attacker can rotate
    addresses. Rows over any cap are not written; a `slog.Warn("login_event_capped", "reason", code)` counts them.
- User fields: from the matched user for `wrong_password`, `password_changed`, `server_error` after the lookup,
  and success. Rows without a matched account (`unknown_email`, `rate_limited`, `account_locked`, a lookup
  `server_error`) carry `Email = EmailSnapshot(req.Email)` and no user **[CALL: the spec named only
  unknown_email; a refused attempt is only useful with the targeted address, and the masking rule applies]**.
- IP: `clientip.ClientIP(r)` (the full address), never the /64 bucket.
- Panic safety: building and writing the event (and the purge) run under `defer recover()` that logs
  `slog.Error("login_event_panic")`, so a bug there can never turn a sign-in into a 500.
- Logging: `login_event_write_failed` / `login_event_capped` log only the error and the reason code, never
  the event, email, user agent or request.
- Terminal: `none` when neither field was sent. When both parse as UUIDs, `VerifyLoginTerminal` always runs
  (known user or not, so its query adds no new timing signal). `verified` only when both parse as UUIDs
  (compared canonical), a user is known, `VerifyLoginTerminal` finds the pair **and** the user covers the outlet
  (`Role == "admin"` or `AllOutlets` or `OutletIDs` contains it); every other case (one field missing, not a
  UUID, unknown user, pair not registered, outlet not covered, verify error) is `unverified` with no
  outlet/device/code. An invalid deviceId never changes the response.
- Write context: `context.WithTimeout(context.WithoutCancel(r.Context()), 2*time.Second)`; an error is logged
  as `slog.Warn("login_event_write_failed", ...)` and otherwise ignored.
- ~~Purge from the sign-in path~~ **Superseded during build (ruling R5, 2026-12-02):** the deferred
  flush-and-purge turned a panic's 500 into a 200 and still delayed the body. Built instead: no purge on
  the sign-in path; a bounded purge at server start (`cmd/server/main.go`, 5000 rows) and at most hourly
  from the list endpoint (Task 5). `TestLoginPurgeAtMostHourly` became `TestLoginNeverPurges` +
  `TestLoginPanicStillAnswers500`. Also changed during build: matched-account failure rows are never
  capped (R3); the lock-row cap key is bucketed (R6); the capped log fires once per key and window (R7).

- [ ] **Step 1: Write the failing tests** with the fake (record events into a slice; switchable errors; its
  `RecordLoginEvent` returns `ctx.Err()` without storing when the ctx is done, so a cancelled context is visible):
  - `TestLoginEventSuccessRecorded`: 200; one event `Success`, user id/name/email, `App` from an `Origin:
    https://localhost` header = `pos`, UA trimmed; with an IPv6 `RemoteAddr` the event IP is the full address
    `clientip.ClientIP(r)` returns, not its /64 bucket.
  - `TestLoginEventWrongPasswordVsUnknownEmail`: fake returns `ErrWrongPassword` with a user -> reason
    `wrong_password` and user id set; `ErrNotFound` -> `unknown_email`, empty user, email snapshot; both
    responses are 401 `invalid email or password`, bodies byte-identical to each other and to the pre-change
    golden body.
  - `TestLoginEventRateLimitedCapped`: 16 attempts same IP+email -> 10 failures + 6 refusals; exactly 5
    `rate_limited` rows; every 429 response unchanged (`Retry-After: 300`).
  - `TestLoginEventAccountLockedCapped`: seed the cache key `rl:login:email:<digest>` to 30 (one IP cannot
    reach the lock through the per-IP limits), then 7 attempts from 7 IPs -> 7 responses 429 `Retry-After: 900`,
    exactly 5 `account_locked` rows.
  - `TestLoginEventIPFailureCap`: 31 unknown emails from one IP -> 30 rows, the 31st response still 401.
  - `TestLoginEventGlobalFailureCap`: 600 unknown emails from 600 distinct IPs -> exactly 500 rows; a success
    after that is still recorded.
  - `TestLoginEventPanicContained`: a sink whose `RecordLoginEvent` panics -> the sign-in still answers 200
    with tokens (and a wrong password still the same 401).
  - `TestLoginEventPasswordChangedAndServerError`: `IssueSession` -> `ErrCredentialsChanged` gives
    `password_changed`; lookup error gives `server_error` with empty user; responses unchanged.
  - `TestLoginEventWriteFailureDoesNotChangeLogin` **(Review Focus 1)**: sink returns an error -> success
    still 200 with tokens; wrong password still the same 401.
  - `TestLoginEventCancelledRequestStillRecorded` **(Review Focus 4)**: the request context is cancelled
    before the handler runs -> the fake (which refuses done contexts) still stored the event.
  - `TestLoginEventTerminal`: valid pair + covering cashier -> `verified` with code and outlet; pair valid but
    user covers another outlet -> `unverified`, no outlet; `deviceId: "not-a-uuid"` -> 200 and `unverified`;
    no fields -> `none`; unknown email with a valid registered pair -> `unverified` (never `verified`);
    a wrong password for a covering cashier on a valid pair -> `verified` (the attempt is on that outlet's tablet).
  - `TestLoginEventHostileInput` **(Review Focus 3)**: 10 KB UA with control runes and `email: "rahasia 123"`
    -> 401, event email `(bukan format email)`, UA <= 256 runes.
  - `TestLoginStrictBodyStillRejectsUnknownFields`: `{"email":..,"password":..,"foo":1}` -> 400 `invalid body`, no event.
  - `TestLoginPurgeAtMostHourly`: two logins in the same hour call `PurgeLoginEvents` once; advancing the
    handler clock by 61 minutes calls it again; the recorder shows the response was complete before the purge ran.
- [ ] **Step 2: Run to verify they fail** — `cd backend && go test ./internal/auth -run TestLogin`. Expected: FAIL.
- [ ] **Step 3: Implement** in `Login`; change `rateLimited` into `func (h *Handler) loginRateCount(ctx context.Context, key string) (limited bool, refusals int64)` (refusals = count - 10 when over) and keep its existing tests green.
- [ ] **Step 4: Run to verify** — `go test ./internal/auth ./internal/server` and `make gen-check`. Expected: PASS;
  `realip_guard_test` still green.
- [ ] **Step 5: Commit** — `feat(login-history): record every sign-in attempt from the login handler`

### Task 5: List endpoint with server-side scoping

**Files:**
- Create: `backend/internal/read/login_events.go`, `backend/internal/handlers/login_events.go`
- Modify: `backend/internal/server/server.go` (route in the authenticated group),
  `backend/api/openapi.yaml` (path `/api/v1/login-events`, `operationId: listLoginEvents`, schemas
  `LoginEvent`, `LoginEventListResponse`), regenerate (`make gen` from `backend/`)
- Test: subtests in `login_history_integration_test.go`

**Interfaces:**
- Consumes: Task 1 table, Task 3 writer (fixtures).
- Produces:
  - Query params: `from`, `to` (YYYY-MM-DD, Asia/Jakarta days, both optional; default = the retention
    window), `result` (`success|failure`), `app` (`backoffice|pos|other`), `outletId` (uuid), `q`, `page`, `limit` (max 200).
  - `api.LoginEvent` JSON: `id, occurredAt, result, reason?, userId?, userName, email, app, outletId?,
    outletName?, terminalCode?, terminalStatus, userAgent, ip`; list response `{ data, meta }` like the
    lookups log.
  - `type LoginEventScope struct { Admin bool; AllOutlets bool; OutletIDs []string }`,
    `type LoginEventFilter struct { From, To *time.Time; Result, App, OutletID, Q string; Scope LoginEventScope }`,
    `func (r *Repo) LoginEvents(ctx context.Context, f LoginEventFilter, page, limit int) ([]api.LoginEvent, int, error)`.
- Route: `r.With(mw.RequirePermission("view_login_history")).Get("/login-events", h.LoginEvents)`.
- Scope rule: admin -> all rows; anyone else -> only `app = 'pos' AND terminal_status = 'verified' AND user_id IS NOT NULL`
  rows whose `outlet_id` they cover (`AllOutlets` -> any verified outlet). `outletId` outside a non-admin's
  coverage -> 403 `Outlet di luar cakupan Anda.`. Rows older than `login_history_days` never returned.
  `q` matches email, user name or ip with `ILIKE` and `%`/`_`/`\` escaped. Order `occurred_at DESC, id DESC`.
  `outletName` joins `outlets` (current name).

- [ ] **Step 1: Write the failing subtests** (seed: admin Backoffice success, BSD verified POS success, BSD
  wrong password verified, LWB verified POS success, unknown-email POS failure, `other` app row, a 200-day-old
  BSD row):
  - `list_admin_all`: admin sees 6 rows (not the 200-day-old one), newest first, `outletName` set on verified rows.
  - `list_manager_scoped` **(Review Focus 5)**: a manager covering BSD sees exactly the 2 BSD rows; `q` = the
    admin's email -> 0 rows; `outletId=LWB` -> 403; an all-outlets manager sees the 3 verified POS rows.
  - `list_filters`: `result=failure`, `app=backoffice`, `from/to` a single WIB day boundary (an event at
    16:59:59Z vs 17:00:00Z falls on different days), `q="50%"` does not match everything.
  - `list_validation`: `result=x` / `app=x` / `outletId=nope` / `from=2026-13-01` -> 400; a cashier without the
    permission -> 403.
- [ ] **Step 2: Run to verify they fail.** Expected: FAIL (404 route).
- [ ] **Step 3: Implement** reader, handler (parsing like `CrossOutletLookups`; scope from `auth.CtxRole` and
  `auth.CoverageFrom`), route, OpenAPI, regenerate.
- [ ] **Step 4: Run to verify they pass** — LH gate, `make gen-check`, `corepack pnpm gen:check`.
- [ ] **Step 5: Commit** — `feat(login-history): scoped list endpoint`

### Task 6: Retention setting (backend)

**Files:**
- Modify: `backend/internal/read/settings.go` (`'loginHistoryDays', login_history_days`),
  `backend/internal/write/settings.go` (`LoginHistoryDays *int \`json:"loginHistoryDays"\``, 30-730 check,
  UPDATE when non-nil; signature becomes `UpdateAppSettingsBy(ctx, actor string, isAdmin bool, raw json.RawMessage) error`,
  the `UpdateAppSettings(ctx, raw)` wrapper passes `isAdmin = true`), `backend/internal/handlers/settings.go`
  (passes `auth.CtxRole == "admin"`; maps the new error to 403), `backend/api/openapi.yaml`
  (`AppSettings.loginHistoryDays: integer, minimum 30, maximum 730`), regenerate (`make gen`).
- Create: `backend/internal/write/settings_loginhistory_test.go`
- Test: LH subtest `settings_retention`

**Interfaces:**
- Produces: `var ErrLoginDaysAdminOnly` in package `write`; `func loginDaysForbidden(isAdmin bool, stored int, sent *int) bool`
  (true when a non-admin sends a value different from `stored`). The check runs **inside** the settings
  transaction against the row read `FOR UPDATE`, so a non-admin save cannot revert a concurrent admin change.

- [ ] **Step 1: Write the failing tests:**
  - Unit `TestLoginDaysForbidden`: admin any value -> false; non-admin `nil` -> false; non-admin same as
    stored -> false; non-admin 90 vs stored 180 -> true.
  - LH `settings_retention`: GET `/settings/app` has `loginHistoryDays: 180`; admin PUT 90 -> stored 90;
    admin PUT 29 / 731 -> 400 `Lama simpan riwayat login harus 30-730 hari.`; a manager with `manage_settings`
    saving the full settings body unchanged -> 200; the same manager sending 60 -> 403
    `Hanya admin yang bisa mengubah lama simpan riwayat login.` and the value stays 90.
- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement** (the existing callers of `UpdateAppSettingsBy` are the handler and the wrapper;
  update both).
- [ ] **Step 4: Run to verify they pass** (unit + LH, `make gen-check`).
- [ ] **Step 5: Commit** — `feat(login-history): admin-only retention setting`

### Task 7: Backoffice plumbing (permission, route, client)

**Files:**
- Modify: `packages/types/src/index.ts` (`VIEW_LOGIN_HISTORY: 'view_login_history'`),
  `packages/api/src/client.ts` (type alias `LoginEvent`, `listLoginEvents(params)` -> `ListResult<LoginEvent>`
  on `${API}/login-events`), `apps/backoffice/src/lib/router/routes.ts` (NavId `'loginHistory'`; route
  `{ id: 'loginHistory', path: 'riwayat-login', label: 'Riwayat Login', section: 'sistem', icon: KeyRound, perm: 'view_login_history', load: () => import('../../screens/LoginHistory') }` after `crossLookups`),
  `apps/backoffice/src/screens/users/PermissionPicker.tsx` (`view_login_history: { label: 'Lihat Riwayat Login', desc: 'Lihat percobaan masuk di tablet outlet yang Anda pegang' }`;
  `ROLE_DEFAULT_PERMS: Record<string, readonly string[]>` with manager `['manage_sales_staff', 'view_login_history']`, cashier `['void_own_shift']`)
- Test: `routes.test.ts`, `navAccess.test.ts`, `PermissionPicker.test.tsx`

**Interfaces:**
- Produces: `api.listLoginEvents(params?: Record<string, string | number>)`, type `LoginEvent` from `@mandalika/api`.

- [ ] **Step 1: Write the failing tests:** routes list `loginHistory` in Sistem; `canSeeNav('loginHistory', ...)`
  true for admin, true for a manager with the permission, false without; `permissionsForRole('manager', [])`
  equals both defaults; switching manager -> cashier while exactly the two defaults are selected gives
  `['void_own_shift']`; a deliberate selection is never changed (update the existing tests to the array form).
- [ ] **Step 2: Run to verify they fail** — `corepack pnpm --filter backoffice test -- routes navAccess PermissionPicker`.
- [ ] **Step 3: Implement** (navAccess needs no special case; the screen file is a stub returning the page
  header so the lazy import resolves; Task 8 fills it).
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** — `feat(login-history): Backoffice permission, route and client`

### Task 8: Riwayat Login screen, export and browser scenario

**Files:**
- Create: `apps/backoffice/src/screens/LoginHistory.tsx`,
  `apps/backoffice/src/screens/loginHistory/loginHistoryView.ts` (+ `.test.ts`),
  `apps/backoffice/src/screens/loginHistory/exportLoginHistory.ts` (+ `.test.ts`),
  `tests/browser/backoffice-loginhistory-scenarios.ts`
- Modify: `tests/browser/required-scenarios.json` (`BO-LOGIN-HISTORY`), `tests/browser/accepted.spec.ts`

**Interfaces:**
- Consumes: Task 7 client and route.
- Produces (pure, tested): `reasonLabel(code)`, `appLabel(code)`, `terminalLabel(ev)`, `uaSummary(ua)`,
  `fmtLoginTime(iso)` (Asia/Jakarta, "dd MMM HH:mm:ss" + " WIB", like `fmtLookupTime`), `toExportRows(events)`;
  `loadForExport(list, cap = 10000): Promise<{ rows: LoginEvent[]; capped: boolean }>` paging at `limit=200`.

Screen (mirror `CrossOutletLookups.tsx`: `PageHeader`, `DataTable` with `columnPrefsKey`, `Pagination`,
`usePolledQuery`, `usePastEndRedirect`), plus URL-state filters via `useListState`: Periode (Hari ini, 7 hari
terakhir (default), 30 hari terakhir, Pilih sendiri), Hasil (Semua/Berhasil/Gagal), Aplikasi
(Semua/Backoffice/POS/Lainnya), Outlet (the user's covered outlets; hidden for single-outlet users), search box
(email, nama, IP). Columns: Waktu, Akun, Hasil (badge; "Gagal - <alasan>"), Aplikasi, Outlet / Terminal
("tidak terverifikasi" muted for `unverified`), Perangkat (`uaSummary`), IP. Actions: Unduh CSV, Unduh Excel
(`exportToCSV` / `exportToXLSX`, file name `riwayat-login`), a toast "Hanya 10.000 baris pertama yang diunduh."
when capped. Under the table: "Riwayat disimpan {n} hari." (from `getAppSettings().loginHistoryDays`) and the
spec's "what the history cannot see" note (short Indonesian sentences). Empty state: "Belum ada percobaan masuk
pada periode ini". Labels: `wrong_password` "Password salah", `unknown_email` "Email tidak terdaftar",
`rate_limited` "Terlalu banyak percobaan", `account_locked` "Akun dikunci sementara", `password_changed`
"Password baru saja diubah", `server_error` "Gangguan server".

- [ ] **Step 1: Write the failing unit tests:** every reason/app label; `uaSummary` for Chrome on Windows
  ("Chrome · Windows"), an Android WebView with model `SM-X205` ("Android · SM-X205"), `""` -> "-", a 256-char
  junk string -> "Lainnya"; `toExportRows` column order Waktu, Akun, Email, Hasil, Alasan, Aplikasi, Outlet,
  Terminal, Perangkat, IP and a cell starting with `=` is neutralised by the existing CSV escaping;
  `loadForExport` stops at the cap (fake lister of 10,250 rows -> 10,000 rows, `capped: true`) and at the last page.
- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement** the view helpers, export loader and screen.
- [ ] **Step 4: Browser scenario `BO-LOGIN-HISTORY`** (synthetic API like `backoffice-stockcard-scenarios.ts`):
  the screen renders two rows with the right labels; choosing Hasil "Gagal" sends `result=failure`; Unduh CSV
  saves a file whose header row matches `toExportRows`; screenshot via `captureShot`.
- [ ] **Step 5: Run** — `corepack pnpm --filter backoffice test`, `corepack pnpm browser:ci` (or the single
  scenario per the browser README). Expected: PASS.
- [ ] **Step 6: Commit** — `feat(login-history): Riwayat Login screen and export`

### Task 9: POS sends the tablet and outlet, with the 400 fallback

**Files:**
- Modify: `packages/api/src/client.ts` (`login(email, password, device?: { deviceId: string; outletId: string })`)
- Create: `apps/pos/src/loginDevice.ts` (+ `loginDevice.test.ts`)
- Modify: `apps/pos/src/auth.tsx:151`
- Test: the `packages/api` client test file that covers `login` (create `login.test.ts` beside `client.ts` if none)

**Interfaces:**
- Produces: `function loginDeviceFor(kv: KV): { deviceId: string; outletId: string } | undefined` — the bound
  terminal's outlet (`readBinding`) and `getDeviceId(kv)` from `@mandalika/sync`; `undefined` when unbound.

- [ ] **Step 1: Write the failing tests:**
  - client: with `device`, the first request body is `{ email, password, deviceId, outletId }`; when it fails
    with `ApiError` `status === 400 && kind === 'http'` the second body is exactly `{ email, password }` and its
    result is returned **(Review Focus 2)**; a 401, a 429 and a network error (`status 0`) are thrown without a
    retry; without `device` there is one request and no retry on 400.
  - `loginDeviceFor`: unbound KV -> `undefined`; bound KV -> the binding's outletId and the stored device id;
    calling twice returns the same device id.
- [ ] **Step 2: Run to verify they fail** — `corepack pnpm --filter @mandalika/api test`, `corepack pnpm --filter pos test -- loginDevice`.
- [ ] **Step 3: Implement**; `auth.tsx` calls `api.login(email, password, loginDeviceFor(getKV()))`. The
  Backoffice call stays `login(email, password)`.
- [ ] **Step 4: Run to verify they pass**, plus `corepack pnpm quality:ci`.
- [ ] **Step 5: Commit** — `feat(login-history): POS sends its terminal at sign-in, falls back on 400`

### Task 10: Pengaturan field for retention

**Files:**
- Modify: `apps/backoffice/src/screens/SettingsScreen.tsx` (Operasional section);
  `apps/backoffice/src/screens/settings/settingsDiff.ts` (`loginHistoryDays` in `PRESENT_ONLY_KEYS` (L63), in
  `buildSaveBody` "only if touched" (~L424), validation like `voidWindowDays`);
  `apps/backoffice/src/screens/settings/useSettingsDraft.ts` (the save guard ~L69)
- Test: `screens/settings/settingsDiff.test.ts` (its key-list test ~L244 must include the new key)

Present-only means a read-only manager never sends the key, so their ordinary saves never meet the server's 403.

- [ ] **Step 1: Write the failing tests:** a draft with `loginHistoryDays` 29, 731, `NaN` is invalid with the
  message "Isi 30-730 hari."; 30 and 730 are valid; a changed value marks the "Riwayat login" card changed;
  `buildSaveBody` omits `loginHistoryDays` when untouched and includes it when changed; settings without the
  field (an older backend) render "180" as the shown default and the Riwayat Login note falls back to
  "Riwayat disimpan 180 hari." (never "undefined").
- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement** a `SettingsCard title="Riwayat login"` with a `SettingRow` "Simpan riwayat login
  selama" + number input + "hari", read-only for non-admins with the hint "Hanya admin yang bisa mengubah."
  (admin check as `canEditBundles`).
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** — `feat(login-history): retention field in Pengaturan`

### Task 11: Whole-branch verification and hand-over

- [ ] **Step 1:** `cd backend && go vet ./... && go test ./...`; LH gate plus the neighbours that share fixtures
  (XL, SS, A27) locally; `corepack pnpm quality:ci`; `corepack pnpm gen:check`; `corepack pnpm browser:ci`.
- [ ] **Step 2:** Local-stack walk (localhost, local test accounts only, per `docs/runbooks` / memory "local
  test stack"): sign in to the local Backoffice once wrong and once right, then open Sistem > Riwayat Login as
  the admin and as a BSD manager; change the retention as admin; try as the manager. Screenshot Riwayat Login
  next to Log Pencarian Outlet Lain at the same width and save both under `docs/plans/2026-12-02-login-history/`.
- [ ] **Step 3:** Update `HANDOFF.md` progress board (what, branch, gates, release order: backend -> Backoffice
  -> POS OTA; rollback = previous backend revision, the migration only adds).
- [ ] **Step 4: Commit** — `[CF-Pages-Skip] [skip ci] docs: HANDOFF Riwayat Login built`
