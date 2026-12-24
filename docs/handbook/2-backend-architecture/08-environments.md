# 8. Environments

In short: there are two cloud environments, production and staging, built from the same code and kept apart on
purpose: separate Cloud Run services, Supabase projects, Redis instances, OTA buckets, secrets and Android apps.
They share only the ERP, Sentry, Cloudinary and the Google Cloud project. Testing happens on staging. Both
environments currently hold test data, because the product is pre-launch.

## 8.1 Side by side

| Piece | Production | Staging |
|---|---|---|
| Git branch | `main` (renamed from `prod-hardening` on 2026-12-20) | `staging` (protected by a ruleset) |
| Cloud Run service | `mandalika-pos` | `mandalika-pos-staging` |
| Project and region | `mandalika-pos`, `asia-southeast2` | same |
| Instances | max 4 by default (`MAX_INSTANCES`); min not set by any repo script (not verified) | min 0, max 2 |
| Runtime account | Private supplement (ask the SA) | `mandalika-pos-staging-run`, access only to the staging secrets and a few shared ones |
| Database | Supabase project `mandalika-pos-test` (Singapore), moved from Neon on 2026-11-20 | Own free Supabase project |
| Database secret | env `DATABASE_URL` reads the secret `DATABASE_URL_SUPABASE` | env `DATABASE_URL` reads the secret `DATABASE_URL_STAGING` |
| Redis | Upstash | Own Upstash, secret `REDIS_URL_STAGING` |
| OTA bucket | `gs://mandalika-pos-ota` | `gs://mandalika-pos-ota-staging` |
| Scheduler jobs | `erp-relay`, `erp-catalog-pull-incremental`, `erp-catalog-pull-full` | `erp-relay-staging`, `erp-catalog-pull-incremental-staging` |
| Backoffice | Cloudflare Pages project `mandalika-pos`, production branch `main` | Preview deployments of the same project, branch `staging` only |
| Browser POS | Cloudflare Pages project name not verified | Pages project `mandalika-kasir-staging`, production branch `staging` |
| Android app | `com.mandalika.pos`, "Mandalika POS" | `com.mandalika.pos.staging`, "Mandalika POS Staging" (installs side by side) |
| ERP | The staging ERP, key from the secret `ERP_STAGING_API_KEY`, relay ON | The same staging ERP, same key, relay ON |
| Sentry | Shared DSN; label from `SENTRY_ENVIRONMENT`, else `APP_ENV`, else `ENV` (production's value not verified) | Same DSN, `SENTRY_ENVIRONMENT=staging` |
| Staging marker | none | Page title starts with `STAGING · `, a STAGING label at the top |

### Staging service variables

`APP_ENV=staging`, `ENV=production` (so the boot safety checks run), `SENTRY_ENVIRONMENT=staging`,
`PUBLIC_LINK_BASE_URL` set to the staging address, `ERP_OUTLET_PUSH_ENABLED=false`, `ERP_RELAY_ENABLED=true`,
`TRUSTED_PROXY_HOPS=1`, a small `DB_MAX_CONNS` (3 at setup). The full production variable list is not recorded in the
repo; read it with `gcloud run services describe` when needed, with the System Analyst's OK.

### What this means for testing

- Production's ERP key reads the secret named `ERP_STAGING_API_KEY`, so **production and staging both write to the
  same staging ERP**. Production's relay is ON, and so is staging's. ERP stock and reports therefore mix production
  and staging test data. The owner accepted this on 2026-12-20, and the ERP team is told to expect test traffic.
- Staging holds a copy of production's test data with **customer phone numbers unmasked**. Never export customer lists
  off staging, blur names and phone numbers in screenshots and reports, and use made-up customers for new data.
- QA and security testing happen on staging only. Load and security tests follow the private supplement; agree them
  with the SA first. The ERP host itself is not a direct target; only our server is.
- Production is never a test target.

## 8.2 Secrets and naming

Secrets live in Google Secret Manager and reach Cloud Run through secret references. Staging names end in `_STAGING`.
Values are never written in the repo, in chat, in issues or in commit messages.

| Secret name | Used for | Notes |
|---|---|---|
| `DATABASE_URL_SUPABASE` | Production database | Session pooler address |
| `DATABASE_URL` | The retired Neon database | **Never use it.** Old docs and one CLI example still reference it. |
| `DATABASE_URL_STAGING` | Staging database | Own Supabase project |
| `REDIS_URL` / `REDIS_URL_STAGING` | Redis | |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` and `_STAGING` pairs | Token signing | Staging tokens are useless on production and the reverse |
| `SEED_ADMIN_PASSWORD` / `SEED_ADMIN_PASSWORD_STAGING` | Bootstrap admin; also used by `ota-release.sh` to log in | |
| `ERP_STAGING_API_KEY` | ERP bearer key, shared by both environments | Running revisions keep the old value until a new revision starts |
| `ERP_SCHEDULER_TOKEN` / `ERP_SCHEDULER_TOKEN_STAGING` | Shared secret of the scheduler routes | At least 32 characters |
| `SENTRY_DSN`, `CLOUDINARY_API_SECRET` | Shared by both services | Readable by the staging runtime account |

Rules: never pass a secret through `--env` (plain environment values only, no commas); scripts read secrets with
`gcloud secrets versions access` into variables and never echo them; gcloud argument logging is turned off
(`CLOUDSDK_CORE_DISABLE_FILE_LOGGING=1`) around commands that carry a secret; rotate any secret that may have
leaked, then remove it from the tree. `scripts/gen-secrets.sh` generates strong JWT secrets and a seed password.

The staging runtime account must never be granted production secrets. The deploy script refuses to deploy a staging
revision unless the service runs as that account, `APP_ENV` is `staging`, and `DATABASE_URL` maps to
`DATABASE_URL_STAGING`.

## 8.3 Cloudflare Pages

- The Backoffice is built by Cloudflare on every push to the production branch (`main`). A head commit whose subject
  starts with `[CF-Pages-Skip]` is not built. Preview builds are on for branch `staging` only; Preview variables
  (`VITE_API_URL`, `VITE_APP_ENV=staging`) apply to every preview branch, so keep the branch list to `staging`.
- The browser POS project `mandalika-kasir-staging` builds from `staging` and has `VITE_API_URL`, `VITE_APP_ENV=staging`
  and `VITE_BACKOFFICE_URL`.
- A build guard (`scripts/ci/app_env_guard.mjs`, used by the apps' Vite config) fails a staging build that carries
  production's server address, and a production build that carries a staging server. A wrong variable shows up as a
  failed build, never as a staging screen talking to production.
- A merge into `staging` builds both staging sites unless the head commit carries `[CF-Pages-Skip]`.
- Check after a change: the title starts with `STAGING · `, the STAGING label shows, and a wrong sign-in from the page
  returns 401 from the staging server.

## 8.4 Staging data: copy and neutralise

Script: `scripts/staging/copy-prod-to-staging.sh`, one subcommand per approval:

| Subcommand | Effect |
|---|---|
| `inspect` | Read-only look at production (version, size, extensions) |
| `dump <file>` | Read-only dump of the `public` schema of production to a file |
| `restore <file>` | **Writes staging.** Needs `TRGM_SCHEMA=public CRYPTO_SCHEMA=extensions` (the schemas production keeps the extensions in; `inspect` shows them). Leaves a `_staging_copy` marker table. |
| `neutralise` | **Writes staging.** Runs `scripts/staging/neutralise.sql`, then reads back. Refuses without the `_staging_copy` marker or if already neutralised. |
| `reset-admin` | **Writes staging.** Sets the admin password to `SEED_ADMIN_PASSWORD_STAGING` (needs `SEED_ADMIN_EMAIL`; refuses without the marker). It runs `cmd/seed`, which also migrates the staging database, so run it from the commit you are about to deploy. |
| `counts prod` or `counts staging` | Row counts to compare after a restore |

Safety guards (`scripts/staging/guard.sh`): every write refuses a target equal to a production database URL, needs the
Supabase project reference typed back, and never prints a connection string. The pooler shares one host between
projects, so the project reference identifies the target. Tests: `scripts/staging/guard.test.sh` runs in CI with fake
addresses.

What `neutralise` changes so staging cannot hurt production or the ERP:

- Empties `ota_releases` (production bundles must not reach staging apps) and `refresh_tokens`.
- Deletes undelivered `erp_outbox` rows (pending, held, sending, dead); delivered and replayed rows stay.
- Inserts a staging device code `STA`, so staging receipt codes start at `STB`.
- Adds 90000 to the document and transfer sequences (SJ, TT, ADJ, PB, SMK, RT, ISJ, ITT, MND, TRF, ITRF) so document
  numbers stay apart. Moved for 2026 and 2027 only: do a refresh after 2027.
- Empties `receipt_links` (ratings stay with the link cleared), test prints and error logs, and closes open documents.

### Procedure: refresh staging data (needs the System Analyst's go-ahead)

1. Staging tablets and browsers at 0 pending, then cleared (their device codes disappear with the refresh).
2. Pause the `-staging` scheduler jobs. Keep staging Backoffice unused.
3. `dump`, `restore`, `neutralise`, `reset-admin`, `counts staging` against `counts prod`.
4. Resume the jobs. Delete the dump file: it holds customer data.

## 8.5 Accounts on staging

The System Analyst creates one staging Backoffice account per person with the least role the person's tests need and
hands the password over privately. Passwords are never written in this handbook, in tickets or in the repo.
