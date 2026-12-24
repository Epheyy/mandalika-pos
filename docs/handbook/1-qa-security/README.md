# Mandalika POS Team Handbook — Part 1: QA & Security

| Field | Value |
|---|---|
| No. Dokumen | FRM-IT-03 |
| Judul | Dokumentasi Sistem — Mandalika POS — Part 1: QA & Security |
| Rev. | 00 |
| Tanggal Efektif | 2026-12-21 |
| Disusun oleh | System Analyst, IT Dev |
| Disetujui oleh | |
| Klasifikasi | Internal (public repo); a private supplement holds security and design-rule detail |
| Sumber kode | mandalikaitdeveloper/mandalika-pos, main `517044e9` |

## How to use this part

This part is the working reference for the QA and security role on the IT Dev team. Everyone on the team
reads it. Only the QA and security role runs most of it.

Read it in this order the first time:

1. Chapters 1 to 4: what you may touch, which accounts you get, which tools you need.
2. Chapter 5: the critical flows as numbered test cases. Each case has an ID such as `QA-SALE-01`.
   Tick the case in your own copy of the checklist (Appendix, chapter 10) when it passes.
3. Chapter 6: the regression tick tables per release type. Use them on every release.
4. Chapter 7: how to report a bug, and where. Security findings never go in the public repo.
5. Chapters 8 and 9: in the private supplement (ask the SA): security testing rules of engagement, and the current security posture.

Rules that apply to every chapter:

- Test on **staging only**. Never test on production.
- Load and security tests are allowed on staging only, inside the rules of the private supplement (ask the SA).
- Never write passwords, tokens, keys or connection strings in a bug report, a chat, a screenshot or this
  handbook. Name the secret (for example "the staging admin password") and say who holds it.
- Screens and labels are in Indonesian. This handbook keeps the exact label in quotes or bold and adds an
  English gloss the first time.
- Paths in this part are repository paths (for example `backend/internal/clientip/`). Line numbers are not
  given, because they drift. Search for the name instead.

## Chapters

| Chapter | File |
|---|---|
| 1. Purpose and scope | [01-purpose-scope.md](01-purpose-scope.md) |
| 2. Environments | [02-environments.md](02-environments.md) |
| 3. Accounts and roles | [03-accounts-roles.md](03-accounts-roles.md) |
| 4. Tools and setup | [04-tools-setup.md](04-tools-setup.md) |
| 5.1 to 5.4 Sales, payments, refunds, voids, sync, stock | [05a-sales-payments.md](05a-sales-payments.md), [05b-refunds-voids.md](05b-refunds-voids.md), [05c-sync-stock.md](05c-sync-stock.md) |
| 5.5 to 5.6 ERP, auth and permissions | [05d-erp-auth-limits.md](05d-erp-auth-limits.md) |
| 5.10 to 5.12 OTA, APK, reports | [05e-ota-apk-reports.md](05e-ota-apk-reports.md) |
| 6. Regression checklists | [06-regression-checklists.md](06-regression-checklists.md) |
| 7. Bug reporting | [07-bug-reporting.md](07-bug-reporting.md) |
| 8. Security test scope (private) | [08-security-scope.md](08-security-scope.md) |
| 9. Security posture (private) | [09-security-posture.md](09-security-posture.md) |
| 10. Appendices | [10-appendices.md](10-appendices.md) |
| Change log | [99-change-log.md](99-change-log.md) |

Other parts: [Part 0](../0-start-here/README.md), [Part 2](../2-backend-architecture/README.md),
[Part 3](../3-frontend-ui-ux/README.md).
