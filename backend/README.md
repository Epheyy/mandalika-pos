# Mandalika POS — Backend (Go + PostgreSQL + Redis)

Go API for the POS and Backoffice: auth and RBAC, outlet-scoped sync and reports, stock ledger, ERP
integration, OTA. Status, releases and runbooks: `../HANDOFF.md`, `../RUNBOOK.md`, `../ONBOARDING.md`.

## Quick start

```bash
# create .env (no example file in the repo): see ONBOARDING.md 3.3 for the four lines
docker compose up -d          # Postgres on host :5433, Redis :6379
go mod tidy
go run ./cmd/seed             # creates bootstrap admin (runs migrations too)
go run ./cmd/server           # http://localhost:8080
```

## Smoke test

```bash
curl localhost:8080/livez   # /healthz is the same handler but Cloud Run reserves it
curl -X POST localhost:8080/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@mandalika.local","password":"<SEED_ADMIN_PASSWORD>"}'
# → {"data":{"access":"...","refresh":"...","user":{...}}}
curl localhost:8080/api/v1/auth/me -H "Authorization: Bearer <access>"
```

## Layout

```
cmd/server        HTTP entrypoint (graceful shutdown, auto-migrate)
cmd/seed          bootstrap admin CLI (also runs migrations)
cmd/erp-*, ...    ERP pull/relay/stub/rehearsal and one-off tools
internal/         config, db (pgx pool + migration runner), auth, middleware, sync, write/read,
                  ledger, integration/erp, bundles, ota, server (chi router), ... one package per feature
api/openapi.yaml  contract (source of truth; Go and TS types are generated from it)
internal/db/migrations/  embedded SQL migrations (currently 0001 to 0121)
```

## Migrations

Embedded; applied in lexical filename order at every server boot (and by `cmd/seed`), tracked in
`schema_migrations`; an applied file is skipped. Migrations are forward-only: add the next numbered
`NNNN_*.sql` file (see the newest one in `internal/db/migrations/`). Never edit an applied file.
