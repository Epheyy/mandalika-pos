# 13. Known limits and technical debt

In short: the system is pre-launch and holds test data. Its weak points are mostly operational (free-tier services,
no scheduled off-host backup, no alerting record, no release ledger) and a few
open audit parents. This chapter lists them so nobody learns them in production, and it lists everything this handbook
could not verify. It also lists stale repo documents so they can be fixed.

## 13.1 Scale targets and capacity

| Topic | Fact |
|---|---|
| Design target | A customer base of 30,000 to 500,000 across many outlets. The local load test seeds 30 outlets, 500,000 customers and one million orders; results in `docs/qa/2026-11-10-load-test-local.md` |
| Real volume | Pre-launch test data only. Do not infer capacity from today's traffic |
| Connection budget | `MAX_INSTANCES x DB_MAX_CONNS` must fit the database pooler. At the 2026-11-20 switch to Supabase the session pooler allowed 15 pool sessions (Nano size, max connections 60), and production was set to `DB_MAX_CONNS=3` with up to 4 instances (12 sessions). The RUNBOOK's "default 4 x 10 = 40" is Neon-era and stale. Re-check the current production values before raising instances |
| Cold starts | Staging runs min 0 instances; production's minimum is not set by any repo script (not verified). A cold start adds latency to the first request |
| Pull size | `GET /sync/pull` sends the whole snapshot for the outlet. Cost grows with products, customers and promotions. It is built per request and not cached between the version and product reads |
| Reports | Full-year report SQL can be slow on a large database. Slow-path notes are in `docs/qa` and `HANDOFF.md` (search "report SQL"); the load harness has `explain.mjs` and `slowlog.mjs` |
| Cross-region | The backend is in Jakarta and the database in Singapore. An HTTP-triggered ERP full pull timed out on its first page in this setup, so the first full pull runs from the CLI with a long budget |

## 13.2 Free-tier and platform caveats

- The Supabase project, Upstash instance and Cloud Run settings are on free or minimal tiers. Their quotas, pausing
  rules and backup features are not recorded in the repo (not verified). The move from Neon happened because Neon's
  free compute hours ran out when the two-minute relay job kept the database awake.
- Whether the "first write after idle fails with 400" behaviour seen on Neon still occurs on Supabase is not verified.
  The pool already retires idle connections after a minute and health-checks every 30 seconds.
- Cloud Scheduler jobs are created by hand, not by code; their current state is not recorded.
- Cloudflare Pages builds the production Backoffice on every push to `main` unless the commit says otherwise. That deploy
  is intentionally ungated (owner choice).

## 13.3 Access and process notes

| Item | Detail |
|---|---|
| Public Cloud Run address | Ingress is direct to `run.app` with `TRUSTED_PROXY_HOPS=1`. Adding a load balancer or custom domain requires hops 2 in the same change that closes direct ingress |
| Secrets in shell | Git Bash rewrites `--env KEY=/path` values; gcloud logs arguments unless file logging is off |
| Public repo | The repo is public. Never put attack-surface detail, customer data or credentials in issues, PRs or commits |
| Receive PIN step-up | The transfer-receive approval step-up (A08) still exists in code. The owner rule is "no PINs"; confirm with the System Analyst before touching it or adding any PIN |

Private supplement (ask the SA): access, dependency and security debt.

## 13.4 Release and recovery debt

- No APK or OTA release ledger. CI artifacts expire after 90 days. Keep each released APK, its manifest and its checksum.
- The OTA release type (`test` or `production`) is not stored with the release.
- A staged OTA rollout is not built: a bundle reaches every tablet on that `versionCode` at once, so prefer an APK for
  journal-adjacent changes and confirm zero pending sales first.
- The daily off-host database backup (`ops/backup/`, `docs/runbooks/backup.md`) is built but not set up in Google Cloud
  as of this revision, and a restore into hosted Supabase is not rehearsed. Up to 24 hours of server data can be lost.
  Supabase backup and recovery settings are unknown.
- There is no down migration. Recovery is restore or fix forward.
- The `/ota/check` and publish endpoints are not in the OpenAPI file; the contract is in code only.
- A migration number gap (`0067`) and a duplicate (`0005`) exist; the runner tolerates them, humans must not "fix" them.

## 13.5 Audit backlog (A01 to A44)

Private supplement (ask the SA): audit status of the findings. The findings themselves are in `AUDIT_REPORT.md`.
Do not regenerate the removed audit evidence; read it with `git show 0fa804c9:<path>`.

## 13.6 Policy points that look like bugs

| Behaviour | Reason |
|---|---|
| A sale goes through when stock is short | Cashiers must not be blocked; an exception row is written for audit (A44) |
| A refund bumps the stock counter even if no stock moved | Clients count "one own sale equals one bump" |
| The server accepts a customer with a duplicate phone only as a candidate | Customers are never auto-merged |
| No permission gate on manual discount | Owner decision |
| Production and staging share the ERP | Owner accepted mixing of test data |

## 13.7 Documentation that is stale

PR #233 (merged as `dc024fe9` on 2026-12-21) fixed most repo docs: `RUNBOOK.md` (architecture table, connection budget,
backups, secret rotation), `ONBOARDING.md`, `AGENTS.md`, the ERP catalog-sync and relay runbooks, the stand-in demo
runbook (now marked 2 Nov demo history, never rerun against production), `docs/AUDIT_COVERAGE_TRACKER.md` (P0, A37, A39
and release-8 rows; other rows may lag), `docs/DEPENDENCY_SECURITY.md`, `HANDOFF.md` "Now" and "Next", `backend/README.md`,
`scripts/ci/README.md` (heading, intro, triggers), `ci-mirror-org.md`, `apps/pos/NATIVE.md` and plan status lines. The ERP
repository name is now `erp-mwsh` in current docs. Code is unchanged apart from two comments.

What is still stale (listed for a repo fix; this handbook follows the code):

| File | What is wrong |
|---|---|
| `scripts/ci/README.md` | Gives the PostgreSQL fixture ports as 26439-26483; there are 59 fixtures on 26439-26499 |
| `RUNBOOK.md` "Monitoring" | Says "PostgreSQL gates: 18"; it is 59 |
| `docs/runbooks/brand-builds.md` | Says the giveaway and customerProfile flags are not wired; they are |
| `scripts/deploy-backend.sh`, `backend/internal/db/db.go` | Comments describe Neon (and Fly) behaviour |
| `scripts/gen-secrets.sh` | Usage comment pipes to `fly secrets set` |
| `backend/internal/config/config.go` | The `DBMaxConns` comment budgets against the Neon pooled endpoint ("4 x 10 = 40") |
| `backend/internal/server/server.go` | A comment says the default deadline is 15 seconds; the code uses 25 |
| `packages/sync/src/storage.ts`, `packages/ui-tokens/tokens.css` | Stale file-header comments |
| `backend/api/openapi.yaml` | `/readyz`, `/ota/*` and `/r/{token}` are routed but not in the spec |
| `backend/internal/sync/sync.go` | The package comment says "delta pull"; the pull sends a full snapshot |

Older dated `HANDOFF.md` entries and dated plans still say `prod-hardening` and Neon: that is history, not a fix target.

## 13.8 Not verified in this handbook

These could not be confirmed from the repository; ask the System Analyst or read the live service before relying on them.

1. Production Cloud Run minimum instances, its full environment variable list, and its current `DB_MAX_CONNS`.
2. The production browser-POS Cloudflare project name.
3. Supabase backup, point-in-time recovery and free-tier limits for both projects.
4. Current Cloud Scheduler job states (running or paused) in both environments.
5. Sentry project, alert rules and the production `SENTRY_ENVIRONMENT` value.
6. Whether the first-write-after-idle HTTP 400 still occurs on Supabase.
7. Whether Cloudflare's dashboard rollback is used for the Backoffice.
8. Which ERP client outlets the staging ERP accepts documents for (HANDOFF says some outlets only; not re-verified).
9. The current role of the private mirror repository.
10. The latest per-finding audit status after 2026-10-20 beyond what `HANDOFF.md` entries say.
