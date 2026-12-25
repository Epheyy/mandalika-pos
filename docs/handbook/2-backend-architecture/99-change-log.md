# Change log and related documents

## Change log

| Rev. | Date | Change | By |
|---|---|---|---|
| 00 | 2026-12-21 | First issue. Written from `main` `517044e9` and the dated entries of `HANDOFF.md`. | System Analyst, IT Dev |
| 01 | 2026-12-25 | Dependency check also runs weekly. | IT Dev |
| 02 | 2026-12-25 | Daily encrypted database backup job, counter step after a restore, recovery and backup runbooks. | IT Dev |

How this part is kept current: when a release changes the architecture, the environments, the release procedure, the
CI gates or the known limits, update the matching chapter in the same sitting, raise the revision number, and add a
row above. Chapter 13.8 lists the facts that still need an owner's confirmation; close them as they are verified.

## Related documents (repository paths)

| Path | Used for |
|---|---|
| `RUNBOOK.md` | Production release, rollback, backups, monitoring, per-feature release notes (fixed 2026-12-21, PR #233; one monitoring line is still stale, see 13.7) |
| `HANDOFF.md` | Current state and dated progress entries (very long lines: search by date) |
| `AGENTS.md` | Project working rules |
| `AUDIT_REPORT.md`, `docs/AUDIT_COVERAGE_TRACKER.md`, `docs/audits/2026-10-20-pre-reaudit-status.md` | Audit findings A01 to A44 and their status |
| `docs/runbooks/staging.md` | Staging operator guide |
| `docs/plans/2026-12-20-staging-plan.md` | Staging design history and guards |
| `docs/runbooks/erp-relay.md` | ERP stock-document relay |
| `docs/runbooks/erp-catalog-sync.md` | ERP catalog pull, SKU mapping, Scheduler jobs |
| `docs/runbooks/erp-standin-demo.md`, `docs/runbooks/erp-standin-demo-checklist.md` | ERP stub rehearsal |
| `docs/runbooks/ci-mirror-org.md` | Private CI mirror (fixed 2026-12-21, PR #233) |
| `docs/runbooks/outlet-go-live.md` | Outlet go-live opening stock |
| `docs/runbooks/brand-builds.md` | Brand selection at build time |
| `docs/integration/2026-10-21-serah-terima-erp-pos.md` | ERP and POS contract |
| `scripts/ci/README.md` | CI runners and the PostgreSQL gate (fixed 2026-12-21, PR #233; the fixture port lines are still stale, see 13.7) |
| `scripts/deploy-backend.sh`, `scripts/promote-backend.sh`, `scripts/ota-release.sh`, `scripts/lib/` | Release tooling |
| `backend/api/openapi.yaml`, `backend/api/oapi-codegen.yaml` | API contract and generator configuration |
| `docs/qa/2026-11-10-load-test-local.md`, `loadtest/README.md` | Load-test results and harness |
| Part 1 of this handbook (QA & Security) | Test scenarios |
| Part 3 of this handbook (Frontend & UI/UX) | Outbox, journal, OTA inside the app, Backoffice structure |
