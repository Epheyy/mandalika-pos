# Plan: staging environment
> **Status (2026-12-21):** LIVE — staging set up and first release through staging done 2026-12-21 (HANDOFF commit d69410b9; production backend 00276-yup).

Date: 2026-12-20. Status: **all owner decisions answered 2026-12-20; waiting for the go-ahead to build.** Part 1 (the branch rename) is done; see `docs/plans/2026-12-18-main-and-staging-plan.md`.

## Overview

Status: **draft for the owner, revised after an independent Opus review (ship with fixes, all folded in).** Built on the owner's answers of 2026-12-20. Code read on `origin/main` at
`76948381`; references are `file:line`.

Owner's answers: (1) a second free Supabase project; (2) a copy of today's test data, with the ERP pull working
1:1 as in production; (3) a separate "Mandalika POS Staging" Android app next to the live app, plus the staging
POS in a browser; (4) server, database and POS changes go through staging first; Backoffice-only fixes and docs
may go straight to `main` with the owner's OK.

### What staging looks like

| Piece | Production (today) | Staging (new) |
|---|---|---|
| Branch | `main` | `staging` (new, protected) |
| Server | Cloud Run `mandalika-pos` (`scripts/lib/cloudrun.sh:2-4`) | Cloud Run `mandalika-pos-staging`, same project and region, min 0 / max 2 instances |
| Address | `https://mandalika-pos-538849926142.asia-southeast2.run.app` (`config.go:214`) | expected `https://mandalika-pos-staging-538849926142.asia-southeast2.run.app` (confirm after the first deploy) |
| Database | Supabase `mandalika-pos-test` via `DATABASE_URL_SUPABASE` (`DATABASE_URL` is the old Neon DB: never use it) | new free Supabase project, secret `DATABASE_URL_STAGING` (session pooler) |
| Data | live test data | one-time copy, then neutralised (section 1) |
| Backoffice | `mandalika-pos.pages.dev` (branch `main`) | `staging.mandalika-pos.pages.dev` (preview of branch `staging`) |
| POS in a browser | none | second Cloudflare Pages project building `apps/pos` from `staging` (section 5) |
| POS app | `com.mandalika.pos`, "Mandalika POS" | `com.mandalika.pos.staging`, "Mandalika POS Staging", STAGING ribbon |
| OTA bucket | `gs://mandalika-pos-ota` (`ota-release.sh:33`) | `gs://mandalika-pos-ota-staging`, public read like production |
| ERP pull | staging ERP host, incremental every 15 min | the same host, jobs and schedule |
| ERP relay | ON since 2026-11-24 (`HANDOFF.md:678`), last restated 2026-12-02 (`HANDOFF.md:197`) | ON, sending to the same staging ERP as production (owner, 2026-12-20); copied undelivered documents are deleted first (section 1) |
| Scheduler | Cloud Scheduler HTTP jobs, header `X-Scheduler-Secret` | same jobs with `-staging` suffix and own token |
| Sentry | environment = `ENV` (`cmd/server/main.go:34`) | same project, `SENTRY_ENVIRONMENT=staging` |
| Identity | none | new `APP_ENV=staging` (slice S2); the staging guards key off it |
| Redis | `REDIS_URL`: read cache, rights-version memo, rate limits (RUNBOOK architecture table) | its own free instance if the owner agrees (Q4), never production's; otherwise empty (`config.go:122-131`) and a recorded gap |
| `ENV` | `production` | `production` too (the boot safety checks run only there, `config.go:377-380`) |

---

### 1. Copying the production database into staging

**1.1 Outbound effects.** The server's only outbound calls are the ERP (catalogue reads, stock-document posts,
outlet push: `erp/client.go:149-253`, `erp/stockdoc_client.go:58`, `erp/outlet_create_client.go:85`), Sentry
(`observability.go:104`) and Cloudinary logo fetches (`receiptlink/logo.go:153`). It runs no timers: ERP work
starts only when Cloud Scheduler calls `/internal/erp/relay` or `/internal/erp/catalog-pull`
(`server.go:148,171-172`). WhatsApp is click-to-chat on the tablet. Everything else that could act for
production is **data in the copy**, below.

**1.2 Neutralise (staging only, after the restore, before the staging server first starts).**

| Data | Why | Action |
|---|---|---|
| `ota_releases` | **Top risk.** Copied rows point at production bundles built with the production API address (`ota-release.sh:114`). `/ota/check` picks by platform and versionCode only (`handlers/ota.go:39-53,74`), so a staging app on versionCode 14 would install a production bundle and sync to production. | `DELETE FROM ota_releases;` |
| `refresh_tokens` | production sessions (`0001_init.sql:55-61`); useless on staging (other JWT secrets) | `TRUNCATE refresh_tokens;` |
| `erp_outbox` not delivered | `pending`, `held`, `sending`, `dead` rows are production's documents (`0065_erp_outbox.sql:7-9,31`); a staging relay would send them for production | `DELETE ... WHERE status IN ('pending','held','sending','dead')`; keep `delivered`/`replayed` |
| `pos_devices` | next receipt code = one after the highest (`write/device.go:19-32,74-80`), so both systems would hand out the same next code (e.g. `BSD-AG0001` twice) | keep the rows; insert one placeholder with code `STA` so staging gets `STB`, `STC`...; it shows as a never-seen tablet in Pengaturan > Tablet POS (`read/pos_devices.go:20-23`) |
| `doc_sequences` | every document number (SJ/TT/ADJ/PB/SMK/RT, and ISJ/ITT for ingredient transfers, `write/ingredient_transfer.go:217,284`) continues from the same counter in both (`0018_transfer_documents.sql:26-31`) | for **every kind** in the table and every kind the code uses: add 90000 to this year's `next_seq`, and insert missing 2026 and 2027 rows at 90000 (still 5 digits, `write/doc_sequences.go:16`) |
| `receipt_links` | customer tokens (hashes); a production customer's link would also open on staging (`0103_customer_ratings.sql:9-23`) | `DELETE FROM receipt_links;` (ratings keep, `link_id` becomes NULL) |
| `receipt_test_prints` | queued Tes Cetak drafts (`0096_receipt_test_prints.sql:1-13`) | `DELETE` |
| `error_logs` | production errors would look like staging errors | `TRUNCATE` |
| Admin password | `cmd/seed` skips an existing admin (`cmd/seed/main.go:33-38`), so staging keeps production's admin password and `ota-release` for staging cannot log in with the staging secret | the S5 wrapper resets it to `SEED_ADMIN_PASSWORD_STAGING` via `auth.Store.ResetPassword` (`auth/store.go:681`, S2 flag), behind its production-hash guard; never a bare `cmd/seed` run |
| Other passwords | all users can sign in to staging with their production password | keep as copied (test data; my call) |
| Customer phones | a WhatsApp hand-off from staging opens a real chat (nothing is sent automatically) | owner decision (Q3) |
| Keep | `processed_keys`, `operation_receipts` (replays of copied writes stay safe); `integration_watermarks` (staging's pull continues where production's is, `0066_erp_external_ids.sql:53-62`); `erp_sync_runs`; outlets with ERP codes | none |
| `outlet_stock_seq` | RUNBOOK:333 says advance it after a restore; staging tablets are new installs, so not needed | optional |
| Terminal binding | lives on the tablet (`apps/pos/src/auth.tsx:89`), not in the DB | none |

All of this is one SQL file (slice S5), no code change.

**1.3 Facts for the copy.**

- Migrations run at server start and are recorded in `schema_migrations` (`db/db.go:79-130`), which is in
  `public`. The copy carries "0001-0118 applied"; staging then applies only newer ones.
- `0001` and `0026` run `CREATE EXTENSION IF NOT EXISTS pgcrypto` / `pg_trgm` without a schema. **Unknown:** which
  schema `pg_trgm` is in on production (`public` or Supabase's `extensions`). The dump names that schema in index
  definitions, so staging must create `pg_trgm` in the same schema before the restore.
- Size: 16 MB on 2026-11-20 (`HANDOFF.md:402`); today's size is unknown, measure it.
- Supabase free plan (checked against Supabase's docs on 2026-12-20): 2 active free projects (production uses 1);
  a project pauses after 7 idle days and is restored by a click; on free, a resume works only up to 1 GB.
- Production uses 12 of 15 pooler sessions (`HANDOFF.md:408`); a dump without parallel jobs adds one.
- Supabase gives its public API roles access to new tables in `public` by default; `--no-acl` does not undo
  that. Switch the staging project's Data API off before data lands. Production's project is checked for the same exposure during setup (my call).
- `scripts/db-restore.sh` runs `--clean` without `--single-transaction` (`db-restore.sh:15-16`): not for this.

**1.4 Steps.** [approve] = the owner's typed OK in the session that runs it.

1. [approve, read on production] `SELECT version();`, the database size, and
   `SELECT extname, extnamespace::regnamespace FROM pg_extension;` through `DATABASE_URL_SUPABASE`.
2. Rehearsal: a local Docker Postgres is only a smoke test of the scripts, because it does not reproduce
   Supabase's default grants or its `extensions` schema. The real rehearsal is the empty staging project itself
   (steps 5-6 are re-runnable by dropping and recreating `public`); start the backend against it and expect no new
   migration and `/livez` 200 before any tablet or scheduler job is pointed at it.
3. [approve, read on production] dump the `public` schema only (never Supabase's `auth`, `storage`, ...), with a
   `pg_dump` at least as new as the server: `pg_dump --no-owner --no-acl -Fc --schema=public` to a file outside
   the repo. Not during a production release: the dump's read lock would make a migration hit its 5 s lock
   timeout. The file holds customer data; delete it after step 6.
4. [approve, owner] switch off the staging project's Data API.
5. [approve, write on staging] create the extensions in production's schema. The dump can contain
   `CREATE SCHEMA public`, which fails on Supabase where `public` exists: list it with `pg_restore -l`, drop that
   entry from the list, and restore with `-L <list>`:
   `pg_restore --no-owner --no-acl --single-transaction --exit-on-error -L <list>` into `DATABASE_URL_STAGING`;
   `ANALYZE`. The S5 wrapper refuses a target whose URL hashes equal to `DATABASE_URL_SUPABASE` or `DATABASE_URL`.
6. [approve, write on staging] neutralise SQL in one transaction, then read back: 0 OTA rows, 0 refresh tokens,
   0 undelivered outbox rows, highest device code `STA`, order/product/shift counts equal to the dump.
7. The S5 wrapper resets the staging admin password (S2 flag). Only then the first staging deploy (section 7).

**Refreshing staging later** (on request): staging tablets and browsers at 0 pending, then cleared (their device
codes disappear with the refresh); pause the `-staging` scheduler jobs and keep the staging Backoffice unused,
so nothing calls the staging service while `public` is dropped and recreated; repeat steps 1-7 (the service
reconnects by itself); then resume the jobs.

---

### 2. ERP 1:1

**The pull and the relay cannot use different addresses or keys today.** One `ERP_BASE_URL` / `ERP_API_KEY`
pair feeds the pull (`handlers/erp_catalog_pull.go:32`, `cmd/erp-catalog-pull/main.go:90`), the relay
(`config/erp_relay.go:44-47`, `cmd/erp-relay/main.go:86-87`) and the outlet push (`erp_catalog_pull.go:41-42`).

**Owner decision (2026-12-20): staging sends to the same staging ERP as production** ("the ERP we use is a staging ERP, so it's fine"). What that means:

- New staging sales get new ids, so their Idempotency-Key (`document_id`, a hash of the document key,
  `ledger/ledger.go:102-108`) is new: no clash there.
- **Copied open documents would clash, so the copy step deletes them** (section 1, `erp_outbox` row; check: 0
  undelivered rows). Without that step: Their keys come from copied ids: transfers (`write/transfer_ledger.go:24`),
  stock in/out (`write/stockio_post.go:276`), stock counts (`write/stockcount.go:711-713`), store returns
  (`write/warehouse.go:587`). A transfer in transit, received on both, sends `transfer_in:<id>` twice with the
  same key and different contents.
  The ERP answers `409 IDEMPOTENCY_CONFLICT` to the second one and the relay marks it `dead`
  (`HANDOFF.md:463-466`). If staging is first, **production's real document dies**.
- Staging sales move stock in the same ERP ledger production uses, so the ERP's stock and reports mix both
  systems' test data. **Accepted by the owner** (test ERP, pre-launch).
- Receipt and document numbers would repeat; the copy step gives staging its own device code (`STA`) and moves
  every document sequence up by 90000 (section 1.2), so staging's numbers stay apart from production's.

**Options considered** (C chosen, with the copied undelivered documents deleted):

| | A (relay off) | B (send to the stand-in ERP) | C (CHOSEN: send to the shared staging ERP) |
|---|---|---|---|
| Pull | staging ERP, same key, jobs, schedule | same | same |
| Relay | `ERP_RELAY_ENABLED=false`; the staging relay job still runs and gets "ERP_RELAY_ENABLED is off" (`handlers/erp_outbox.go:24,62-68`) | sends to the erpstub through new `ERP_RELAY_BASE_URL` / `ERP_RELAY_API_KEY` (slice S6) | `ERP_RELAY_ENABLED` as in production (ON), same key and address |
| Outlet push | `ERP_OUTLET_PUSH_ENABLED=false`, set explicitly (it writes to the ERP) | same | |
| Same as production | everything up to sending: outbox rows are written in the stock transaction (`ledger/outbox.go:37-43`) and wait as `pending` | also claim, lease, frozen payload, send, answer handling | all; safe for production only because the copied undelivered documents are deleted |
| Cost | none | S6 code plus seeding the stub with real outlets and finished goods: it refuses unknown outlets (`erpstub/documents.go:244-256`) and fg_codes (`documents.go:465-470`), so unseeded documents end `dead`; it keeps data in memory only | |

**One shared ERP key (owner, 2026-12-20); no read-only key.** Staging sends, so it needs the same writing key.
Watch the shared rate limit: the ERP client honours `Retry-After` and fails fast on a long block such as
`RATE_LIMIT_BLOCKED` (`erp/client.go:302-305`; the relay too, `erp/relay.go:84`), so a shared key lets staging
push production into a block. Until then, staging's jobs run offset from production's (table below).

**Staging scheduler jobs**, copied from production's (`docs/runbooks/erp-catalog-sync.md:156-170`,
`docs/runbooks/erp-relay.md:56`). All send `X-Scheduler-Secret` = `ERP_SCHEDULER_TOKEN_STAGING`
(`middleware/scheduler.go:14-37`; at least 32 characters, `config.go:423-424`).

| Job | Schedule (Asia/Jakarta) | Call |
|---|---|---|
| `erp-catalog-pull-incremental-staging` | `7-59/15 * * * *` (offset from production's `*/15`) | `POST <staging>/api/v1/internal/erp/catalog-pull?mode=incremental`, deadline 60 s |
| `erp-relay-staging` | `1-59/2 * * * *` (odd minutes) | `POST <staging>/api/v1/internal/erp/relay`, no retries |
| `erp-catalog-pull-full-staging` | `44 2 * * *` (never on a staging incremental minute, or it is skipped as locked) | only if production has `erp-catalog-pull-full`: **unknown** (HANDOFF names only the incremental job and the relay, `HANDOFF.md:543`) |

Side effect: the 15-minute pull keeps the free Supabase project from pausing after 7 quiet days (expected;
confirm how Supabase measures inactivity). Cloud Scheduler is free for 3 jobs per billing account, then about
$0.10 per job per month.

---

### 3. Cloudinary

- The server never deletes or overwrites assets. It only signs `timestamp` and an optional `folder`
  (`uploads/sign.go:32-58`). The Backoffice uploads directly with that signature
  (`apps/backoffice/src/lib/uploadImage.ts:8-16`, default folder `mandalika-pos/products`).
- A `public_id` or `overwrite` field is not signed, so Cloudinary refuses it: staging cannot touch production's
  images, only add new ones.
- **Recommendation: share the account.** The receipt page accepts logos only from
  `res.cloudinary.com/<CLOUDINARY_CLOUD_NAME>/` (`receiptlink/logo.go:45-58`), so a separate account would refuse
  every copied logo.
- Optional later: a Backoffice build variable for a `mandalika-pos-staging/...` folder.

---

### 4. The separate staging Android app (slice S4)

| File | Change |
|---|---|
| `apps/pos/android/app/build.gradle:18-27` | Gradle property `posAppEnv` (default `production`). Staging: `applicationId "com.mandalika.pos.staging"` (`namespace` stays, so plugins and `R` are unchanged) and `manifestPlaceholders += [appLabel: "Mandalika POS Staging"]` (`+=`, so other plugins' placeholders survive); production `appLabel: "Mandalika POS"`. |
| `AndroidManifest.xml:8,15` | `android:label="${appLabel}"` on application and activity. The FileProvider already uses `${applicationId}` (line 27), so the two apps install side by side. |
| `.github/workflows/android-release.yml` | input `app_env` (`production` default, `staging`): `-PposAppEnv` for `assembleRelease`; `VITE_APP_ENV` and `VITE_BACKOFFICE_URL` on **both** the web build and the `cap sync` step (env blocks at lines 59-60 and 83-84). Refuse `staging` with the production `api_url` and the reverse. Add `app_env` and the app id to `release-manifest.json` and the artifact name. |
| icon (optional) | staging icon with a badge via an `appIcon` placeholder (`scripts/gen-icons.ps1`) |
| `apps/pos/capacitor.config.ts:8,47` | optional: `appId` follows the same variable. `updateUrl` follows `VITE_API_URL` at `cap sync` and falls back to production only when unset: `??` lets an **empty** value through, giving a relative `/api/v1/ota/check`. Guard it: treat empty as unset, or fail `cap sync` when `VITE_APP_ENV=staging` and the address is empty or production. |

- **OTA and the app id:** `/ota/check` reads only platform, version name/build/code, `device_id` and `custom_id`
  (`handlers/ota.go:39-53`); the backend never checks the app id. **Unverified:** what Capgo itself sends as
  `app_id` (probably the package name); it does not matter to our server. `ota-release.sh:34,125` passes
  `APP_ID` to `capgo bundle zip`; for staging it becomes `com.mandalika.pos.staging`.
- **Signing:** the same keystore is fine. Android separates apps by application id; two apps with one key keep
  separate data unless `sharedUserId` is set (it is not). Uninstalling one never touches the other's queue.
- **Build-time web settings (slice S3):** `VITE_BACKOFFICE_URL` replaces the hardcoded
  `https://mandalika-pos.pages.dev` (`apps/pos/src/cashier/CashierScreen.tsx:1810`; default stays production).
  `VITE_APP_ENV` (`production` default, `staging`) shows a fixed STAGING ribbon and a title prefix in
  `apps/pos/src/App.tsx` and `apps/backoffice/src/App.tsx`. Declare both in `apps/pos/src/vite-env.d.ts:3-6` and
  `apps/backoffice/src/vite-env.d.ts`.
- `ota-release.sh:114` builds with `VITE_API_URL` only: for staging it must also set `VITE_APP_ENV` and
  `VITE_BACKOFFICE_URL`, or the first staging OTA drops the ribbon and opens the production Backoffice.

---

### 5. The staging POS in a browser

It works, with limits. CI already runs the POS in Chromium (`tests/browser/playwright.config.ts:21-23`).

| Area | In a browser | Evidence |
|---|---|---|
| Storage | `localStorage`, not secure Preferences | `packages/sync/src/storage.ts:20-60,184-196` |
| Unsent sales | whole-array KV store, **not** the native SQLite journal | `storage.ts` `getOutboxStore`; `OutboxJournalPlugin.java` is native |
| Tabs | one live tab per browser profile; a second tab waits | `apps/pos/src/tabGuard.ts:1-5,42-60` |
| Login, registration, sync | same API calls; each browser profile is a new device and code; clearing site data burns a code | `write/device.go:34-90` |
| Printing | does not print (inert transport) | `packages/printer/src/print.ts:24-34` |
| Camera scan | native only; a keyboard-wedge scanner works | `AndroidManifest.xml` camera comment |
| OTA, version report | skipped; version shows as unknown | `apps/pos/src/otaUpdate.ts:85`, `appVersion.ts:47` |

So changes to sync, the journal or printing still need the staging APK on the test tablet. The browser is for
screens, flows and quick checks.

**Hosting:** a second Cloudflare Pages project `mandalika-kasir-staging` (name: my call).

| Setting | Value |
|---|---|
| Root directory | `/` (this repo) |
| Production branch | `staging`; preview builds off |
| Build command | `corepack enable && corepack pnpm install --frozen-lockfile && corepack pnpm --filter @mandalika/pos build` |
| Output directory | `apps/pos/dist` |
| Variables | `VITE_API_URL` = staging server; `VITE_APP_ENV=staging`; `VITE_BACKOFFICE_URL=https://staging.mandalika-pos.pages.dev`; Node version as in the Backoffice project (unknown, copy it) |

No SPA fallback is needed (the POS has no router). Optional: an `apps/pos/public/_headers` like
`apps/backoffice/public/_headers` (it would also land, harmlessly, in the APK).

**Staging `CORS_ORIGINS`** (`config.go:276`, production rules `config.go:395-414`):
`https://staging.mandalika-pos.pages.dev,https://mandalika-kasir-staging.pages.dev,https://localhost`.
`https://localhost` is the staging APK's WebView origin (`config.go:330-333`).

---

### 6. Code and script changes (PRs into `main`)

| Slice | Files and change | Verify | Review |
|---|---|---|---|
| **S1 release scripts + CI** | `scripts/lib/cloudrun.sh`: `cr_target production\|staging` sets `SERVICE` (`mandalika-pos` / `mandalika-pos-staging`), the branch (`main` / `staging`) and default `MAX_INSTANCES` (4 / 2). No flag = production, exactly as today. | `bash scripts/lib/require-green-ci.test.sh`; shellcheck; each script dry-run with `gcloud` stubbed | **Opus**: release gate (A34); a wrong branch check ships untested code |
| | `scripts/lib/require-green-ci.sh:89-110`: production keeps `deploy_branch` (origin's default must be `main`); staging requires `refs/remotes/origin/staging`. The four CI gates stay. | new cases after `require-green-ci.test.sh:112` | |
| | `scripts/deploy-backend.sh`: `--target` (production default). Staging deploys only ancestors of `refs/remotes/origin/staging` (same check as lines 40-44), refuses when the service does not exist yet, and refuses unless the service runs as `mandalika-pos-staging-run` and maps `DATABASE_URL` to `DATABASE_URL_STAGING` (read from the service's current revision). | | |
| | `scripts/promote-backend.sh`: `--target`; staging re-checks that the label sha is on `origin/staging`. | | |
| | `scripts/ota-release.sh:32-35,114,125,134-141` + `Makefile:4-6`: `TARGET=staging` switches base URL, bucket, download URL, `APP_ID`, build variables and secret `SEED_ADMIN_PASSWORD_STAGING`. **Ancestry check for both targets** (today only `require_green_ci`, `ota-release.sh:40-43`, and staging commits will be CI-green too): production needs an ancestor of `origin/main`, staging of `origin/staging`. | | |
| | Push triggers in `quality`, `backend`, `postgres`, `browser`, `dependency-security`: `[main, staging, 'gate/**']`. PR triggers already cover PRs into `staging`. | runs appear on the first push to `staging` | |
| **S2 server config** | `config/config.go`, `cmd/server/main.go:34`: new identity variable `APP_ENV` (`production` default, `staging`; set explicitly on both services). Guards key off `APP_ENV`, never off `SENTRY_ENVIRONMENT` (which falls back to `ENV=production`): with `APP_ENV=staging`, `PUBLIC_LINK_BASE_URL` must be set and differ from the production default (today empty silently means production, `config.go:212-222`). Optional `SENTRY_ENVIRONMENT`, falling back to `APP_ENV`. `cmd/seed/main.go`: flag `-reset-admin-password` (via `auth.Store.ResetPassword`, which signs the admin out), called only by the S5 wrapper. | `go test ./internal/config/...`; a Postgres test for the flag, registered in `scripts/ci/postgres_gate.py` `GATES` with a unique port (`postgres_gate.py:32-39`), or CI never runs it | **Opus**: auth |
| **S3 web build settings** | `CashierScreen.tsx:1810`, both `App.tsx`, both `vite-env.d.ts`, both `vite.config.ts`, a small `appEnv.ts` per app: `VITE_BACKOFFICE_URL`, `VITE_APP_ENV` ribbon and title. **Build refusal** in both apps: `VITE_APP_ENV=staging` with the production `VITE_API_URL` fails the build. | vitest for `appEnv` and the refusal; `corepack pnpm quality:ci`; browser gate unchanged | Haiku |
| **S4 staging Android app** | section 4 | test build with `app_env=staging` installs next to the live app; `aapt dump badging` shows id and label | **Opus**: a wrong id on a production build leaves tablets with two apps and strands unsent sales |
| **S5 copy + neutralise** | `scripts/staging/copy-prod-to-staging.sh`, `scripts/staging/neutralise.sql` (section 1). Refuses a target whose URL hashes equal to `DATABASE_URL_SUPABASE` or `DATABASE_URL`; prints only `dsn_label` (`scripts/dsn-label.sh`); the operator types the label back. Runs the admin password reset itself (never a bare `cmd/seed` run: seed connects to `DATABASE_URL` and migrates, `cmd/seed/main.go:24-31`). | rehearsal on the empty staging project (1.4) | **Opus**: stock, outbox, device codes |
| **S6 relay address (optional, option B)** | `config/erp_relay.go:43-63`, `cmd/erp-relay/main.go:86-87`: `ERP_RELAY_BASE_URL` / `ERP_RELAY_API_KEY`, relay only, falling back to `ERP_*`; when `APP_ENV=staging` and the relay is on, its address must differ from `ERP_BASE_URL`. | `go test ./internal/config/...`; `erp_relay_integration_test.go` | **Opus**: outbox relay |
| **S7 docs** | `RUNBOOK.md` staging section, `docs/runbooks/staging.md`, `HANDOFF.md` | | Haiku |

- No OpenAPI or generated-type change. `scripts/ci/codegen_gate.py:18-19,51-52` lists only top-level tests in
  `internal/codegen` and `internal/api`; no slice adds one, so it stays. No `package.json` change, so no lockfile.
- Merging changes nothing live: every default stays production, and `VITE_APP_ENV` is unset in production.

---

### 7. Order of work

**7.1 Code**, each PR CI-green and merged with the owner's OK: S1 + S2, then S5, S3, S4; S6 only for option B.

**7.2 Owner actions**

1. Create the free Supabase project `mandalika-pos-staging` (same region as production); switch off its Data API;
   put the session-pooler URL into Secret Manager as `DATABASE_URL_STAGING` (never paste it into chat).
2. GitHub: branch `staging` from `main`; ruleset "protect staging" (no delete, no force-push).
3. Cloudflare `mandalika-pos`, **only after the staging server address is confirmed** (7.3 step 5): Settings >
   Build > Branch control, preview builds on for **`staging` only** (they are off today, `HANDOFF.md:19`).
   Preview variables: copy every production variable, then `VITE_API_URL` = staging server and
   `VITE_APP_ENV=staging`. Preview variables apply to every preview branch, so keep the list to `staging`.
4. Cloudflare: create the POS browser project (section 5), also after 7.3 step 5.
5. Tablet: install the staging APK next to the live app, sign in, bind it to a test outlet.
6. (No read-only ERP key: staging sends with the shared key, owner 2026-12-20.)
7. If wanted (Q4): create a separate free Redis for staging and put its URL into Secret Manager.

**7.3 Claude actions** (each GCP or database write with the owner's typed OK)

1. Secrets, generated and never shown: `JWT_ACCESS_SECRET_STAGING`, `JWT_REFRESH_SECRET_STAGING`
   (`scripts/gen-secrets.sh`), `SEED_ADMIN_PASSWORD_STAGING`, `ERP_SCHEDULER_TOKEN_STAGING`, and
   `REDIS_URL_STAGING` if the owner adds a staging Redis. Shared with production: Sentry DSN, Cloudinary, and the
   ERP key (staging sends with it, owner 2026-12-20).
2. **Dedicated runtime service account** `mandalika-pos-staging-run`: secret-level `secretAccessor` only on the
   `*_STAGING` secrets and the shared ones above, never on `DATABASE_URL_SUPABASE`, `DATABASE_URL`,
   `SEED_ADMIN_PASSWORD` or production's JWT and scheduler secrets. Production's secret references are never
   copied to the staging service.
3. Bucket `gs://mandalika-pos-ota-staging`, public read like production.
4. Copy and neutralise with the S5 wrapper (section 1.4); the admin password reset runs inside it, behind its
   production-hash guard.
5. **First deploy by hand** (`deploy-backend.sh` needs an existing service with a 100% revision,
   `deploy-backend.sh:52-53`): `gcloud run deploy mandalika-pos-staging --source <git archive of the origin/staging
   commit>`, `--service-account mandalika-pos-staging-run`, labels `commit-sha`/`deploy-tag`,
   `--min-instances 0 --max-instances 2`, `--set-secrets DATABASE_URL=DATABASE_URL_STAGING:latest` and the other
   `_STAGING` secrets under their normal names, and plain env `APP_ENV=staging`, `ENV=production`,
   `SENTRY_ENVIRONMENT=staging`, `CORS_ORIGINS`, `PUBLIC_LINK_BASE_URL` = staging address, `TRUSTED_PROXY_HOPS=1`,
   `DB_MAX_CONNS=3`, `REDIS_URL` (staging's own instance, or empty if the owner declines),
   `ERP_INTEGRATION_ENABLED=true`, `ERP_RELAY_ENABLED` = production's value (ON; checked during setup), `ERP_OUTLET_PUSH_ENABLED` = production's value (off), `ERP_BASE_URL`
   (staging ERP), `ERP_BRAND`, `SEED_ADMIN_EMAIL` as in production, plus every other plain variable production
   has (**unknown** list: reading it needs `gcloud run services describe` with the owner's OK). Smoke: `/readyz`,
   `/livez` 200, the log shows no new migration, a sign-in works. Later deploys use
   `deploy-backend.sh <tag> --target staging`.
6. Scheduler jobs (section 2), token read from Secret Manager with gcloud file logging off, as the runbooks do;
   one manual incremental pull (expect 200, few or no changes).
7. First staging APK: `gh workflow run android-release.yml --ref staging -f app_env=staging -f api_url=<staging>`
   (push first: builds use origin). Then a first staging OTA: `make ota-release VERSION=x.y.z TARGET=staging`.
8. Record both environments in `HANDOFF.md` and `RUNBOOK.md`.

**7.4 Releases from then on**

1. Feature PR into `staging`; CI runs on the PR and on the push to `staging`.
2. `deploy-backend.sh <tag> --target staging`, smoke, `promote-backend.sh <tag> --target staging`; staging OTA for
   POS changes; the Backoffice preview rebuilds by itself.
3. The owner or a tester checks it on staging (tablet and browser).
4. **Production, backend first** (the pattern of every release so far, `HANDOFF.md:149,159,164,167`):
   (a) fast-forward `main` to the tested `staging` commit and add one `[CF-Pages-Skip] [skip ci]` commit on top
   (HANDOFF note), pushed together, so Cloudflare does not build the production Backoffice yet;
   (b) `deploy-backend.sh <tag>` (it needs the sha on `origin/main`, `deploy-backend.sh:42`), smoke,
   `promote-backend.sh <tag>`; (c) push a commit that does trigger Cloudflare (for example an empty
   `[skip actions]` commit), which publishes the Backoffice; (d) production OTA if POS changed (S1 refuses a
   production OTA whose commit is not on `origin/main`). Never fast-forward with a Backoffice-triggering tip.
5. Backoffice-only fixes and docs go straight to `main` (owner's rule). After each, **merge `main` back into
   `staging`**, so step 4 stays a fast-forward and the released commit is the tested one.

**7.5 Rollback.** None of these steps touches production except the read-only dump (a read lock while it runs).

| Step | Rollback |
|---|---|
| Code slices, push triggers | revert the PR; defaults are production |
| Supabase copy | drop `public` and restore again, or delete the project |
| Secrets | disable or delete the `_STAGING` versions |
| Cloud Run staging | delete the service; later releases: `update-traffic` to the previous revision |
| Scheduler jobs | pause or delete the `-staging` jobs |
| Bucket | delete `mandalika-pos-ota-staging` |
| Cloudflare | preview builds off, Preview variables cleared, POS browser project deleted (production builds only from `main`) |
| Tablet | 0 pending, then uninstall the staging app; the live app is untouched |

---

### Decisions taken (my call, routine)

- Staging data is refreshed on request, not on a schedule.
- `main` is merged back into `staging` after every straight-to-`main` fix; the `staging` ruleset forbids
  force-push and deletion.
- The browser POS project is called `mandalika-kasir-staging`.
- The double CI runs and the extra scheduler jobs (about $0.10 each per month beyond 3) are accepted.
- The staging Data API is switched off; production's project is checked for the same exposure during setup.
- Staff passwords stay as copied (test data); only the admin password is reset.

### Owner's answers (all questions answered 2026-12-20)

1. **ERP sending on staging: DECIDED (owner, 2026-12-20): send to the same staging ERP as production**, after the
   copy step deletes the copied undelivered documents (section 2). Slice S6 is not needed.
2. **Read-only staging ERP key: DECIDED (owner, 2026-12-20): not needed;** staging uses the shared key.
3. **Customer phone numbers: DECIDED (owner, 2026-12-20): not masked.** Staging is used by internal employees,
   mostly with their own numbers.
4. **A separate free Redis for staging: DECIDED (owner, 2026-12-20): yes,** staging's own instance, never
   production's.

### Unknowns, checked during setup

Production's full Cloud Run env list and runtime service account; the schema of `pg_trgm` and the server version;
today's database size; whether `erp-catalog-pull-full` exists; Cloudflare's build settings (Node version); what
Capgo sends as `app_id`; whether Supabase counts the pull job as activity; the relay's state today (last restated
ON on 2026-12-02).

### Top risks

1. **A staging app syncing to production**, through copied `ota_releases` or a bundle built without the staging
   variables. Mitigation: delete the rows; separate bucket; OTA built per target (S1); S4 refuses a mismatched
   `api_url`; S3 fails a staging build that carries the production address; `cap sync` guard for an empty address.
2. **Staging sending to the shared ERP** (a copied document would 409-kill production's copy; both systems' stock
   in one ERP ledger). Mitigation: the copy step deletes every undelivered `erp_outbox` row and checks for 0; own
   device code and +90000 sequences; offset schedules for the shared key's rate limit. Mixed ERP test data is
   accepted by the owner.
3. **Restoring or neutralising the wrong database.** Mitigation: S5 hash guard against both production secrets;
   no `db-restore.sh --clean`; the label typed back.
4. **Staging customer links pointing at production** (empty `PUBLIC_LINK_BASE_URL` means production). Mitigation:
   the S2 boot guard.
5. **Copied customer data readable through Supabase's Data API.** Mitigation: switch it off before the restore.
6. **Branch drift**, so the released commit is not the tested one. Mitigation: merge-back rule and fast-forward.
7. **The browser POS skips the native journal and printing.** Sync-sensitive changes still need the staging APK.
8. **The staging server mounting production's database secret.** Mitigation: a dedicated staging service account
   with access only to the `*_STAGING` secrets and the shared ones; `deploy-backend.sh --target staging` refuses
   unless `DATABASE_URL` maps to `DATABASE_URL_STAGING`.
9. **The production Backoffice going live before its backend** when `main` moves to the staging commit.
   Mitigation: the backend-first recipe in section 7.4.
10. **A staging commit published as a production OTA** (staging commits are CI-green too). Mitigation: S1's
    ancestry check, `origin/main` for production and `origin/staging` for staging.
