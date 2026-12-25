# 6. Regression checklists per release type

**In short:** every release is tested on staging first, except Backoffice-only fixes and docs, which may go
straight to `main` with the SA's OK. Pick the table for the release type, tick each line, and record the
result. Smoke checks come from the steps the team actually used on past releases (HANDOFF progress entries).

**Where these tables run.** QA runs every line on **staging**. Lines marked **(SA, production leg)** are run
by the SA on production after the release; QA never touches production. For a Backoffice-only change that
goes straight to `main`, QA verifies on staging after `main` is merged back into `staging`.

## 6.1 Release rules in one place

- Server, database and POS changes go through staging first. Backoffice-only fixes and docs may go straight to
  `main` with the SA's OK. After a straight-to-`main` change, `main` is merged back into `staging`.
- Pushes to `main`, deploys, DB writes and settings changes need the SA's go-ahead.
- Backend goes first. The Backoffice and the POS wait for a backend that serves the API they need.
- The release scripts (`scripts/deploy-backend.sh`, `scripts/promote-backend.sh`, `scripts/ota-release.sh`) call
  `scripts/lib/require-green-ci.sh`. It refuses unless the tree is clean, HEAD is pushed, and the latest push
  runs of **four** workflows are green on that exact commit: `quality.yml`, `backend.yml`, `postgres.yml`,
  `browser.yml`. There is no bypass flag.
- A fifth gate, `dependency-security.yml`, runs on pushes to `main`, `staging` and `gate/**`, on pull requests,
  when called and once a week on `main`, but is **not** part of that release check.
  Past release notes say "five gates green". Check the dependency gate yourself before you sign off.
- The staging backend tag must start with `stg-`; production tags must not.
- The deploy creates a revision with 0 percent traffic. The new revision already runs migrations on the shared
  database at start, so a no-traffic revision is not free of risk. Migrations are forward only.

How to get a release candidate on staging (the SA runs these):

```bash
scripts/deploy-backend.sh stg-<tag> --target staging      # new revision, 0% traffic
scripts/promote-backend.sh stg-<tag> --target staging     # after smoke on the tag URL
make ota-release VERSION=x.y.z TARGET=staging             # POS web layer
gh workflow run android-release.yml --ref staging -f app_env=staging -f api_url=<staging server address>
```

## 6.2 Common smoke (every backend release, on the tag URL, then again after promote)

Use `<tag URL>` as printed by the deploy script. These need no login.

```bash
curl -s -o /dev/null -w "%{http_code}\n" <tag URL>/readyz     # expect 200
curl -s -o /dev/null -w "%{http_code}\n" <tag URL>/livez      # expect 200
curl -s -o /dev/null -w "%{http_code}\n" <tag URL>/api/v1/orders                 # expect 401
curl -s -w "\n%{http_code}\n" -X POST <tag URL>/api/v1/auth/login -H 'Content-Type: application/json' -d 'not json'
```

The last call is a malformed sign-in (the body is not JSON). Past releases expected 400 with "invalid body".

For CORS, send an `Origin` header.

| # | Check | Expected | Done |
|---|---|---|---|
| S1 | `/readyz` | 200 | |
| S2 | `/livez` | 200 (status "ok"; "degraded" means Redis is down) | |
| S3 | A private route without a token (`/api/v1/orders`) | 401 | |
| S4 | Malformed sign-in body | 400 "invalid body" | |
| S5 | New routes added in this release, unauthenticated | 401 (they were 404 on the old revision) | |
| S6 | CORS: the staging Backoffice origin | allowed | |
| S7 | CORS: the production Backoffice origin sent to staging | refused (no allow header). The mirror check (production refuses the staging origin) is the SA's production leg | |
| S8 | Log after promote | no ERROR lines and no 5xx on the new revision (ask the SA to read the logs) | |

## 6.3 Backend release (no migration)

Preconditions: the four gates green on the release commit; the previous revision name recorded as the
rollback target; "env var names identical to the previous revision" confirmed by the SA.

| # | Check | Expected | Done |
|---|---|---|---|
| B1 | Release commit, its CI run links, rollback revision | recorded in the release note | |
| B2 | Env var names on the new revision equal the previous revision (SA reads the revision) | identical (values may differ only by intent) | |
| B3 | Common smoke S1 to S7 on the 0 percent tag URL | all pass | |
| B4 | The changed behaviour, using its test cases from chapter 5 | pass on the tag URL | |
| B5 | Sales smoke: online sale `QA-SALE-01`, refund `QA-REF-01` | pass | |
| B6 | Sync smoke: replay of one batch (`QA-SYNC-02`, API part) and batch limits `QA-SYNC-08` | one order, 413/400 rules hold | |
| B7 | Auth smoke: `QA-AUTH-01`, `QA-AUTH-03`, `QA-AUTH-04` | pass | |
| B8 | ERP: one sale row moves to **Terkirim** `QA-ERP-01` | pass | |
| B9 | After promote: S1 to S3, S8 | pass | |
| B10 | The old revision still serves the new data (additive) if rollback is planned | confirmed by the backend dev | |

## 6.4 Migration release

A migration is forward only. A rollback means a restore. Rules from `RUNBOOK.md`: the previous revision must
tolerate new additive columns; do not drop or rename a column while an older revision can receive traffic.

| # | Check | Expected | Done |
|---|---|---|---|
| M1 | The migration is additive (new table, nullable column) or has a written contract plan | reviewed by the backend dev | |
| M2 | Release log shows "migrations applied" and no error on the 0 percent revision (SA reads the log) | yes | |
| M3 | Migration numbers are unique and in order (next free number on `main`) | yes | |
| M4 | Staging: run a migration on a copy that has data (the refreshed staging copy) | passes; time and lock use noted | |
| M5 | Row counts of key tables before and after (`orders`, `stock_movements`, `erp_outbox`, `users`), run by the SA on staging | unchanged unless the migration changes them | |
| M6 | The previous revision still starts and serves traffic against the new schema | yes (rollback is safe) | |
| M7 | Backfills ran once and a re-run changes nothing | yes | |
| M8 | The ledger invariant `QA-STK-14` after the migration | all three agree | |
| M9 | After a restore (only if one happens): the SA advances `outlet_stock_seq` past its old maximum | done | |
| M10 | Common smoke S1 to S8 | pass | |

## 6.5 Backoffice-only release

The Backoffice (Cloudflare Pages) builds and deploys on every push to `main` unless the head commit starts with
`[CF-Pages-Skip]`. Deploy it after the backend it needs. There is no documented smoke step for it in the
repo, so this table is the proposal that matches what past releases did (check the live bundle).

| # | Check | Expected | Done |
|---|---|---|---|
| C1 | The backend it needs is already live (or promoted at the same time) | yes | |
| C2 | The Cloudflare Pages build is green (SA, production leg for `main`; staging preview for QA) | yes | |
| C3 | The page title and label match the environment: STAGING label on staging; none on production (SA, production leg) | yes | |
| C4 | A string or label from this release appears in the deployed bundle or on the screen (staging for QA; SA on production) | yes | |
| C5 | Sign-in works for admin and for a manager | yes | |
| C6 | The changed screen, with its chapter 5 cases | pass | |
| C7 | A neighbour screen of each role still opens (`QA-AUTH-08`) | pass | |
| C8 | Lists, filters, pagination and exports on the changed screen (`QA-RPT-03`) | pass | |
| C9 | Browser console has no new errors; network shows no 4xx or 5xx you did not expect | clean | |
| C10 | After a straight-to-`main` change: `main` merged back into `staging` | done | |
| C11 | Rollback plan: revert the commit; Cloudflare keeps earlier deployments | noted | |

## 6.6 POS OTA release (web layer)

Gate: `make ota-release VERSION=x.y.z [TARGET=staging]` (clean, pushed, four green gates, commit on the target
branch, version not already the current release). One bundle targets one native versionCode.

| # | Check | Expected | Done |
|---|---|---|---|
| O1 | Bundle version is higher than the live one; target versionCode noted | yes | |
| O2 | The staging bundle is tested before the production one is published (the production publish is the SA's leg) | yes | |
| O3 | Journal-adjacent files changed since the APK's build commit? | if yes, the acknowledgement was given on purpose and the first tablets are watched | |
| O4 | `/ota/check` offers the new version to the previous version `QA-OTA-02` | yes | |
| O5 | `/ota/check` answers "up-to-date" for the newest version | yes | |
| O6 | Checksum of the downloaded zip equals the check answer `QA-OTA-03` | equal | |
| O7 | Update applies on a test tablet when the cart is empty `QA-OTA-04` | yes | |
| O8 | Queued items survive the update `QA-OTA-05` | yes | |
| O9 | A sale, a refund and a shift close after the update | pass | |
| O10 | The tablet shows the new version under "Tablet POS" | yes | |
| O11 | No second offering of the same version to the same tablet | yes | |
| O12 | Rollback plan: a higher version, or an APK; a confirmed bundle is never auto-reverted | noted | |

## 6.7 APK release

| # | Check | Expected | Done |
|---|---|---|---|
| A1 | The release commit is pushed to origin (the workflow builds from origin) | yes | |
| A2 | `versionCode` is higher than the previous build | yes | |
| A3 | The four workflows were green for the build | yes | |
| A4 | `release-manifest.json`: commit, app environment, application id, server address, checksum | match the intent | |
| A5 | `release_type=production` only for a real release; `test` keeps debug settings | as intended | |
| A6 | `apksigner verify --print-certs` shows the project certificate | yes | |
| A7 | Install over the old app with `adb install -r`, 0 pending `QA-APK-02` | session and queue survive | |
| A8 | Install with items pending `QA-APK-03` | queue intact | |
| A9 | Fresh install: sign-in, device registration, shift, sale, print `QA-APK-04`, `QA-APK-07` | pass | |
| A10 | Offline sale and sync `QA-SYNC-01` | pass | |
| A11 | Kill and restart with a full queue `QA-SYNC-03` | queue intact | |
| A12 | "Perlu APK baru" shows for older builds `QA-APK-05` | yes | |
| A13 | Old OTA bundles are not offered to the new versionCode | yes | |
| A14 | APK and manifest stored in the team's release folder; fleet install plan agreed with the SA | yes | |
| A15 | A production APK build, its install and its checks (SA, production leg; QA tests the staging APK only) | per SA | |

## 6.8 ERP change

Applies to the relay, the catalog pull, mappings, payload shape and the ERP key.

| # | Check | Expected | Done |
|---|---|---|---|
| E1 | The ERP team knows the change and the test window | yes | |
| E2 | (SA) Relay flags unchanged in the new revision: `ERP_RELAY_ENABLED`, `ERP_BASE_URL`, `ERP_BRAND` (never changed after the first send), `ERP_OUTLET_PUSH_ENABLED` (off) | identical | |
| E3 | (SA) After a new ERP key version: a no-change revision was created so running revisions pick it up | done | |
| E4 | Sale, refund, void, Stok Masuk/Keluar documents `QA-ERP-01`, `QA-ERP-02` | **Terkirim** | |
| E5 | Held rows still hold, dead rows still show the ERP error `QA-ERP-03`, `QA-ERP-05` | yes | |
| E6 | Replay is idempotent `QA-ERP-04` | replayed | |
| E7 | Catalog pull: no duplicates; priced, active, sellable rules `QA-ERP-07` | pass | |
| E8 | Payload frozen at first build: a retry sends the same bytes | yes | |
| E9 | Contract file `docs/integration/stock-documents.v1.yaml` updated and the ERP team agrees | yes | |
| E10 | Totals tie out after the relay catches up `QA-ERP-09` | agree | |

## 6.9 Release sign-off

Write one line per release in your own log:

```
Release: <tag or version>   Type: <backend|migration|backoffice|ota|apk|erp>   Date: <yyyy-mm-dd>
Commit: <sha>   Rollback target: <revision or version>
Checks failed: <ids or none>   Open findings: <issue links, no security detail>
QA sign-off: <role>   SA decision: <go/no-go>
```
