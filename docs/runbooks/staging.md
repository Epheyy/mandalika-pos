# Staging environment runbook

Operator guide for the staging environment. Production steps are in `RUNBOOK.md`.
Design history: `docs/plans/2026-12-20-staging-plan.md`.

## What staging is

| Piece | Staging |
|---|---|
| Git branch | `staging` |
| Server | Cloud Run service `mandalika-pos-staging`, project `mandalika-pos`, region `asia-southeast2`, min 0 / max 2 instances |
| Server address | https://mandalika-pos-staging-538849926142.asia-southeast2.run.app |
| Runtime account | `mandalika-pos-staging-run`, access only to the `*_STAGING` secrets plus `SENTRY_DSN`, `CLOUDINARY_API_SECRET`, `ERP_STAGING_API_KEY` |
| Database | own Supabase project, secret `DATABASE_URL_STAGING`; Data API off; default anon/authenticated access removed |
| Redis | own instance, secret `REDIS_URL_STAGING` |
| OTA bucket | `gs://mandalika-pos-ota-staging` |
| Scheduler | `erp-catalog-pull-incremental-staging` (`7-59/15 * * * *`), `erp-relay-staging` (`1-59/2 * * * *`) |
| ERP | the same staging ERP and the same key as production; relay ON |
| Android app | `com.mandalika.pos.staging`, "Mandalika POS Staging" |
| Backoffice | preview at `staging.mandalika-pos.pages.dev` (branch `staging`) |
| Browser POS | Cloudflare Pages project `mandalika-kasir-staging` |

Service environment variables: `APP_ENV=staging`, `ENV=production` (the boot safety checks run only
when `ENV=production`), `SENTRY_ENVIRONMENT=staging`, `PUBLIC_LINK_BASE_URL` set to the staging
address above, `ERP_OUTLET_PUSH_ENABLED=false`.

## Cloudflare

- Backoffice: Pages project `mandalika-pos`. Preview builds are on for the `staging` branch only; the Preview
  variables are `VITE_API_URL` (staging server) and `VITE_APP_ENV=staging`. Preview variables apply to every
  preview branch, so keep the branch list to `staging`.
- Browser POS: Pages project `mandalika-kasir-staging`, production branch `staging`, preview builds off, with
  `VITE_API_URL`, `VITE_APP_ENV=staging` and `VITE_BACKOFFICE_URL=https://staging.mandalika-pos.pages.dev`.
- A staging build fails (by design) when `VITE_APP_ENV=staging` comes with production's server address, so a
  wrong variable shows up as a failed build, not as a staging screen talking to production.
- A merge into `staging` builds both sites unless the head commit carries `[CF-Pages-Skip]`.
- Check after a change: the page title starts with `STAGING · `, a STAGING label sits at the top, and a
  wrong sign-in from the page returns 401 from the staging server.

## Release flow

Staging first for server, database and POS changes. Backoffice-only fixes and docs go straight
to `main` (then merge `main` back into `staging`).

1. Open the feature PR into `staging` and merge it once CI is green.
2. Backend: `scripts/deploy-backend.sh stg-<tag> --target staging`, then smoke `/readyz`, then
   `scripts/promote-backend.sh stg-<tag> --target staging`.
3. POS web layer: `make ota-release VERSION=x.y.z TARGET=staging` (uses `SEED_ADMIN_PASSWORD_STAGING`).
4. Staging APK: push first (the workflow builds from origin), then
   `gh workflow run android-release.yml --ref staging -f app_env=staging -f api_url=<staging address>`.

Production, backend first:

1. Fast-forward `main` to the tested staging commit, plus one `[CF-Pages-Skip] [skip ci]` commit,
   pushed together.
2. `scripts/deploy-backend.sh <tag>` (production tags must not start with `stg-`).
3. Smoke `/readyz`, then `scripts/promote-backend.sh <tag>`.
4. Push a commit that triggers the Cloudflare Pages build.
5. Production OTA (`make ota-release`) if the POS changed.

Staging tags must start with `stg-`. A reused production tag could otherwise promote an old
production revision.

After a new ERP key version, create a no-change revision so running revisions pick up the new
value (running revisions keep the old one):
`gcloud run services update <service> --update-labels erp-key-refresh=<date>`.

## Refreshing staging data

Script: `scripts/staging/copy-prod-to-staging.sh`. Subcommands:

- `inspect`: read-only look at production.
- `dump <file>`: dump the `public` schema to a file.
- `restore <file>`: needs `TRGM_SCHEMA=public CRYPTO_SCHEMA=extensions` and the typed project ref.
- `neutralise`: runs the neutralising SQL (below).
- `reset-admin`: needs `SEED_ADMIN_EMAIL`.
- `counts <prod|staging>`: row counts for comparison.

What `neutralise` changes:

- `ota_releases` emptied (production bundles must not reach staging apps).
- `refresh_tokens` emptied.
- Undelivered `erp_outbox` rows (pending, held, sending, dead) deleted. Delivered and replayed rows stay.
- Staging device code `STA` inserted, so staging receipt codes start at `STB`.
- `+90000` added to document and transfer sequences (SJ, TT, ADJ, PB, SMK, RT, ISJ, ITT, MND, TRF,
  ITRF), so document numbers stay apart. The sequences were moved for 2026 and 2027 only.
- `receipt_links` emptied (customer ratings stay, with `link_id` cleared).
- Test prints and error logs cleared.
- Open documents closed.

Steps for a refresh:

1. Staging tablets and browsers at 0 pending, then cleared (their device codes go away with the refresh).
2. Pause the `-staging` scheduler jobs. Keep the staging Backoffice unused.
3. Run the steps above (`dump`, `restore`, `neutralise`, `reset-admin`, `counts`).
4. Resume the jobs.

The dump holds customer data. Keep it outside the repo and delete it when done.

Do a refresh after 2027. The document sequences were only moved for 2026 and 2027.

## Rollback

| Change | Rollback |
|---|---|
| Code slice | revert the PR into `staging` |
| Database | drop `public` and restore again, or delete the Supabase project |
| Secrets | disable the secret version |
| Cloud Run | delete the service, or update traffic to the previous revision |
| Scheduler | pause or delete the `-staging` jobs |
| OTA bucket | delete the bucket |
| Cloudflare | turn preview builds off |
| Tablet | 0 pending, then uninstall the staging app |

## Known limits

- The browser POS skips the native journal and printing. Sync-sensitive changes need the staging APK.
- Staging sends real documents to the shared staging ERP, so ERP stock and reports mix production
  and staging test data. The owner accepted this.
