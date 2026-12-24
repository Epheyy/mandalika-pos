# Part 3 — Change log

| Rev. | Date | Change | By |
|---|---|---|---|
| 00 | 2026-12-21 | First issue. Checked against `main` `517044e9`. | System Analyst |

## How to add a row

1. Make the change in the part's markdown file, in the same pull request as the code change it describes.
2. Raise Rev. by one (00 to 01) in the FRM-IT-03 block of `README.md`.
3. Add a row here with the date and one line on what changed and why.
4. Tell the team what changed.

## Items not verified for Rev. 00

- Whether the live staging server's CORS list still contains only the two staging sites and the Capacitor origin (taken from the staging plan, chapter 1).
- The values of the Cloudflare Pages build settings and variables (they live in the dashboard, not in the repository, chapter 8).
- Whether the older POS transfer-receive approval PIN flow is planned for removal (chapter 2).
- The POS touch and motion numbers in chapter 9 (for example sheet slides of 150 to 200 ms, 44 to 48 dp chips) come from the UX direction plan and were not measured in the build.

## Findings for the owner (Rev. 00 fact-check)

- The POS prints after every sale when a printer is paired and does not read the Backoffice setting `receipt.autoPrint` (chapter 4). Decide whether the setting should work or be removed.

## Related documents

These repository paths feed Part 3.

- `README.md`, `AGENTS.md`, `ONBOARDING.md` (fixed 2026-12-21, PR #233), `RUNBOOK.md`, `HANDOFF.md`
- `apps/pos/NATIVE.md`, `apps/pos/STORE_LISTING.md`
- `docs/plans/2026-10-27-pos-ux-direction.md` (POS "Kertas & Emas" direction and copy rules)
- `docs/plans/2026-11-06-kaca-fidelity-gaps.md`, `docs/plans/2026-11-12-receipt-designer-fidelity/`
- `docs/plans/2026-12-20-staging-plan.md`
- `docs/runbooks/staging.md`
- `docs/runbooks/brand-builds.md`
- `docs/runbooks/browser-pos-support-policy.md`
- `docs/runbooks/ci-mirror-org.md`
- `docs/audits/react-doctor-handoff.md`
- `tests/browser/README.md`
- `scripts/ci/README.md`, `scripts/ci/app_env_guard.mjs`, `scripts/ota-release.sh`, `scripts/lib/ota-journal-guard.sh`
- `.github/workflows/android-release.yml`, `quality.yml`, `browser.yml`, `react-doctor.yml`
