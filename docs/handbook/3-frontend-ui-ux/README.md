# Mandalika POS Team Handbook — Part 3: Frontend & UI/UX

| Field | Value |
|---|---|
| No. Dokumen | FRM-IT-03 |
| Judul | Dokumentasi Sistem — Mandalika POS — Part 3: Frontend & UI/UX |
| Rev. | 00 |
| Tanggal Efektif | 2026-12-21 |
| Disusun oleh | System Analyst, IT Dev |
| Disetujui oleh | |
| Klasifikasi | Internal (public repo); a private supplement holds security and design-rule detail |
| Sumber kode | mandalikaitdeveloper/mandalika-pos, main `517044e9` |

## How to use this part

In short: this part explains how the two front ends are built (the POS tablet app and the Backoffice web app), how they talk to the server, how they look, and how a UI change travels from your laptop to the tablets and browsers. Read chapters 1 to 8 once to learn the structure. Read chapter 9 (design direction) before you touch any Backoffice screen; the Backoffice design rules themselves are in the private supplement (ask the SA). Keep chapters 12 and 13 open when you test and release.

| Chapter | File | Use it to |
|---|---|---|
| 1 | [01-monorepo-tooling.md](01-monorepo-tooling.md) | Install the tools, run both apps, understand the lockfile rule |
| 2 | [02-pos-structure.md](02-pos-structure.md) | Find your way around `apps/pos`, the browser POS and the Android project |
| 3 | [03-state-sync-offline.md](03-state-sync-offline.md) | Understand the offline queue before you write anything that saves data from the POS |
| 4 | [04-printing.md](04-printing.md) | Work on receipts and the Bluetooth printer code |
| 5 | [05-ota-in-app.md](05-ota-in-app.md) | Understand how a web-layer update reaches a tablet and what the app does with it |
| 6 | [06-backoffice-structure.md](06-backoffice-structure.md) | Add or change a Backoffice screen |
| 7 | [07-shared-packages.md](07-shared-packages.md) | Know what each package owns |
| 8 | [08-build-env.md](08-build-env.md) | Build for staging or production without mixing them up |
| 9 | [09-design-direction.md](09-design-direction.md) | Apply the design direction (POS look, Backoffice look) |
| 10 | [10-tokens-components.md](10-tokens-components.md) | Use and extend tokens and components |
| 11 | [11-conventions.md](11-conventions.md) | Write copy, format numbers, keep screens accessible |
| 12 | [12-checking-ui.md](12-checking-ui.md) | Test and compare UI changes before release |
| 13 | [13-releasing-ui.md](13-releasing-ui.md) | Ship a Backoffice change, an OTA update or an APK |

Ground rules that apply to every chapter:

- The repository is public. Never put customer data, credentials, screenshots with personal data or details of a security weakness into the repository, a public issue, a pull request or a commit message.
- Screen labels are Indonesian and are kept exactly as the app shows them, with a short English gloss the first time (for example "Stok Masuk", stock in).
- Pushes to `main`, deploys, database writes and settings changes need the System Analyst's (SA's) go-ahead.
- The code checked for this revision is `main` at `517044e9`. Where this part and an older repository document disagree, this part reflects the code.

See also: [Part 0](../0-start-here/README.md), [Part 1](../1-qa-security/README.md), [Part 2](../2-backend-architecture/README.md). The handbook index is [docs/handbook/README.md](../README.md).
