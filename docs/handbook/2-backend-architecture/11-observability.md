# 11. Observability

In short: the backend reports health on three unauthenticated endpoints, writes one structured JSON log line per
request plus named warning keys, sends panics to Sentry and to the `error_logs` table, and exposes the ERP queue and
sync review queue in the Backoffice. There is no alerting configuration in the repo (not verified elsewhere), so
someone must look.

## 11.1 Health endpoints

| Endpoint | Auth | Checks | Answers |
|---|---|---|---|
| `GET /readyz` | none | Nothing (process is up) | 200 `{"data":{"status":"ready"}}`. Used for promote checks and smoke tests. |
| `GET /livez` | none | Database ping; Redis status | 503 `{"data":null,"error":"db down"}` with `Retry-After: 5` when the database is down. 200 `{"data":{"status":"ok","db":"ok","redis":"ok"}}` when all is up. 200 with `"status":"degraded"` and `"redis":"down"` or `"disabled"` when Redis is the problem. |
| `GET /healthz` | none | Same handler as `/livez` | **Do not use on Cloud Run:** the platform reserves `/healthz` and answers its own 404 before the app sees it |

`/readyz` deliberately touches no dependency, so a transient database blip does not kill the instance. Use `/livez` to
see whether the database is reachable.

## 11.2 Logs

- Logs are structured `slog`: JSON in production, text in development. Cloud Run collects stdout.
- Read recent logs:

```bash
gcloud run services logs read mandalika-pos --region asia-southeast2 --project mandalika-pos
gcloud run services logs read mandalika-pos-staging --region asia-southeast2 --project mandalika-pos
```

- Every request writes one `http_request` line: `method`, `path`, `status`, `bytes`, `duration_ms`, `request_id`, `ip`.
  Query strings are not logged. The line is written even for an aborted response.
- Sync batch failures log the item type, idempotency key and code, with the raw error server-side only.
- OTA checks log `ota check` with opaque identifiers, which lets you measure how many tablets run which bundle.
- gcloud writes command arguments into its own log files; run secret-carrying commands with
  `CLOUDSDK_CORE_DISABLE_FILE_LOGGING=1`.

### Named log keys worth searching

| Key | Meaning |
|---|---|
| `redis_breaker_open` / `redis_breaker_closed` | Redis skipped for 30 s after 3 consecutive transport errors, and recovered |
| `redis_degraded_at_start`, `redis_disabled`, `redis_url_invalid_running_without_cache` | Redis not available at boot |
| `access_token_revoked` | A token older than the user's rights version was refused (expected after a role change) |
| `auth_version_unavailable` | The rights version could not be read; clients get 503 |
| `perm_version_publish_failed`, `refresh_mirror_failed`, `admin_password_reset_marker_failed`, `admin_password_reset_key_delete_failed` | Best-effort Redis writes failed; matters before a rollback (chapter 12) |
| `refresh_reuse_detected`, `refresh_remint` | A refresh token was replayed far after rotation, or just after (a lost response) |
| `client_ip_fallback` | The forwarded header was missing or malformed and the TCP peer was used; a warning, except for a missing header |
| `refresh_sweep`, `login_events_purge`, `error_log_sweep` | Boot-time clean-ups and how many rows they removed |
| `sync batch item failed` | A sanitised item failure with its raw error |

## 11.3 Error reporting

- **Sentry.** Enabled by `SENTRY_DSN`; `SENTRY_ENVIRONMENT` labels the environment. Panics are recovered by
  `sentryRecoverer`, reported, logged and answered with a 500. A deliberate abort of a streamed response (a failed CSV
  export) is re-raised so the connection drops instead of ending as a silent, truncated 200.
- **`error_logs` table.** The panic recoverer also writes a row. Tablets and the Backoffice post client errors
  (sync, runtime, print) with `POST /error-logs`; every payload is redacted on the device and again on the server
  (credentials, customer phone, email, name and address, bearer tokens, URL secrets). Rows live **60 days**: a sweep
  deletes old rows in batches of 1000 (at most 20 batches, advisory-locked so one instance sweeps) at boot and at most
  hourly after that, and the read endpoint hides older rows anyway.
- **Who can read them.** Only the admin role (`GET /error-logs`); the Backoffice "Log Error" tab shows for admin only.
- Private supplement (ask the SA): error-log rows written before redaction existed.

## 11.4 Operational views in the Backoffice and database

| Question | Where to look |
|---|---|
| Are ERP documents flowing? | Backoffice "Integrasi ERP" (admin): counts by status, dead-letter view, "Kirim sekarang", per-document "Kirim ulang". SQL: `SELECT status, count(*) FROM erp_outbox GROUP BY status;` |
| Did the last catalog pull work? | `GET /admin/erp/sync-runs`; tables `erp_sync_runs`, `integration_watermarks` |
| Which items did tablets give up on? | Sync review items (permission `resolve_sync_review`); table `sync_review_items` |
| Who signed in, from where and with which app version? | "Riwayat Login" (permission `view_login_history`) |
| Which tablets run which app and bundle? | "Pengaturan > Tablet POS" (`pos_devices`) |
| Oversold sales | Oversell report and records (`sale_stock_exceptions`) |
| Is stock consistent with the ledger? | `stock_movements` sums per location against `outlet_variant_stock`; ledger reads under `/inventory/*` ("kartu stok") |

## 11.5 Checks after a deploy

1. `/readyz` and `/livez` return 200 on the tag URL.
2. The log shows the migration (if any), no restart loop, and no `redis_*` or `refresh_mirror_failed` lines.
3. An authenticated route returns 401 without a token; the production Backoffice origin is allowed by CORS and the
   staging origin is refused (and the reverse on staging).
4. One normal sale on staging or one sync batch from the test tablet succeeds.
5. After promote, repeat the first three checks on the service address.
6. For ERP-touching releases: the outbox holds no growing `dead` or `held` count, and a pull run completes.

## 11.6 Gaps

- No alert rules, uptime checks or dashboards are recorded in the repo; Sentry alert rules and project settings are not
  verified. Cloud Scheduler job state, Cloud Run min instances and the Supabase backup configuration are not recorded
  either. Ask the System Analyst for the current values.
- The daily backup has two e-mail alerts, created by `ops/backup/setup.sh` (a failed run; no good run for 26 hours):
  `docs/runbooks/backup.md`. They exist only after that set-up.
- The Backoffice polls all order pages every 12 seconds (listed under known gaps in `HANDOFF.md`); keep that in mind when
  reading load on the database.
