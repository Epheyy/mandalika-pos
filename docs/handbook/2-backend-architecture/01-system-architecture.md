# 1. System architecture

In short: Mandalika POS is an offline-first cashier app on Android tablets, a Backoffice web app, and one Go
backend on Google Cloud Run backed by PostgreSQL (Supabase). The tablets work without a connection and sync
through a single idempotent endpoint. The backend is the only writer of truth for stock, money and sales. An ERP
is the catalog master and receives stock documents from the backend through a queue.

## 1.1 What the system is

The product is a point-of-sale template for three perfume brands (Mandalika, Flamboyan, Performance Perfume).
The brand is chosen when the POS web layer is built; the backend has one brand knob for the ERP (`ERP_BRAND`).
The system is pre-launch: production holds test data. The monorepo has these runtime parts:

| Part | Technology | Where it runs |
|---|---|---|
| POS (cashier) | React web layer inside a Capacitor Android shell, offline-first | Tablets (APK + OTA web bundles) |
| Browser POS | The same web layer, no native journal or printing | Cloudflare Pages (staging project documented) |
| Backoffice | React web app (admin, reports, inventory, settings) | Cloudflare Pages, project `mandalika-pos` |
| Backend API | Go (chi router, pgx), one binary `cmd/server` | Cloud Run, region `asia-southeast2` |
| Database | PostgreSQL via Supabase | Supabase (Singapore), one project per environment |
| Cache | Redis (optional) | Upstash, one instance per environment |
| OTA bundles | Zip files of the POS web layer | Public Google Cloud Storage buckets |
| ERP | External system owned by another team | Reached over HTTPS with a bearer key |
| Scheduler | Cloud Scheduler HTTP jobs | Google Cloud |
| Error reporting | Sentry, plus the `error_logs` table | Sentry cloud; Postgres |
| Image uploads | Cloudinary (signed uploads brokered by the backend) | Cloudinary cloud |

## 1.2 System diagram

```mermaid
flowchart TD
    TAB["Android tablets: POS APK with offline outbox and journal"] -->|"HTTPS with JWT"| BE
    BRW["Browser POS, staging project"] -->|"HTTPS with JWT"| BE
    BO["Backoffice in the browser, Cloudflare Pages"] -->|"HTTPS with JWT"| BE
    TAB -->|"public OTA check"| BE
    BE["Cloud Run: Go backend, mandalika-pos or mandalika-pos-staging. Inside: chi router, middleware, handlers, service, read, write, db. Migrations, then refresh-token, login-event and error-log sweeps at boot"]
    BE -->|"SQL, own database per environment"| PG["Supabase Postgres"]
    BE -->|"cache, counters, rights mirror"| RD["Upstash Redis"]
    BE -->|"errors"| SEN["Sentry"]
    BE -->|"signs uploads, fetches the receipt logo"| CLD["Cloudinary"]
    BO -->|"uploads images with the backend signature"| CLD
    BE -->|"pulls catalog, sends stock documents"| ERP["ERP Integration API"]
    SCH["Cloud Scheduler HTTP jobs with X-Scheduler-Secret"] -->|"catalog pull and relay run"| BE
    REL["scripts/ota-release.sh"] -->|"uploads the zip"| GCS["GCS buckets, public read: mandalika-pos-ota and mandalika-pos-ota-staging"]
    REL -->|"POST /api/v1/ota/publish: release metadata only, table ota_releases"| BE
```

Figure 1: the runtime parts and who calls whom. The backend never writes to the GCS buckets.

Both environments call the same ERP host (the staging ERP) with the same key. See [chapter 8](08-environments.md).

## 1.3 How the pieces talk

- **Clients to backend.** Tablets, the Backoffice and the browser POS call `/api/v1/*` with a JWT access token.
  The POS also uses the public `/api/v1/ota/check` and the public customer receipt page `/r/{token}`.
- **Backend to Postgres.** One pgx connection pool per instance, sized by `DB_MAX_CONNS`. The server runs all
  embedded migrations when it starts.
- **Backend to Redis.** Optional. Redis holds the read cache, rate-limit counters, and a rights-version and
  refresh-token mirror. If Redis is down the server keeps working ([chapter 3](03-go-service.md) explains the fallbacks).
- **Backend to ERP.** Outbound only. The backend pulls the catalog (finished goods and outlets) and relays stock
  documents. The ERP never calls the backend. Cloud Scheduler calls two internal routes that trigger a pull and a
  relay run.
- **Release tooling to buckets.** The backend never writes to GCS. `scripts/ota-release.sh` uploads the zip, then
  registers it through `POST /api/v1/ota/publish`.

## 1.4 Design principles that shape the code

1. **Offline first.** A tablet records every sale, refund, shift and cash movement in a local outbox and flushes it
   later. The server must accept the same item any number of times and produce one effect (chapter 6).
2. **Server is authoritative.** Prices, promotions, stock, totals and refund limits are recomputed on the server.
   The client's numbers are claims, kept for audit (for example `claimed_amount` on refunds).
3. **One door for stock.** Every stock change is recorded through `internal/ledger`, which writes the append-only
   `stock_movements` rows and the ERP queue rows in the same database transaction as the caller's stock update.
4. **Additive schema, forward-only migrations.** A new revision can start while the old one still serves traffic.
5. **Redis is never an authority.** Postgres decides who may sign in and what a user may do; Redis only speeds it up.
6. **Fail closed on identity.** An item whose capture-time identity does not match the caller is refused and sent to
   review; it is never silently re-attributed.
7. **No business logic in the UI contract.** The OpenAPI file is the contract; Go types and TypeScript types are
   generated from it.

## 1.5 Environments in one table

Details are in chapter 8.

| Piece | Production | Staging |
|---|---|---|
| Git branch | `main` | `staging` |
| Cloud Run service | `mandalika-pos` | `mandalika-pos-staging` |
| Database | Supabase project (test data, pre-launch) | Own Supabase project |
| Redis | Upstash | Own Upstash |
| OTA bucket | `mandalika-pos-ota` | `mandalika-pos-ota-staging` |
| Backoffice | Pages project `mandalika-pos`, branch `main` | Preview of the same project, branch `staging` |
| Android app id | `com.mandalika.pos` | `com.mandalika.pos.staging` |
| ERP | Staging ERP, same key, relay ON | Same staging ERP, same key, relay ON |

## 1.6 Scale the system is built for

The design target is a customer base of 30,000 to 500,000 across many outlets. The local load-test harness (`loadtest/`, results in `docs/qa/2026-11-10-load-test-local.md`) seeds
30 outlets, 500,000 customers and one million orders to check reports and sale paths. Real traffic today is far
below that, and the free-tier services in use (Supabase free, Upstash, staging Cloud Run at min 0 instances; production's minimum is not verified) have their own limits;
see chapter 13.
