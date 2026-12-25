# Change log and related documents

## Change log

| Rev. | Date | Change | By |
|---|---|---|---|
| 00 | 2026-12-21 | First issue. Written against `main` `517044e9`. | System Analyst, IT Dev |
| 01 | 2026-12-25 | Dependency check also runs weekly. | IT Dev |

## Related documents

Repository paths used by this part:

| Path | Used for |
|---|---|
| `docs/runbooks/staging.md` | Environments, data copy, release flow |
| `docs/plans/2026-12-20-staging-plan.md` | Staging design, CORS origins, shared secrets, cost notes |
| `docs/runbooks/erp-relay.md` | Relay states, retries, triggers |
| `docs/runbooks/erp-catalog-sync.md` | Catalog pull rules (fixed 2026-12-21, PR #233) |
| `docs/integration/stock-documents.v1.yaml` | ERP stock document contract |
| `docs/qa/2026-11-18-erp-staging-joint-test.md` | Example ERP documents and rules |
| `docs/qa/2026-11-10-role-test-local.md` | Role matrix method and findings |
| `docs/plans/2026-11-23-multi-outlet-coverage-design.md` | Outlet coverage rules |
| `docs/plans/2026-11-26-a18-cross-outlet-returns-spec.md` | Cross-outlet return rules |
| `docs/plans/2026-10-28-c4-per-line-refund.md` | Per-line refund |
| `docs/plans/2026-11-24-void-policy-plan.md`, `docs/plans/2026-11-12-void-design.md` | Void rules |
| `docs/plans/2026-10-19-a05-offline-cap.md` | Offline cap |
| `docs/plans/2026-11-10-instant-permission-revoke.md` | Rights revocation (LIVE; status line added 2026-12-21) |
| `RUNBOOK.md` | Release steps, OTA rules, tablet upgrade, monitoring |
| `scripts/ci/README.md`, `scripts/lib/require-green-ci.sh` | CI gates and the release check |
| `scripts/smoke/README.md`, `tests/browser/README.md`, `loadtest/README.md` | Test tools |
| `AUDIT_REPORT.md`, `docs/audits/2026-10-20-pre-reaudit-status.md` | Audit findings and status |
| `docs/DEPENDENCY_SECURITY.md`, `scripts/ci/dependency-policy.json`, `scripts/ci/dependency-exceptions.json` | Dependency security |
| `HANDOFF.md` | Dated release and smoke records |

Other handbook parts: [Part 0](../0-start-here/README.md) (start here), [Part 2](../2-backend-architecture/README.md) (Backend & Architecture), [Part 3](../3-frontend-ui-ux/README.md) (Frontend & UI/UX).
