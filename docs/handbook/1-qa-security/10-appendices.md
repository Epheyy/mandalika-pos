# 10. Appendices

**In short:** rules for test data, a checklist template that lists every test case ID, a working rhythm, and
the links you will need.

## 10.1 Test data rules

| Rule | Why |
|---|---|
| Use made-up customers: a fake name and an obviously fake phone number | Staging holds real-looking customers with unmasked phones |
| Prefix your own records with a marker such as `QA-<yyyymmdd>` in names and notes | The backend developer and the SA can find and clean them |
| Never export customer lists, and never keep a copy of the staging database | Personal data |
| Blur names and phone numbers in screenshots and recordings | Personal data |
| Do not reuse production order numbers or documents | They exist in the copy and in the ERP |
| Do not resend ERP outbox rows created before the staging copy date | A production document could be resent (inferred; ask the SA) |
| Record the starting stock and cash before each flow | You need it to prove the change |
| Write the order or document number of every test transaction in your log | Reports, stock and ERP checks use it |
| Clean up only what you created. Ask the SA to clear anything else | Others share staging |
| Close every shift you open | An open shift blocks other checks and the "today counts when the shift closes" report rules |
| Leave tablets at 0 pending before a staging refresh or an install | The queue is lost with the refresh or an uninstall |

## 10.2 Checklist template: every test case

Copy this table into your own sheet. One row per case; fill in the date, result (Pass, Fail, Blocked, N/A),
the build and the issue link (or "private").

| Group | IDs | Count | Blocked today (no staging APK or OTA) |
|---|---|---|---|
| Sales and payments | QA-SALE-01 to QA-SALE-17 | 17 | none (browser POS is enough for most) |
| Refunds | QA-REF-01 to QA-REF-11 | 11 | QA-REF-06 |
| Voids | QA-VOID-01 to QA-VOID-06 | 6 | none |
| Offline and sync | QA-SYNC-01 to QA-SYNC-11 | 11 | QA-SYNC-01, 02, 03, 04, 06, 07 |
| Stock | QA-STK-01 to QA-STK-14 | 14 | QA-STK-09 |
| ERP | QA-ERP-01 to QA-ERP-09 | 9 | QA-ERP-05 needs the SA to arrange a refusal |
| Auth and permissions | QA-AUTH-01 to QA-AUTH-12 | 12 | QA-AUTH-06 |
| OTA | QA-OTA-01 to QA-OTA-08 | 8 | all |
| APK | QA-APK-01 to QA-APK-08 | 8 | all except QA-APK-06 and QA-APK-08 on a built APK |
| Reports and exports | QA-RPT-01 to QA-RPT-09 | 9 | none |

Result row format:

```
ID | Title | Date | Build | Result | Issue or "private" | Notes
```

## 10.3 Suggested rhythm

| When | Do |
|---|---|
| Every release | The chapter 6 table for that release type; record sign-off |
| Every week | A short pass: `QA-SALE-01`, `QA-REF-01`, `QA-SYNC-01` (when a tablet is ready), `QA-STK-14`, `QA-ERP-01`, `QA-AUTH-04` |
| Every month | A role matrix (`QA-AUTH-08`), a report tie-out (`QA-RPT-01`) |
| Every quarter | A full pass of chapter 5, a dependency review, and the private supplement's review |
| After 2027 | Ask the SA to refresh staging data (document sequences were only moved for 2026 and 2027) |

## 10.4 Links

Paths in the public repository `mandalikaitdeveloper/mandalika-pos`:

| Topic | Path |
|---|---|
| Staging runbook | `docs/runbooks/staging.md` |
| Staging plan (design history) | `docs/plans/2026-12-20-staging-plan.md` |
| Production runbook | `RUNBOOK.md` |
| ERP relay runbook | `docs/runbooks/erp-relay.md` |
| ERP catalog sync runbook | `docs/runbooks/erp-catalog-sync.md` |
| ERP stock documents contract | `docs/integration/stock-documents.v1.yaml` |
| Earlier QA records | `docs/qa/` |
| Smoke scripts | `scripts/smoke/` |
| Browser gate | `tests/browser/README.md` |
| CI and runners | `scripts/ci/README.md` |
| Release gate script | `scripts/lib/require-green-ci.sh` |
| OTA release script | `scripts/ota-release.sh` |
| APK workflow | `.github/workflows/android-release.yml` |
| Audit findings | `AUDIT_REPORT.md`, `docs/audits/2026-10-20-pre-reaudit-status.md` |
| Dependency security | `docs/DEPENDENCY_SECURITY.md`, `scripts/ci/dependency-exceptions.json` |
| Local setup | `ONBOARDING.md` |
| Current state of work | `HANDOFF.md` (long lines: search, do not read whole) |

## 10.5 Open questions for the SA

Items this part could not verify. Each needs a quick answer so a later revision can state it as fact.

1. Whether a budget alert exists on the GCP project, and the quotas of the free Supabase and Redis plans.
2. Whether copied "delivered" outbox rows keep production document ids, and whether resending one reaches the ERP.
3. Which staging outlets the ERP knows (BSD, LWB, MKS at the time of the joint test).
4. Whether the `pinstep` transfer-receive approval step is still in use, given the "no PINs" rule.
5. Who triggers an admin pull or relay on staging for QA, and the notice period.
6. When the staging OTA bundle and the staging APK on a test tablet will be ready.
