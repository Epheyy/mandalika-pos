# 5. API and OpenAPI

In short: `backend/api/openapi.yaml` is the contract. Go DTOs and the TypeScript schema are generated from it, and CI
fails on drift. The routes themselves are wired by hand in `backend/internal/server/server.go`: the generated
server interface is not mounted. Adding an endpoint therefore touches the spec, both generators, the route table,
a permission guard, and sometimes three CI lists.

## 5.1 The spec

| Item | Value |
|---|---|
| File | `backend/api/openapi.yaml` (OpenAPI 3.1.0, `info.version` 0.2.0, about 10,000 lines) |
| Paths | 221 path entries (219 under `/api/v1`, plus `/healthz` and `/livez`) |
| Router | 279 route registrations in `server.go` (more than the spec because methods share paths and some routes are not in the spec) |
| Go generator | `backend/cmd/codegen`, config `backend/api/oapi-codegen.yaml`, output `backend/internal/api/api.gen.go` (about 51,000 lines, committed) |
| TypeScript generator | `openapi-typescript` through `corepack pnpm --filter @mandalika/api gen`, output `packages/api/src/schema.d.ts` (committed) |
| Hand-written TS | `packages/api/src/client.ts`, `index.ts`, `pagination.ts`; domain types in `packages/types` |
| ERP contract | `backend/api/erp/openapi.v1.json` and `openapi.v1.as30.json` (ERP's file, 3.0 down-conversion), generates `internal/integration/erp/erpapi` through `make gen-erp` |

### What the generated Go code is used for

The generator is configured for models, a chi server, a strict server and the embedded spec. In practice the
handlers use the generated **types** (request and response structs, nullable wrappers). The generated chi and strict
server code is not mounted by `server.go`; only tests reference it. So the spec describes the contract, but the
router is the real list of routes. A route can exist without a spec entry, and a spec entry can exist without a
route.

### Known gaps between spec and router

| Case | Fact |
|---|---|
| In the router, not in the spec | `/readyz`, `/api/v1/ota/check`, `/api/v1/ota/publish`, `/r/{token}` (public receipt page, GET and POST) |
| In both | `/healthz`, `/livez`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/me`, `/internal/erp/*`, `/admin/erp/*` |
| In both, admin only | `POST /api/v1/auth/register` (admin user provisioning; same handler as `POST /users`) |

Treat the router as the truth for "does this route exist", and the spec as the truth for "what shape does it have".

## 5.2 Route groups

The router groups follow the guard, not the feature. Counts are registrations in `server.go`.

| Group (path prefix) | Routes | Guard |
|---|---|---|
| `/inventory/*` (stock, ledger, approvals, store returns, stock I/O, min/max) | 46 | Mostly `manage_inventory`; outlet-side reads and requests use `request_stock` |
| `/customers/*`, `/tags`, `/segments` | 28 | Customer reader (admin, or `manage_customers` for non-cashiers); cashiers use only `/sync/customers/lookup`. `DELETE /customers/{id}` is admin-only |
| `/products/*`, `/categories`, `/bundles`, `/price-groups` | about 25 | `manage_products` plus `RequireCatalogueWide` for shared catalogue; bundle prices admin only |
| `/sync/*`, `/pos/*`, `/sync-review-items` | about 15 | Any authenticated role (tablet), review items need `resolve_sync_review` |
| `/settings/*`, `/receipt-templates`, `/pos-layouts`, `/pos/devices` | about 22 | `manage_settings` |
| `/stock-counts`, `/transfers`, `/requisitions`, ingredient routes | about 55 | `manage_stock_count` or `manage_inventory`; recipe routes need the module flag |
| `/reports/*`, `/refund-report`, `/void-report`, `/bundle-report`, `/oversell-*`, bottle targets | about 20 | `view_reports` (bottle target writes also catalogue-wide) |
| `/orders`, `/shifts`, `/cash-flows`, `/receipt-links`, `/error-logs` | about 15 | Any authenticated role, with outlet scope; refund and void routes need `process_refund` / `void_any`; reading `/error-logs` is admin only |
| `/users`, `/custom-roles`, `/admin/*` | about 20 | Admin only |
| `/auth/*` | 5 | Login, refresh and logout are public in the strict `auth` bucket; `/auth/me` needs a token; `/auth/register` is admin only |
| `/ota/*`, `/internal/erp/*`, `/r/*`, health | 9 | See chapter 3 |

Counts come from grouping `server.go` registrations by first path segment; the "about" rows are approximate.

## 5.3 Conventions

- **Prefix and version.** All API routes are under `/api/v1`. The URL prefix is the version; the spec version is
  0.2.0. Breaking changes are avoided by additive fields: old tablets in the field keep working for as long as they
  are not forced off, so never remove or rename a field that a shipped POS build reads.
- **Envelope.** `{data, error?, meta?}` (chapter 3.5). Lists use `meta` with `total`, `page`, `limit`.
- **Nullable fields.** `openapi-typescript` drops `nullable: true` on a schema that uses `$ref`, so TypeScript sees
  `T | undefined`, not `T | null | undefined`. When clearing such a field from TypeScript, send `undefined` or omit it.
  Go uses pointers with `omitempty`, so a missing field and a null read the same on the wire.
- **Money** is a number of rupiah; the contract test `TestOrderAndShiftMoneyKeepsRupiahAbove2Pow24` and a float32
  guard keep generated types safe.
- **Idempotency.** Writes that can be retried take an `Idempotency-Key` header (allowed by CORS) or, in sync items,
  an `idempotencyKey` field.
- **Outlet.** `X-Outlet-Id` names the active outlet; `?outletId=` narrows a read (chapter 3.3).
- **Public routes are few and rate limited.** Do not add a public route without the System Analyst's review.

## 5.4 The CI lists for generated code

`make gen-check` (Go) and `corepack pnpm gen:check` (TypeScript) regenerate and compare bytes. The TypeScript check
restores the original file even when it detects drift. Both run in CI (`backend.yml` and `quality.yml`).

`scripts/ci/codegen_gate.py` adds a stricter check. It runs `go test -json ./internal/codegen` and
`go test -json ./internal/api` and requires that the **set of passed top-level tests equals an exact list**:

| List | Package | Tests it expects |
|---|---|---|
| `GUARD` | `internal/codegen` | `TestGuardValidRecursiveAndDeterministic`, `TestGuardBoundaryRejectsKOObservations`, `TestGuardLocalReferenceSnapshot`, `TestGuardPreservesOutputOnFailures`, `TestGuardConcurrentWriterAndCommitPoint`, `TestGuardOutputPrecedenceAndUnsupportedInputs`, `TestGuardWorkerProcess`, `TestGuardInertEscaping` |
| `CONTRACT` | `internal/api` | `TestApprovedNullableFields`, `TestNullableConstructorsAndActualSyncPointer`, `TestAllApprovedOptionalAdapters`, `TestGeneratedResponseEncodingBeforeStatus`, `TestGeneratedKeyAndNamedTypes`, `TestOrderAndShiftMoneyKeepsRupiahAbove2Pow24`, `TestNoFloat32MoneyFieldsInGeneratedAPI` |

Adding, renaming, removing or skipping a top-level test in either package breaks CI until the matching list in
`scripts/ci/codegen_gate.py` is updated. Subtests are not counted. `TestMain` is not counted. Put new tests in
other packages unless they truly belong to the generation contract. The gate also builds the codegen binary and
proves, on a synthetic fixture, that generation is deterministic and that a hand edit is detected as drift.

## 5.5 Procedure: add an endpoint

1. **Spec.** Add the path, method, `operationId`, tags, request and response schemas and error responses to
   `backend/api/openapi.yaml`. Reuse `components/schemas` and `components/responses`. Mark nullable fields
   deliberately (see 5.3). Money fields are numbers in rupiah, never 32-bit floats.
2. **Generate Go.**

```bash
cd backend
make gen-go
```

3. **Generate TypeScript.** From the repo root:

```bash
corepack pnpm --filter @mandalika/api gen
```

4. **Handler.** Add a method on `handlers.Handlers` that decodes the request with the generated types, calls the
   right layer (`service` for business logic that writes, `read` for queries, `write` for Backoffice reference data,
   `ledger` for any stock change) and answers through `httpx` or `writeErr`. Never build stock records outside
   `internal/ledger`. After a write call `h.invalidate(r)`.
5. **Route.** Register it in `backend/internal/server/server.go` inside the group that has the right guard:
   `RequirePermission("<perm>")`, `RequireRole("admin")`, `RequireCatalogueWide()`, or the customer-reader guard.
   Do not register an authenticated route outside the `RequireAuth(WithRevocation(...))` group; a guard test fails
   if an authenticated group skips the revocation check.
6. **Limits.** A new import or large upload needs rows in the body-limit table (`server/bodylimit.go`) and, if it
   outlives 25 seconds, the deadline table (`server/deadline.go`). A new public or sensitive route needs a named
   rate-limit bucket (`mw.RateLimit(c, "<name>", n, window)`).
7. **Version bump.** If tablets cache the data, the write must bump `content_versions` (chapter 4.5) so they pull.
8. **Tests.** Add a handler or service test, and a guard test when the route has a permission rule. Several guard
   tests run on the real router: customers (A30), catalogue coverage, POS layouts, bundle admin, ERP outbox, the
   revocation check, and "no chi RealIP". A new route under a guarded prefix fails them until it carries the
   right guard.
9. **Layering.** Run `go test ./internal/archtest/...`. A handler may import `read`, `write`, `service`, `sync`,
   `integration/erp`, `auth`, `cache`, `config`, `middleware`, `coverage`, `db` and `ledger`, but domain packages may
   not import transport.
10. **Gates.** Run `make gen-check`, `go vet ./...`, `gofmt`, `go test ./... -race` in `backend/`, and
    `corepack pnpm gen:check` plus `corepack pnpm quality:ci` at the root. If you touched a test in `internal/api`
    or `internal/codegen`, update the lists in `scripts/ci/codegen_gate.py` (5.4).
11. **Release.** Server changes go through staging first ([chapter 9](09-release-flow.md)). Ship the server before the client that calls
    it: a new tablet bundle must never reach a server that does not know the route yet.

## 5.6 Changing an existing endpoint

- Add fields; do not rename or remove. Old APKs and OTA bundles stay in the field for a long time.
- A new required key in a sync item payload needs two steps: first ship the server that accepts it, then the client
  that writes it (RUNBOOK, "Journal rollback-compatibility rule").
- A new `status` or `code` value that old clients do not know must be treated by them as the old behaviour; the
  sync contract says a missing or unknown `code` means the pre-contract behaviour.
