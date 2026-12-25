# 10. CI gates and the private mirror

In short: five push-triggered workflows guard the code, and four of them (`quality`, `backend`, `postgres`, `browser`)
are the release gate: the deploy and OTA scripts refuse any commit that does not have a successful push run of each.
Push runs happen only on `main`, `staging` and `gate/<name>` branches. Pull-request runs give early feedback but do
not count for releases. A private mirror repository exists for CI history; the origin repo is public and uses
GitHub-hosted runners.

## 10.1 Workflows

All files are in `.github/workflows/`.

| Workflow | Name in GitHub | Triggers | What it does |
|---|---|---|---|
| `quality.yml` | JS/TS Quality | Push on `main`, `staging`, `gate/**`; pull request (docs-only skipped); reusable call | Secret scan and its unit tests; Node 22 and pnpm 9.15.0; `corepack pnpm quality:ci` (vendor byte check, frozen install, dependency consumer tests, release-debug and app-env guard tests, app and package tests, type checks for apps, packages and tests, builds of POS and Backoffice, OpenAPI TypeScript drift check); then the DSN-label, staging copy guard, release-gate and Cloud Run helper shell tests and the runtime account check tests; the backup set-up and check tests with made-up answers, `ops/backup/context.test.sh` and `ops/backup/setup.test.sh` (a dry run of the set-up against a stand-in for `gcloud`) |
| `backend.yml` | backend | Same; pull requests only when `backend/**` or the workflow changed | Go 1.26.12: `make gen-check` (OpenAPI drift), `go vet`, gofmt, `go build`, the codegen and contract gate, bounded x/mod consumer regressions, `go test ./... -race` |
| `postgres.yml` | Mandatory PostgreSQL integration | Same as quality | Runner fail-closed unit tests, the backup and restore script tests in the same pinned PostgreSQL image (`scripts/db-backup.test.sh`, `scripts/db-restore.test.sh`, `scripts/db-after-restore.test.sh`), then 59 mandatory fixtures (ports 26439 to 26499) on fresh PostgreSQL 18.3 containers with `-race` through `scripts/ci/postgres_gate.py`; sanitised evidence uploaded |
| `backup.yml` | Backup job | Same as quality; not one of the release gates of the server, but `ops/backup/setup.sh --apply` requires it | Builds the image of the backup job and runs `ops/backup/backup.test.sh` inside it, without network, with throwaway keys; no artifact |
| `browser.yml` | Mandatory Chromium browser gate | Same as quality | Vendor verification, frozen install, Chromium install, `typecheck:browser`, required synthetic Chromium scenarios (`browser:ci`) |
| `dependency-security.yml` | dependency-security | Same as quality, plus weekly (Monday 08:17 WIB, default branch) | Pinned parsers and Go scanners, a policy check with dated exceptions, full baseline and PR delta, evidence upload |
| `react-doctor.yml` | React Doctor | Pull requests only | Advisory scan for React issues; not blocking |
| `android-release.yml` | Android Release APK | Manual dispatch only | Reuses the gates at the caller commit, builds and signs the APK (chapter 9.6) |

### The release gate versus the other checks

`scripts/lib/require-green-ci.sh` lists exactly four workflows: `quality.yml backend.yml postgres.yml browser.yml`. A
release commit needs a successful, completed **push-event** run of each. `dependency-security.yml` is the fifth gate:
required by team practice and by merge reviews, but not read by the release script.

Docs-only pull requests (only `*.md` files) skip the gates; push runs never skip. A commit with `[skip ci]` in its
subject starts no push runs, so it cannot be released.

## 10.2 Why pull-request runs do not count

The release script reads push runs only. A PR run could be cancelled by a newer push and runs untrusted branch code.
That is why merges are **gated**: push the merge commit to a `gate/<name>` branch, wait for the four gates (plus
dependency-security) to be green on that exact commit, then fast-forward the target branch to it. HANDOFF entries
call this a "gated merge". Merging several PRs is done as no-fast-forward merges in sequence on one gate branch,
gated once, then one fast-forward push.

## 10.3 What the main checks protect

| Check | Why it exists |
|---|---|
| Secret scan (`scripts/ci/secret_scan.py`) | Fails on database URLs with passwords, `*_PASSWORD=` values, private keys, JWTs, cloud tokens, Sentry DSNs with keys, and tracked `.env`, keystore or key files. Output is `file:line: rule`, never the value. Allowlist entries need a reason. |
| OpenAPI drift (Go and TypeScript) | The contract and the generated code cannot diverge silently (chapter 5) |
| Codegen and contract gate | Pins the exact set of generation tests and proves deterministic output |
| `go test -race` | Data races in the sync and ledger paths |
| PostgreSQL fixtures | Locking, transactions, migrations and idempotency against a real database |
| Backup and restore tests | A finished backup is complete, a restore never overwrites and is all or nothing, and the app's real migrations survive the round trip |
| Chromium scenarios | Backoffice and POS flows in a real browser |
| `archtest` | Backend import direction |
| Release debug gate | A production APK or OTA bundle must not enable debug settings |
| App-environment guard | A staging build cannot carry production addresses, and the reverse |
| Dependency policy | Every accepted advisory is in `scripts/ci/dependency-exceptions.json` with an owner, reviewer and an expiry date; the policy fails on expired (or not yet valid) entries. Renew only after a new review |
| Vendor byte check | Reviewed local copies under `vendor/` match their recorded hashes |

## 10.4 Running the heavy gates locally

- Go: `go vet ./...`, `gofmt`, `go test ./... -race` in `backend/` (race needs a C compiler; without CGO use plain
  `go test`).
- PostgreSQL: `python3 -B scripts/ci/postgres_gate.py --output artifacts/postgres/result.json` needs Docker. A native
  PostgreSQL 18.3 adapter exists (`--runtime native --pg-bin <path> --no-race`) but does not prove Docker or Linux
  success. To get race coverage without CI, `--go-runner docker` runs inside a pinned `golang:1.26.12` image.
- Backup and restore scripts: `bash scripts/db-backup.test.sh` and `bash scripts/db-restore.test.sh` (needs the PostgreSQL
  17+ programs, for a restore 17.6+, no Docker; `PG_BIN` names their folder when they are not on PATH). They may run side by side. The same
  holds for `bash scripts/db-after-restore.test.sh`.
- Backup job: `bash ops/backup/backup.test.sh` (also needs age; `AGE_BIN` names its folder) and
  `python3 -m unittest discover -s ops/backup -p 'test_*.py'` and `bash ops/backup/setup.test.sh`.
- JavaScript: `corepack pnpm quality:ci` and `corepack pnpm browser:ci`.
- Do not run PostgreSQL fixtures concurrently on one host: the fixed ports collide by design.

## 10.5 Runners and the private mirror

- **Origin** (`mandalikaitdeveloper/mandalika-pos`) is **public**. Its gates use GitHub-hosted runners, which are free for
  public repositories. The `runs-on` expression reads the repository variables `CI_RUNS_ON` (trusted runs) and
  `CI_RUNS_ON_PR` (pull requests) and falls back to `ubuntu-latest` when they are unset. Both variables hold JSON. A bare
  `ubuntu-latest` or `[]` breaks every gate. **Never set either variable on the public origin and never register
  self-hosted runners to it**: on a public repo any fork pull request runs its own edited workflow.
- **Private mirror** (`mandalika-ci/mandalika-pos-ci`) was created when the personal account's included Actions minutes
  ran out (October 2026). It is set up to run the same gates on a self-hosted runner VM (`mandalika-ci-runner`) that
  costs only its disk while stopped. As of 2026-12-21 the docs record that no runner VM exists and the mirror has no registered
  runner; the VM scripts (`scripts/ci/runner-*.sh`) only register and start `mirror-N` instances. The mirror's current
  day-to-day role (backup copy versus active CI) is not verified here: confirm with the System Analyst before relying on
  it. Never put secrets, deploy credentials or the Android keystore on the mirror.
- **Heavy-gate lock.** On a shared runner host the heavy steps (`quality:ci`, `go test -race`, the PostgreSQL gate, the
  Chromium gate) run one at a time under `flock /tmp/mandalika-ci-heavy.lock`, because running them in parallel on four
  CPUs trips timing-sensitive tests. Job timeouts (120 minutes) include the lock wait.
- **Concurrency.** Pull-request runs cancel the superseded run of the same PR. Push and gate runs never cancel.

## 10.6 Branch rules

- `main` has a ruleset: no deletion, no force push, no bypass. The retired branch name `prod-hardening` is blocked from
  being re-created. `staging` has its own ruleset.
- Admin-only changes (settings, rulesets, secrets, collaborators, the Cloudflare GitHub app) are made signed in as the
  organization admin account. The Android signing keystore and its passwords belong in the environment `android-signing`;
  they are used only by `android-release.yml`.

## 10.7 When a gate fails

1. Read the failing step, not only the red mark. Evidence files are uploaded for the PostgreSQL, browser and dependency
   gates.
2. Never retry blindly and never weaken a guard to get green (a stock, sync, refund or security check).
3. A known infrastructure flake (a busy fixture port, a Docker image pull limit, a timing-sensitive test under load) is
   rerun once; a second failure is a real failure.
4. A failure that suggests a leaked secret is handled as a security issue: tell the System Analyst privately, rotate the
   secret first, then remove it from the tree.
