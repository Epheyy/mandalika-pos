# 2. Repo layout and local development

In short: one pnpm monorepo with two apps, five packages and a Go module in `backend/`. A full local stack is
Docker Compose (Postgres and Redis), the Go server on port 8080, and the two web apps on 5173 and 5174. No
tracked `.env.example` exists, so you write `backend/.env` yourself (steps below).

## 2.1 Repository layout

| Path | What it holds |
|---|---|
| `apps/pos` | Cashier app (React + Capacitor Android project under `apps/pos/android`) |
| `apps/backoffice` | Backoffice web app |
| `packages/sync` | Offline outbox, journal and sync engine used by the POS |
| `packages/printer` | Receipt printing |
| `packages/api` | Generated TypeScript API schema (`src/schema.d.ts`) plus a small hand-written client |
| `packages/types` | Hand-written domain types and test fixtures |
| `packages/ui-tokens` | Design tokens shared by the apps |
| `backend/` | The Go module `github.com/mandalika/pos-backend` (own `go.mod`) |
| `backend/api/openapi.yaml` | The API contract (single source of truth) |
| `backend/api/erp/` | Snapshots of the ERP's own OpenAPI file (used to generate the ERP client) |
| `scripts/` | Release, staging, CI and smoke scripts |
| `scripts/ci/` | CI gate runners, security scans, dependency policy |
| `.github/workflows/` | Seven workflows (chapter 10) |
| `docs/runbooks`, `docs/plans`, `docs/integration`, `docs/qa`, `docs/audits` | Operator guides, plans, ERP contracts, QA notes, audit status |
| `loadtest/` | Local-only load-test harness (refuses any host except localhost) |
| `tests/browser` | Chromium scenarios run by the browser gate |
| `vendor/` | Reviewed local copies of a few dependencies (verified by `scripts/ci/dependency_vendor.py`) |

Top-level documents: `AGENTS.md` (working rules), `HANDOFF.md` (current state and dated progress entries),
`RUNBOOK.md` (production runbook), `ONBOARDING.md` (fixed 2026-12-21, PR #233), `AUDIT_REPORT.md` (findings A01 to A44).
`HANDOFF.md` has very long lines: search it with grep and read entries by date.

## 2.2 Backend layout

```
backend/
  cmd/            one directory per binary (chapter 3.1)
  internal/       all packages; nothing is importable from outside the module
    db/migrations/  118 embedded SQL files (chapter 4)
  api/            openapi.yaml, oapi-codegen.yaml, erp/ snapshots
  Dockerfile      two-stage build, distroless final image, runs as non-root
  docker-compose.yml  local Postgres 16 (host port 5433) and Redis 7 (host port 6379)
  Makefile        run, seed, test, vet, fmt, gen targets
```

The image holds one static binary (`/server`). Migrations are embedded with `//go:embed`, so the image needs no SQL
files on disk.

## 2.3 Tool versions

| Tool | Version | Source |
|---|---|---|
| Go | 1.26 (toolchain `go1.26.12`) | `backend/go.mod`, `backend/Dockerfile`, CI |
| Node | 22 in CI | `.github/workflows/quality.yml` |
| pnpm | 9.15.0 via Corepack | `package.json` `packageManager` |
| PostgreSQL (CI fixtures) | 18.3 | `scripts/ci/postgres_gate.py` |
| PostgreSQL (local compose) | 16 | `backend/docker-compose.yml` |
| Docker | Desktop or Engine, for Compose and the Postgres gate | |

Always run JavaScript commands through Corepack: `corepack enable && corepack prepare pnpm@9.15.0 --activate`.

## 2.4 Run the whole stack locally

1. Install dependencies from the repo root:

```bash
corepack pnpm install
```

2. Start Postgres and Redis:

```bash
cd backend
docker compose up -d
docker compose ps
```

Postgres is published on host port **5433** (not 5432), Redis on 6379. The configuration default still points at
5432, so you must set `DATABASE_URL` yourself.

3. Create `backend/.env` (it is git-ignored; never commit it). The server loads it from its working directory, and
real environment variables override it. Use these variable names and fill the values yourself:

```bash
DATABASE_URL=postgres://<user>:<password>@localhost:5433/mandalika_pos?sslmode=disable
REDIS_URL=redis://localhost:6379/0
CORS_ORIGINS=http://localhost:5173,http://localhost:5174
SEED_ADMIN_PASSWORD=<a local-only password>
```

The compose file defines the local database user, password and database name; copy them from
`backend/docker-compose.yml`. `CORS_ORIGINS` must list both web apps: the default allows only port 5173, so the
Backoffice on 5174 would be blocked by CORS. In development the JWT secrets have weak built-in defaults and the
production safety checks are off (chapter 3.6). `ENV` defaults to `development`.

4. Create the schema and the first admin, then start the server:

```bash
cd backend
go run ./cmd/seed
go run ./cmd/server
```

`cmd/seed` applies every migration and then creates the admin from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`
(it does nothing if that admin already exists). The server also migrates at boot, so seeding is only needed once
for the admin. Check `http://localhost:8080/livez`.

5. Start a frontend (from the repo root):

```bash
corepack pnpm dev:pos          # http://localhost:5173
corepack pnpm dev:backoffice   # http://localhost:5174
```

Both default to `http://localhost:8080` for the API. `VITE_API_URL` overrides it.

6. Stop: `docker compose stop` in `backend/`. To reset the local database, `docker compose down -v` deletes the
volume.

Use test data only. Never point a local build at a `*.run.app` address with real credentials, and never aim the load
test at anything but localhost.

## 2.5 Everyday commands

| Task | Command (from `backend/` unless noted) |
|---|---|
| Run the server | `go run ./cmd/server` |
| All Go tests | `go test ./...` |
| Go tests with the race detector (what CI runs) | `go test ./... -race` |
| Vet and format check | `go vet ./...` and `test -z "$(gofmt -l .)"` |
| Format in place | `gofmt -l -w .` |
| Regenerate Go DTOs | `make gen-go` |
| Regenerate the TypeScript schema | `make gen-ts` or `corepack pnpm --filter @mandalika/api gen` (repo root) |
| Check generated files are current | `make gen-check` (Go); `corepack pnpm gen:check` (TypeScript, repo root) |
| Full JavaScript gate | `corepack pnpm quality:ci` (repo root) |
| Chromium browser gate | `corepack pnpm browser:ci` (repo root) |
| Local PostgreSQL gate | `python3 -B scripts/ci/postgres_gate.py --output artifacts/postgres/result.json` (repo root; needs Docker) |

### About the Go tests that need PostgreSQL

34 test files read a DSN variable of the form `MANDALIKA_<X>_TEST_DSN`. If it is unset, the test skips with
"isolated PostgreSQL fixture not configured". When it is set, the test refuses any target that is not the exact
synthetic fixture (host `127.0.0.1`, a fixed port and database name). `scripts/ci/postgres_gate.py` starts disposable
PostgreSQL 18.3 containers on ports 26439 to 26499 (59 fixtures) and runs the named tests with `-race`. So a plain
`go test ./...` on a laptop does not exercise these database tests; the PostgreSQL gate does. Run the gate locally
before any change to SQL, locking or transactions.

## 2.6 Branches and commits

- `main` is the deploy branch and the GitHub default. `staging` is the staging branch (protected by a ruleset).
- Work on short branches off `main`; server, database and POS changes are merged into `staging` first ([chapter 9](09-release-flow.md)).
- A commit whose subject starts with `[CF-Pages-Skip]` does not trigger a Cloudflare Pages build. A subject
  containing `[skip ci]` skips GitHub Actions. Docs-only commits carry both.
- Any `package.json` change must ship with an updated `pnpm-lock.yaml`, or the Cloudflare build fails silently
  (the backend stays green, so the failure is easy to miss).
- Never commit secrets, `.env` files, keystores, or review ZIP bundles. `scripts/ci/secret_scan.py` runs in CI and
  fails the build on database URLs with passwords, private keys, tokens and similar.
