# Mandalika POS Team Handbook — Part 2: Backend & Architecture

| Field | Value |
|---|---|
| No. Dokumen | FRM-IT-03 |
| Judul | Dokumentasi Sistem — Mandalika POS — Part 2: Backend & Architecture |
| Rev. | 00 |
| Tanggal Efektif | 2026-12-21 |
| Disusun oleh | System Analyst, IT Dev |
| Disetujui oleh | |
| Klasifikasi | Internal (public repo); a private supplement holds security and design-rule detail |
| Sumber kode | mandalikaitdeveloper/mandalika-pos, main `517044e9` |

## How to use this part

This part is the reference for the Go backend and for everything that surrounds it: the data model, the API
contract, the integrations, the environments, the release flow, CI, observability, rollback and the known limits.
It is written for the Backend & Architect developer, but every team member reads it. QA and Security read
chapters 3, 5, 6, 8, 9, 11 and 13 closely. Frontend and UI/UX read chapters 1, 5, 6, 7 and 9. The System Analyst
owns chapters 8, 9 and 12 as procedures.

| Chapter | What it answers |
|---|---|
| 1. [System architecture](01-system-architecture.md) | What runs where, and who talks to whom |
| 2. [Repo layout and local development](02-repo-and-local-dev.md) | Where code lives; how to run the stack on a laptop |
| 3. [The Go service](03-go-service.md) | Binaries, packages, request pipeline, configuration, error envelope |
| 4. [Data model and migrations](04-data-model.md) | Table families, invariants, how to add a migration |
| 5. [API and OpenAPI](05-api-and-openapi.md) | The contract, codegen, the gate lists, how to add an endpoint |
| 6. [Sync protocol, server side](06-sync-protocol.md) | Batches, idempotency, attribution, offline cap, pull |
| 7. [Integrations](07-integrations.md) | ERP pull and relay, OTA, Redis, Sentry, Cloudinary |
| 8. [Environments](08-environments.md) | Production and staging side by side; secrets; staging data copy |
| 9. [Release flow](09-release-flow.md) | Staging first, backend first, scripts, tags, promote |
| 10. [CI gates and the private mirror](10-ci-gates.md) | What must be green and why |
| 11. [Observability](11-observability.md) | Health endpoints, logs, error reporting |
| 12. [Rollback](12-rollback.md) | Per surface, and the database stance |
| 13. [Known limits and technical debt](13-known-limits.md) | What is weak, open, or not verified |

## Conventions used in this part

- Code is cited by repo path, never by line number. Paths are relative to the repository root.
- Secrets are named, never valued. A secret name such as `DATABASE_URL_STAGING` is a Secret Manager entry.
- "Production" means the live Cloud Run service `mandalika-pos`. Today it holds TEST data and is pre-launch.
  "Staging" means the Cloud Run service `mandalika-pos-staging`.
- Indonesian screen labels are kept as the app shows them, with a short English gloss at first use.
- "(not verified)" marks a fact that the code or the newest docs did not settle. Chapter 13 collects them.
- When this handbook and an older repo doc disagree, this handbook follows the code and the newest dated entry in
  `HANDOFF.md`. Most repo docs were fixed on 2026-12-21 (PR #233); the few that are still stale are listed in chapter 13 (13.7).

## Rules that apply to everything in this part

- Testing happens on staging, never on production.
- Server, database and POS changes go through staging first. Backoffice-only fixes and docs may go straight to `main`
  with the System Analyst's OK.
- Pushes to `main`, deploys, database writes and settings changes need the System Analyst's go-ahead.
- Never write a secret value, a connection string or customer data into the public repo, an issue, a PR comment or
  a commit message. Anything with a security angle goes privately to the System Analyst.

See also: [Part 0](../0-start-here/README.md), [Part 1](../1-qa-security/README.md), [Part 3](../3-frontend-ui-ux/README.md). The handbook index is [docs/handbook/README.md](../README.md). Security notes, audit status and dependency exceptions are in the private supplement (ask the SA).
