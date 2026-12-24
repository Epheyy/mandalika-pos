# 3. The Go service

In short: `cmd/server` is one process that loads configuration, connects to Postgres, runs migrations, then serves
about 280 hand-wired routes through a fixed middleware chain. Packages are layered and an architecture test keeps
the import direction honest. Errors leave the server as a small JSON envelope with sanitised messages.

## 3.1 Binaries (`backend/cmd/*`)

| Binary | Purpose | Notes |
|---|---|---|
| `server` | The API process | The only binary in the container image. Migrates at boot. |
| `seed` | Applies migrations and creates the first admin | Flag `-reset-admin-password` resets the admin password; it runs only when `APP_ENV=staging` (used by the staging data copy). |
| `codegen` | Offline, validated regeneration of Go DTOs from `api/openapi.yaml` | `-check` compares without writing. Used by `make gen-go` and `make gen-check`. |
| `erp-catalog-pull` | One ERP catalog pull from a trusted machine | Long budget (for the first full run). Never runs migrations. |
| `erp-relay` | One pass of the ERP outbox relay from the CLI | `-retry <outbox id>` re-queues one document first. |
| `erp-rehearsal` | Rehearsal driver for ERP flows against a stub | See `docs/runbooks/erp-standin-demo.md`. |
| `erpstub` | Stand-alone stub of the ERP Integration API | For demos and rehearsal; has its own Dockerfile. |
| `ledger-backfill` | Writes opening stock-ledger balances | One-off, used at the ledger cutover. |
| `promotion-key-preflight` | Read-only release diagnostic for promotion keys | |
| `migrate-firestore` | Firestore export to Postgres | Historical (Phase F cutover). Do not use. |

`seed`, `erp-catalog-pull` and `erp-relay` read the environment variable `DATABASE_URL` (`seed` and
`erp-catalog-pull` also load `backend/.env`; the environment wins). The variable name is not the secret name: fill it
from the secret `DATABASE_URL_SUPABASE` (production) or `DATABASE_URL_STAGING` (staging), never from the secret
literally named `DATABASE_URL`, which is the retired Neon database. `seed` also runs every pending migration on its
target.

## 3.2 Packages (`backend/internal/*`)

`internal/archtest` fails the build when a package imports a layer it must not. The tiers, from the bottom up:

| Tier | Packages | Rule |
|---|---|---|
| Leaf (pure) | `api` (generated), `apperr`, `bizday`, `phone`, `custrules`, `promotionkeys`, `redact`, `ota`, `csvimport`, `uploads`, `httpx`, `clientip`, `receiptlink`, `receipttpl`, `poslayout`, `rules`, `tenderlines`, `voidreview`, `integration/erp/{erpapi,erpmap,erpstub}` | No database access; anyone may import them |
| Infrastructure | `db`, `coverage`, `ledger`, `cache`, `config`, `observability` | `db` and `ledger` are strict: leaves plus their allow-list only |
| Platform | `auth`, `middleware` | |
| Domain | `read`, `write`, `service`, `bundles` | `read` may use `db`, `ledger`, `bundles`, `coverage`; `write` may use `db`, `ledger`, `coverage`; `service` uses `db`, `ledger`, `bundles` |
| Adapter | `integration/erp` | May use `db` and `ledger` |
| Transport | `handlers`, `sync` | May use the domain, `auth`, `cache`, `integration/erp` |
| Root | `server` | Composition root: builds everything and wires routes |
| Tools | `codegen`, `fsmigrate`, `promotionpreflight` | Offline tools; may not reach the domain, transport or root |

What the main packages do:

| Package | Responsibility |
|---|---|
| `auth` | Argon2id password hashing, JWT access and refresh tokens, refresh-token store with rotation, rights version for instant revocation, login history, admin password reset |
| `middleware` | Auth, role and permission guards, rate limiting, body limit, request deadline, client IP, request log, scheduler-secret guard |
| `clientip` | The only source of the client address; reads `X-Forwarded-For` from the right by the number of trusted hops |
| `config` | Environment loading and `Validate` |
| `db` | pgx pool, embedded migration runner |
| `cache` | The only way to reach Redis; every call degrades to a miss or no-op; circuit breaker |
| `ledger` | The single door for stock records; writes `stock_movements`, `erp_outbox`, bumps `outlet_stock_seq` |
| `service` | Server-authoritative business logic: sale pricing and promotions, refunds, voids, loyalty points, receipts |
| `read` / `write` | Read-side queries and Backoffice reference-data writes (products, outlets, users, inventory documents) |
| `sync` | The offline contract: batch processing, attribution, offline cap, version and pull |
| `handlers` | HTTP handlers; classify and sanitise errors |
| `integration/erp` | ERP client, catalog pull, outlet push, stock-document relay, generated client |
| `bizday` | Outlet time zone rules for business dates |
| `coverage` | Which outlets a manager may act on |
| `redact` | Scrubs credentials and customer data from logged or stored payloads |
| `observability` | Structured logging (JSON in production) and Sentry |

## 3.3 Request pipeline

Every request passes the same outer chain. Order matters: the access log sits outside the panic recoverer so an
aborted response is still logged, and the rate limiter runs before authentication and before the body is read.

```mermaid
flowchart TD
    REQ["Request"] --> RID["chi RequestID: request id for logs"]
    RID --> CIP["ClientIP: resolves the client address once, replaces chi RealIP"]
    CIP --> LOG["RequestLogger: one JSON line per request"]
    LOG --> REC["sentryRecoverer: panic to Sentry, error_logs row, 500"]
    REC --> COR["CORS: allowed origins from CORS_ORIGINS"]
    COR --> RL["RateLimit api: RATE_LIMIT_RPS x 60 per minute per client-IP bucket"]
    RL --> BL["BodyLimit: 1 MiB default, table of exceptions"]
    BL --> DL["Deadline: 25 s default, 28 s for long routes, none for imports and two stock-movement CSV exports"]
    DL --> GZ["compressJSON: gzip level 1, /ota/ and /auth/ skipped"]
    GZ --> OPEN["No auth: /livez /readyz, and /healthz which Cloud Run answers 404"]
    GZ --> RCP["No auth: /r/token public receipt page, own rate-limit buckets"]
    GZ --> AUTH["Sign-in routes: /auth/login /auth/refresh /auth/logout, own auth bucket"]
    GZ --> OTA["/ota/check, own ota bucket"]
    GZ --> INT["/internal/erp/*, own bucket and RequireSchedulerSecret"]
    GZ --> RA["Everything else under /api/v1: RequireAuth, bearer token, rights-version check, active outlet from X-Outlet-Id"]
    RA --> PERM["RequirePermission, RequireRole, RequireCatalogueWide, per route or group"]
    PERM --> HND["handler, then service, read or write, then ledger and db, then Postgres"]
```

Figure 1: the order of the middleware chain and the route groups behind it.

### Details worth knowing

- **Client IP.** The service sits behind Google's front end, which appends the real peer address as the last
  `X-Forwarded-For` entry. The code counts `TRUSTED_PROXY_HOPS` entries from the right (default 1, correct for the
  `*.run.app` address). It never reads `True-Client-IP`, `X-Real-IP` or `Forwarded`. IPv6 addresses are bucketed by
  /64 for rate limits. Never re-add chi's `RealIP`; a test guards this. If a load balancer or custom domain is ever
  added, set the hops to 2 in the same change that closes direct `run.app` ingress.
- **Auth.** `RequireAuth` parses the access token, then compares the token's rights version with the user's current
  one. A stale token gets a refreshable 401 (`token revoked`), never a 403. If the rights version cannot be read, the
  answer is 503 with `Retry-After: 2`, never a 401. Roles are `admin`, `manager` and `cashier`. The admin role
  bypasses every `RequirePermission` check. Permission checks read the token's claims, not the database.
- **Active outlet.** The `X-Outlet-Id` header names the active outlet. A cashier or single-outlet manager may only
  name a covered outlet (else 403). An admin or "Semua Outlet" manager (all-outlets coverage) has no default outlet:
  with no header the request is the combined view, and the header must be a UUID if sent.
- **Per-route guards.** Reference-data writes need a permission such as `manage_products`, `manage_promotions`,
  `manage_outlets`, `manage_inventory`, `manage_stock_count`, `manage_settings`, `manage_sales_staff`,
  `process_refund`, `void_any`, `request_stock`, `resolve_sync_review`, `view_reports`, `view_login_history`.
  Some routes are admin-only (users, custom roles, ERP admin, error logs). Catalogue writes also need
  `RequireCatalogueWide`. The Recipe module routes return 404 when the module is switched off in settings.
- **Deadlines and caps.** The deadline and body-limit tables are in `backend/internal/server/deadline.go` and
  `bodylimit.go`. The server itself has a 15 s read timeout and a 30 s write timeout. Sync batch and review items
  allow 8 MiB; full stock-count line lists 8 MiB; CSV imports 20 MiB; everything else 1 MiB. Imports and the two
  streamed stock-card exports have no middleware deadline and bound themselves.
- **Cache invalidation.** After any write, handlers drop every read-cache key (prefix `rd:`). Coarse on purpose.

## 3.4 Rate limits

The limiter uses fixed windows, keyed by client-IP bucket (or by user on a few routes). Counters live in Redis. A
refused request gets 429 with a `Retry-After` header equal to the time left in the window. The global rate is set
by `RATE_LIMIT_RPS`.

Private supplement (ask the SA): rate-limit buckets, values and Redis-down behaviour.

## 3.5 Error envelope

Not to be confused with the sync item "envelope" in chapter 6. The HTTP envelope is `httpx.Envelope`:

```json
{ "data": <payload or null>, "error": "<message, only on failure>", "meta": { "total": 0, "page": 1, "limit": 50 } }
```

- Success: `data` holds the payload; list endpoints add `meta`.
- Failure: `error` holds a message and `data` is null.
- Handlers call `writeErr`, which classifies the error. "Not found" becomes 404. A server-side deadline becomes 503
  with `Retry-After`. A database error or any 5xx becomes a generic message and the raw error goes only to the
  server log. 4xx messages from business rules pass through.
- `/ota/check` answers in the Capgo plugin's own bare JSON, not the envelope (the plugin expects that); the public
  receipt page returns HTML.
- Sync batch items carry their own result objects with a machine-readable `code` and a `retryable` flag
  (chapter 6).

## 3.6 Configuration and environment variables

Configuration is read once at start by `config.Load` (`.env` first, then the environment; the environment wins).
`Validate` fails fast with exit code 1. When `ENV=production` it also refuses unsafe settings: weak or equal JWT
secrets (each at least 32 bytes), a missing seed password, empty, wildcard, `http://` or localhost CORS origins
(the Capacitor origins `https://localhost` and `capacitor://localhost` are allowed), a database URL with
`sslmode=disable` or pointing at localhost, and a scheduler token shorter than 32 characters.

| Variable | Default | Kind | Meaning |
|---|---|---|---|
| `ENV` | `development` | plain | `production` turns on the boot safety checks. Staging also runs with `ENV=production`. |
| `APP_ENV` | unset = production | plain | `staging` marks the staging service. It requires `PUBLIC_LINK_BASE_URL` set to a non-production address. Any value other than `production` or `staging` fails validation. |
| `PORT` | `8080` | plain | Listen port |
| `DATABASE_URL` | local dev URL | secret | Postgres connection string; TLS required in production |
| `DB_MAX_CONNS` | 10 (range 1 to 100) | plain | Pool size per instance |
| `REDIS_URL` | local Redis if unset | secret | Optional cache. Set but empty disables Redis. |
| `REDIS_DIAL_TIMEOUT_MS` | 1000 | plain | Redis dial timeout |
| `REDIS_OP_TIMEOUT_MS` | 500 | plain | Redis operation timeout |
| `JWT_ACCESS_SECRET` | weak dev value | secret | Access-token signing key |
| `JWT_REFRESH_SECRET` | weak dev value | secret | Refresh-token signing key |
| `JWT_ACCESS_TTL_MIN` | 15 | plain | Access token lifetime in minutes |
| `JWT_REFRESH_TTL_HOURS` | 168 | plain | Refresh token lifetime in hours |
| `CORS_ORIGINS` | `http://localhost:5173` | plain | Comma-separated allowed browser origins |
| `PUBLIC_LINK_BASE_URL` | production's address | plain | Base address of public receipt and rating links; https only |
| `TRUSTED_PROXY_HOPS` | 1 (max 10) | plain | Trusted proxies in front of the server |
| `RATE_LIMIT_RPS` | see the private supplement | plain | Global per-IP rate, requests per second (x 60 per minute) |
| `RATE_LIMIT_BURST` | see the private supplement | plain | Rate-limit tuning (see the private supplement) |
| `SYNC_LEGACY_ENVELOPE_UNTIL` | unset | plain | End of the grace period for sync items without an identity envelope |
| `SYNC_STOCK_SEQ` | on | plain | `off` is the kill switch for the stock sequence counter in sync answers |
| `XO_LOOKUP_LIMIT` / `XO_LOOKUP_WINDOW_SECONDS` | see the private supplement | plain | Cross-outlet lookup budget |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_NAME` | local defaults | plain | Bootstrap admin identity (`cmd/seed`) |
| `SEED_ADMIN_PASSWORD` | none | secret | Bootstrap admin password; required by `cmd/seed` and in production |
| `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` | empty | plain | Image upload account |
| `CLOUDINARY_API_SECRET` | empty | secret | Signs uploads; stays server-side |
| `SENTRY_DSN` | empty (off) | secret | Error reporting |
| `SENTRY_ENVIRONMENT` | `APP_ENV`, else `ENV` | plain | Environment label in Sentry |
| `ERP_INTEGRATION_ENABLED` | off | plain | Master switch for the catalog pull |
| `ERP_OUTLET_PUSH_ENABLED` | off | plain | POS-to-ERP outlet creation; off on staging |
| `ERP_BASE_URL` | empty | plain | ERP API base, including `/api/integration/v1` |
| `ERP_API_KEY` | empty | secret | Bearer key (scope `integration:stock:write` for the relay) |
| `ERP_SCHEDULER_TOKEN` | empty | secret | Shared secret for the scheduler routes; 32 characters or more. Unset disables them (503). |
| `ERP_RELAY_ENABLED` | off | plain | Master switch for sending stock documents |
| `ERP_BRAND` | `mandalika` | plain | ERP idempotency scope `pos:<brand>`. Never change it after the first send. |
| `ERP_RELAY_MAX_ATTEMPTS` | 10 (range 1 to 100) | plain | Failed sends before a document goes `dead` |

`ERP_INTEGRATION_ENABLED` and `ERP_OUTLET_PUSH_ENABLED` accept `true`, `1`, `false`, `0` or empty; anything else
fails validation. `ERP_RELAY_ENABLED` is on only for `true` or `1`. `SYNC_STOCK_SEQ` switches off only for `off`. Error
messages never include secret values. Secrets come from Secret Manager; `--env` on the deploy script is for plain values only.

## 3.7 Boot sequence

1. Load and validate configuration; start logging (JSON in production); start Sentry if a DSN is set.
2. Connect the pool and ping Postgres. Failure exits the process.
3. Run every pending migration (chapter 4). Failure exits the process, so a bad migration crash-loops the new
   revision while the old one keeps serving.
4. Run three bounded, non-fatal sweeps (30 s each): expired refresh tokens, login history past its retention, and
   `error_logs` older than 60 days.
5. Connect Redis. A bad URL logs an error and runs without a cache.
6. Serve. On SIGTERM the server drains for up to 10 s.
