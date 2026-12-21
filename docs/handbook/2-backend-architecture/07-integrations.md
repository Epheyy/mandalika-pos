# 7. Integrations

In short: the backend talks to an ERP (catalog in, stock documents out), publishes POS web-layer updates over the
air, and uses Redis, Sentry and Cloudinary as helpers. Every integration is built so that its failure never blocks a
sale: the ERP and Redis are optional at the moment of sale, and OTA is best effort.

## 7.1 ERP: what is exchanged

The ERP is the catalog master and the stock ledger of record. The contract is
`docs/integration/2026-10-21-serah-terima-erp-pos.md` plus the ERP's own API file in `backend/api/erp/`. Code is in
`backend/internal/integration/erp`. The ERP team owns the ERP host: it is another team's system, and our traffic
reaches it only through our own server.

| Direction | What | Trigger |
|---|---|---|
| ERP to POS (pull) | Finished goods and outlets | Cloud Scheduler job, Backoffice button, or the CLI |
| POS to ERP (relay) | Stock documents (sales, refunds, transfers, receipts, adjustments, counts, opening, write-offs) | Cloud Scheduler job every 2 minutes, Backoffice "Kirim sekarang", or the CLI |
| POS to ERP (outlet push) | Create an outlet in the ERP | Part of a pull, only when `ERP_OUTLET_PUSH_ENABLED` is on (off) |

All calls are HTTPS with a bearer key. The ERP never calls the backend.

## 7.2 Feature flags and switches

| Switch | Where | Effect when off |
|---|---|---|
| `ERP_INTEGRATION_ENABLED` | env | Both pull routes answer 503 ("ERP integration disabled"); no ERP config is required |
| `ERP_RELAY_ENABLED` | env | Documents accumulate in `erp_outbox`; nothing is sent |
| `ERP_OUTLET_PUSH_ENABLED` | env | No outlet is created in the ERP (staging: always off) |
| `ERP_SCHEDULER_TOKEN` unset | secret | Both internal routes answer 503 (disabled) |
| Scheduler job paused | Cloud Scheduler | No automatic runs; manual runs still work |

Today (2026-12-21) the relay is ON in production and staging, and both send to the same staging ERP with the same
key. Chapter 8 explains why that matters. The relay is "off by default in code" (`erp-relay.md`); the production
value is set on the Cloud Run service.

## 7.3 The catalog pull

Rules are in `docs/runbooks/erp-catalog-sync.md` (mapping v3). The essentials:

- The ERP's stable `slug` is the key: `product_variants.erp_slug` and `outlets.erp_slug`. The ERP finished-good `code`
  is the variant `sku`. One ERP finished good is one POS product variant; the fragrance part of the code groups sizes
  into one product.
- The pull creates and updates only what the ERP owns. It never changes an existing product's name, category, brand,
  sellable flag or images, a variant's size, price or barcode, an outlet's name, address or phone, or any bundle,
  recipe, loyalty or stock data. A new sellable variant arrives **not sellable** until priced.
- Items flagged "others" (display, tester, packaging) become their own non-sellable products.
- An ERP outlet that matches no POS outlet is created **switched off** with `setup_pending`; an admin finishes the
  setup and activates it. Online outlets are never linked.
- A discontinued or deleted ERP item deactivates the variant; the pull only ever switches `products.is_active` off.
- **Watermark:** the first page's `server_time` of the last completed run; incremental runs ask
  `updated_since = watermark - 5 minutes`. A partial or failed run never moves it. Status is in
  `integration_watermarks` and `erp_sync_runs`.
- **Full run reconcile:** linked variants missing from a complete full run are deactivated, at most the larger of 5 or
  20 percent per run; more is refused and reported. Outlets are report-only.
- **Single flight:** one run at a time (a Postgres advisory lock); a second call answers `skipped_locked`.
- An HTTP-triggered run has a 20-second budget (plus a 5-second grace). The first full run is done with the CLI and a
  long budget (command below). The CLI never runs migrations.
- One-time SKU mapping: Backoffice admin exports a CSV of variants (`GET /admin/erp/sku-mapping/export`), fills in the
  ERP code and slug, and imports it with a dry run first. Done before the first pull on any database that has
  hand-made variants.

**Manual full pull from the CLI** (needs the System Analyst's go-ahead; it writes the target database). Run from
`backend/` in Git Bash. The CLI reads the environment variables `DATABASE_URL`, `ERP_BASE_URL` and `ERP_API_KEY`.
Fill `DATABASE_URL` from the secret `DATABASE_URL_SUPABASE` (production) or `DATABASE_URL_STAGING` (staging). Never
use `--secret=DATABASE_URL`: that secret is the retired Neon database (the runbook `erp-catalog-sync.md` was fixed
on 2026-12-21, PR #233). The ERP key is the secret `ERP_STAGING_API_KEY` for both environments. Products the pull creates take their brand
from `ERP_BRAND` (default `mandalika`).

```bash
export CLOUDSDK_CORE_DISABLE_FILE_LOGGING=1
DATABASE_URL="$(gcloud secrets versions access latest --project mandalika-pos --secret=DATABASE_URL_STAGING)" \
ERP_API_KEY="$(gcloud secrets versions access latest --project mandalika-pos --secret=ERP_STAGING_API_KEY)" \
ERP_BASE_URL="<staging ERP base URL, ending in /api/integration/v1>" \
go run ./cmd/erp-catalog-pull -mode full -budget 5m
```

The block targets staging. For production (a separate go-ahead), replace `DATABASE_URL_STAGING` with
`DATABASE_URL_SUPABASE`. Exit code 0 means completed, partial or
`skipped_locked`; 1 means failed. Set `REDIS_URL` from the environment's Redis secret as well if you want the
server's read cache cleared at once; otherwise lists can lag up to 15 seconds.

## 7.4 The stock-document relay

- **Queue.** The ledger writes one `erp_outbox` row per document part in the same transaction as the stock movements
  (chapter 4.4). The row names the document; the relay builds the payload at the first send and freezes it
  (`payload`, `payload_sha256`). Retries resend the exact bytes because the ERP answers 409 on a changed body.
- **Run.** Claims up to 50 due rows with `FOR UPDATE SKIP LOCKED` under a per-run lease token (60 s lease), stops after
  20 seconds, and releases unfinished rows without counting an attempt. Concurrent runs are safe.
- **Idempotency scope.** `pos:<ERP_BRAND>`; the document id is the `Idempotency-Key`. Never change `ERP_BRAND` after the
  first send: later documents would land in a new scope and replays would not de-duplicate.
- **Endpoint:** `POST {ERP_BASE_URL}/stock-documents`; the base URL already ends in `/api/integration/v1`.

| Status | Meaning | Action |
|---|---|---|
| `pending` | Due, or waiting for backoff | Nothing |
| `held` | A variant or the location has no ERP mapping (`erp_slug` empty), or the ERP answered 422 naming only location fields (payload cleared and rebuilt at the next look) | Apply the mapping or fix the outlet on the ERP side; rechecked every 5 minutes without counting an attempt |
| `sending` | Claimed by a run | Nothing; an expired lease is reclaimed |
| `delivered` / `replayed` | ERP answered applied / replayed | Nothing |
| `dead` | Needs a human: 400, 409, 413 or 422, the attempt limit, or a document with no movements or an unknown kind | Fix the cause, then "Kirim ulang" in "Integrasi ERP" |

```mermaid
stateDiagram-v2
    [*] --> pending: ledger writes the row with the stock movements
    pending --> sending: relay run claims the row under a lease
    held --> sending: relay run claims it after the 5 minute hold delay
    sending --> sending: lease expired, another run reclaims it
    sending --> delivered: 2xx and the ERP answers applied
    sending --> replayed: 2xx and the ERP answers replayed
    sending --> pending: 5xx, another unlisted status, an unexpected 2xx body or a network error, retry with backoff
    sending --> pending: 401, 403 or 429, or the run ran out of time, no attempt counted
    sending --> held: no ERP mapping, or 422 naming only location fields
    sending --> dead: 400, 409, 413, 422, the attempt limit, or no movements or an unknown kind
    dead --> pending: Kirim ulang
    held --> pending: Kirim ulang
    delivered --> pending: Kirim ulang
    replayed --> pending: Kirim ulang
```

Figure 2: the states of an `erp_outbox` row and what moves it. "Kirim ulang" is the admin retry in "Integrasi ERP".

Response handling: a 2xx counts only when the body carries a success marker and the right `document_id`. 400, 409,
413 and 422 go `dead` at once, with the ERP's message stored (except a 422 about the location only, which is held). 401 and 403 stop the run and leave the document pending (a bad
key must not dead-letter everything). 429 waits at least a minute. 5xx and network errors retry with backoff
`min(2^attempts minutes, 60 minutes)`, counting an attempt. A manual retry ("Kirim ulang") rebuilds the payload only after
a 400 or 422; after a 409, 5xx or timeout it resends the frozen bytes. Warehouse documents are refused by the real ERP in this
phase, so keep `warehouses.erp_slug` empty to hold them instead of killing them. The staging ERP client writes only for
some outlets (not re-verified); documents of other outlets may sit `held`.

## 7.5 Scheduler jobs and the internal routes

Jobs are created by hand and are not in code. Both internal routes need `X-Scheduler-Secret` equal to
`ERP_SCHEDULER_TOKEN` (compared as SHA-256 hashes in constant time).

| Job | Schedule | Route | Environment |
|---|---|---|---|
| `erp-catalog-pull-incremental` | `*/15 * * * *` (Asia/Jakarta) | `POST /api/v1/internal/erp/catalog-pull?mode=incremental` | Production |
| `erp-catalog-pull-full` | `7 2 * * *` | `POST /api/v1/internal/erp/catalog-pull?mode=full` | Production |
| `erp-relay` | `*/2 * * * *` | `POST /api/v1/internal/erp/relay` | Production |
| `erp-catalog-pull-incremental-staging` | `7-59/15 * * * *` | same route on staging | Staging |
| `erp-relay-staging` | `1-59/2 * * * *` | same route on staging | Staging |

The full job must not share a minute with the incremental one, or whichever loses the lock answers
`skipped_locked`, which Scheduler does not retry. Current job states (paused or running) are not verified here; check
Cloud Scheduler before relying on them. The token sits in the job's header definition;
create or rotate jobs with gcloud file logging off (`CLOUDSDK_CORE_DISABLE_FILE_LOGGING=1`).

**Refreshing the ERP key.** Running revisions keep the old secret value. After a new secret version, create a
no-change revision (needs the System Analyst's go-ahead; `<service>` is `mandalika-pos` or `mandalika-pos-staging`):

```bash
gcloud run services update <service> --region asia-southeast2 --project mandalika-pos --update-labels erp-key-refresh=<date>
```

**Admin routes** (admin role): `POST /admin/erp/relay`, `GET /admin/erp/outbox`, `GET /admin/erp/outbox/{id}`,
`POST /admin/erp/outbox/{id}/retry`, `POST /admin/erp/catalog-pull`, `GET /admin/erp/sync-runs`, and the SKU mapping
export and import.

## 7.6 OTA (over-the-air POS web layer)

The POS web bundle can be updated without a new APK, using the self-hosted Capgo update protocol.

- **Publish.** `make ota-release VERSION=x.y.z [TARGET=staging]` builds the bundle from a clean checkout of the tested
  commit, zips it with a pinned Capgo CLI, uploads it to the public GCS bucket, then calls `POST /api/v1/ota/publish`
  (permission `manage_settings`) with version, URL, checksum, size, the target `nativeVersionCode` and the
  `commitSha`. The script logs in with the environment's admin account from Secret Manager; the password never touches
  the command line. The backend stores metadata only (`ota_releases`).
- **Check.** The plugin calls the public `POST /api/v1/ota/check` (rate limited per IP). `ota.Decide` answers: no
  release; up to date; no update; or an update with URL and checksum. An update is offered only if the release is
  **strictly newer** semver than the device and only to devices on the **same native versionCode** (min-version guard,
  migration 0049). Unparseable versions never get an update. A device running the bundle built into the APK counts as
  older than any release. Legacy rows with no versionCode are never offered.
- **Reported versions.** The check also carries `appVersion` and `nativeVersionCode`, stored per device
  (`pos_devices`, migration 0116) and shown in Backoffice "Pengaturan > Tablet POS". The log line `ota check` carries
  only opaque ids.
- **Buckets.** `mandalika-pos-ota` and `mandalika-pos-ota-staging`; they never mix. The release script refuses a
  production release whose server address looks like staging, and a staging release whose address is not the staging
  service.
- **Gates.** A clean pushed commit with the four CI gates green on it, on `origin/main` (production) or
  `origin/staging`. `OTA_RELEASE_TYPE=production` also runs the release debug gate. A journal guard refuses
  journal-adjacent file changes since the target APK's build commit unless `OTA_JOURNAL_CHANGE_ACK=1`.
- **Limits.** Each bundle targets one APK versionCode, so never reuse a versionCode across builds. Native changes need
  an APK. A bundle that confirms ("notifyAppReady") is never auto-reverted; roll forward with a higher version.

## 7.7 Redis (Upstash)

Redis is optional. `internal/cache` is the only entry point and every call degrades to a miss or no-op when Redis is
disabled, unreachable or behind an open breaker (three consecutive transport errors skip Redis for 30 seconds).
It carries: the read cache (prefix `rd:`), rate-limit counters, the rights version of each user (`authpv:<userId>`,
2 minute TTL) used for instant revocation, and a mirror of refresh tokens. Postgres is the authority for all of it. With
Redis down the rights check does one primary-key read per active user per instance every 5 seconds. Dial and
operation timeouts are 1000 ms and 500 ms (`REDIS_*_TIMEOUT_MS`).

## 7.8 Sentry, Cloudinary and the public receipt page

- **Sentry.** `SENTRY_DSN` enables it; `SENTRY_ENVIRONMENT` labels it (`staging` on staging). The panic recoverer
  reports to Sentry and also writes the `error_logs` table. Both environments use the same DSN secret.
- **Cloudinary.** Image uploads are signed by the backend (`POST /uploads/sign`); the API secret never leaves the server.
  Production and staging share the Cloudinary account.
- **Public receipt and rating page.** `GET /r/{token}` shows a customer receipt and a rating form (no JavaScript;
  `POST /r/{token}` stores a rating and optional problem tags). Tokens come from `receipt_links`. The page's links are
  built from `PUBLIC_LINK_BASE_URL`, which staging must set to its own address. The WhatsApp hand-off is a `wa.me`
  click-to-chat link built by the server (`POST /receipt-links`, rate limited); no message is sent by the backend.
