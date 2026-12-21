# 12. Rollback

In short: the server rolls back by moving traffic to the previous Cloud Run revision in seconds. The database does not
roll back: migrations are forward-only and additive, so the old revision still works. Some features make a server
rollback unsafe once they have been used, and then you fix forward. OTA bundles and APKs roll forward only. Every
rollback needs the System Analyst's go-ahead.

## 12.1 Decide: roll back or fix forward

| Situation | Choose |
|---|---|
| A new revision fails smoke before promote | Do not promote. Delete the tag or leave it at 0 percent. Fix and redeploy |
| A promoted revision breaks something and the schema change is additive | Roll back the server (12.2), then fix forward |
| A feature already wrote data the old revision cannot read correctly (see 12.3) | Fix forward; do not roll back |
| A Redis problem happened since the deploy | Check 12.2 before rolling back |
| A bad POS web bundle | Publish a higher-version fix (12.5) |
| A bad migration blocks boot | The old revision keeps serving; fix forward with a new migration file |

Always write down what you changed and why in `HANDOFF.md` afterwards.

## 12.2 Server (Cloud Run)

The deploy and promote scripts print the previous revision. If you lost it, list revisions:

```bash
gcloud run revisions list --service mandalika-pos --region asia-southeast2 --project mandalika-pos
```

Move all traffic back:

```bash
gcloud run services update-traffic mandalika-pos --region asia-southeast2 --project mandalika-pos \
  --to-revisions <previous-revision>=100
```

For staging use the service `mandalika-pos-staging`. Then smoke `/readyz`, `/livez` and one authenticated call.

### Before rolling back: the Redis check

The previous revision accepts a refresh token only if a mirror key for it exists in Redis. The newer revision writes
that mirror (and a password-reset marker, and deletions) on a best-effort basis after the database commit. If Redis was
unhealthy since the deploy, the mirror may be incomplete, and a rollback could sign users out or revive revoked
sessions. Search the logs since the deploy for these keys:

`redis_breaker_open`, `redis_degraded_at_start`, `redis_disabled`, `refresh_mirror_failed`,
`admin_password_reset_marker_failed`, `admin_password_reset_key_delete_failed`.

- None found: roll back.
- Any found: reconcile Redis from Postgres first. (1) For every `refresh_tokens` row that is not revoked and not
  expired, set `refresh:<jti>` to the user id with a time to live equal to its remaining life. (2) For revoked but
  unexpired rows, delete `refresh:<jti>`. (3) For each user whose `refresh_revoked_before` is within the last 30 days,
  set `refresh_revoked_before:<user id>` to that time plus 2 seconds. Use the Redis console you already have. Do not
  roll back past a release that removes the mirror.

### Schema compatibility rule

Migrations cannot be rolled back. The previous revision must tolerate new **additive** columns and tables (it ignores
them). Never drop or rename a column while an older revision can still receive traffic; ship contract changes in a
later release.

## 12.3 Features that block a server rollback

Read the release note and the RUNBOOK section for the feature before rolling back.

| Feature | Safe to roll back only while | If it is unsafe |
|---|---|---|
| Per-line refund (migration 0077) | No `order_refunds` row with `scope = 'partial'` exists | Fix forward. The old binary computes shifts and reports without partial amounts |
| Split payment (migration 0079) | `app_settings.split_tender_enabled_at` is NULL (the setting was never on) | Fix forward. If unavoidable: switch the setting off, wait for tablets to pull, confirm zero pending sales everywhere, accept that queued splits are flattened, then roll back |
| Any feature that a client already depends on | The matching client is not in the field | Roll the client back by OTA only where the bundle can be rolled back; otherwise fix forward |

Check queries are in `RUNBOOK.md` (sections "Per-line refund" and "Split-payment tenders"). Run them as read-only
statements with the SA's OK.

## 12.4 Config-only changes

A flag or variable change creates a new revision; roll it back like code. Specific switches:

- Stop all ERP sending: `ERP_RELAY_ENABLED=false` (or pause the relay job). Rows stay queued; nothing is lost. Documents
  already accepted by the ERP cannot be unsent from our side; corrections go through the ERP team.
- Stop all pulls: `ERP_INTEGRATION_ENABLED=false`, or pause the pull jobs.
- Turn the stock sequence signal off: `SYNC_STOCK_SEQ=off`. Tablets fall back to periodic pulls.
- A changed ERP key needs a no-change revision to take effect, and a rollback of the key needs the same.

## 12.5 POS web layer (OTA)

- An OTA bundle that has not yet confirmed itself (`notifyAppReady`, called after the journal booted and the app first
  rendered) is rolled back by the plugin to the previous good bundle or the APK's built-in bundle, **once**, during its
  first launch (about 30 seconds). That version is never retried on that tablet.
- A bundle that has confirmed is **never** auto-reverted. A later defect needs a **higher-version** fix bundle (roll
  forward) or an APK. The check endpoint offers a release only if it is strictly newer than the device's version, so
  republishing an older bundle does not downgrade anyone.
- There is no unpublish endpoint. To stop distribution of a bad release quickly, publish a corrected bundle with a higher
  version.
- A bundle can only be rolled back safely if it left the journal readable by the previous bundle and by the APK's
  built-in one (RUNBOOK, "Journal rollback-compatibility rule"). Changes to journal files are blocked by the release script
  unless acknowledged.
- Rolling a tablet back to a bundle older than 2.2.0 means it cannot reprint receipts archived in the newer format; it
  refuses the reprint, no money moves.
- Staging OTA: delete the staging bucket objects or the bucket.

## 12.6 Native app (APK)

An APK cannot be rolled back in the field: Android refuses to install a lower `versionCode` over a higher one without
removing the app (platform behaviour), and removing the app while sales are pending loses them. Fix forward with a new
build and a higher `versionCode`. Keep each released APK and its `release-manifest.json` in a safe place: the repo has no
release ledger and CI artifacts expire after 90 days. Never uninstall or clear data on a tablet with pending sales.

## 12.7 Backoffice (Cloudflare Pages)

Revert the change on `main` (a revert PR) and push; Cloudflare rebuilds. HANDOFF entries record the rollback as
"redeploy the Backoffice from <sha>". Whether the Cloudflare dashboard's own rollback to a previous deployment is used is
not verified. A Backoffice rollback never needs a backend rollback if the backend is additive.

## 12.8 Database

- **Stance.** Forward-only. There are no down migrations. To undo data, restore from a backup or fix with a reviewed
  statement.
- **Backups.** `scripts/db-backup.sh` makes a portable custom-format dump with a restore listing check and keeps the last 14
  in the target folder; `scripts/db-restore.sh` restores one and prints row counts to compare. The backup reads the environment
  variable `DATABASE_URL` and the restore reads `TARGET_DATABASE_URL`; fill them from the secret `DATABASE_URL_SUPABASE`
  (production) or `DATABASE_URL_STAGING` (staging), never from the secret named `DATABASE_URL` (the retired Neon
  database). Double-check the restore target: it overwrites that database. Dumps hold personal data and stay out of git. The RUNBOOK backup section was fixed on 2026-12-21 (PR #233). What Supabase backups or
  point-in-time recovery exist for the production and staging projects is **not verified**. Off-host, scheduled, locked
  backups are not built yet (`docs/plans/2026-10-15-a36-backup-build-plan.md`). The databases hold test data today.
- **After any restore**, advance `outlet_stock_seq` past its pre-restore maximum (migration 0057). Otherwise a counter
  that climbs back past an old tablet value could retire a low-range own sale wrongly. Tablets also need to pull.
- **Staging** can be rolled back by dropping `public` and restoring again, or by deleting the Supabase project.

## 12.9 Staging rollback table

| Change | Rollback |
|---|---|
| Code slice | Revert the PR into `staging` |
| Database | Drop `public` and restore again, or delete the Supabase project |
| Secrets | Disable the secret version |
| Cloud Run | Update traffic to the previous revision, or delete the service |
| Scheduler | Pause or delete the `-staging` jobs |
| OTA bucket | Delete the bucket |
| Cloudflare | Turn preview builds off |
| Tablet | 0 pending, then uninstall the staging app |
