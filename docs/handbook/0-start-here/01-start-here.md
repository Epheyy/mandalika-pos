# Part 0 — Start here

## 1. What Mandalika POS is

In short: an offline-first point of sale for Android tablets, a web Backoffice for managers, and one Go backend. It is built as a template for three perfume brands. It is pre-launch and holds test data only.

- **POS app.** A Capacitor Android app on tablets. Cashiers keep selling when the network drops; sales wait in a local queue (the "outbox") and sync later. A browser version of the POS exists for testing.
- **Backoffice.** A web app for managers and admins: sales reports, products, stock, promotions, customers, users, settings and the ERP integration screens.
- **Backend.** A Go service (`backend/`) with a PostgreSQL database. It is the authority for stock, money, permissions and sync.
- **Three brands.** Mandalika, Flamboyan and Performance Perfume. One codebase serves all three.
- **Pre-launch.** Everything running today holds test data. It is not live with real customers. Treat it with care anyway: it is a copy of what real data will look like.
- **ERP.** The POS integrates with the company ERP. It pulls the product catalog and outlets from the ERP, and relays stock documents (sales, refunds, transfers, stock counts, stock in and out) to it.

The code is a monorepo: `apps/pos`, `apps/backoffice`, `packages/{sync,printer,api,types,ui-tokens}`, `backend/`.

## 2. The team

In short: four roles. The System Analyst decides; the others build, test and secure. Today the SA also covers backend, architecture, frontend and UI/UX work.

| Role | Does |
|---|---|
| System Analyst (SA) | Owns requirements, scope, business policy and releases. Approves pushes to `main`, deploys, database writes and settings changes. Today also does backend, architecture, frontend and UI/UX work on this project. |
| QA & Security | Tests on staging, reports bugs, runs security tests within the rules of the private supplement. |
| Backend & Architect dev | Go service, database, sync, ERP and OTA integration, environments and releases. |
| Frontend & UI/UX dev | POS app and Backoffice screens, design rules, offline behaviour in the browser and on the tablet. |

Who approves what:

| Action | Needs the SA's go-ahead |
|---|---|
| Push or merge to `main` | Yes |
| Deploy the backend (staging or production) | Yes |
| Build an APK, publish an OTA bundle | Yes |
| Write directly to a staging or production database | Yes |
| Change a setting, secret, scheduler job or access right | Yes |
| Push a feature branch, open a pull request, read anything | No |

Ask in writing and wait for a clear yes. A yes covers the action you asked about, not later ones.

## 3. System at a glance

In short: tablets and browsers talk to one Go backend on Cloud Run. The backend uses Postgres and Redis and talks to the ERP. The Backoffice is a static site on Cloudflare Pages.

```mermaid
flowchart TD
    TAB["Android tablets: POS app with offline outbox and sync"] -->|"HTTPS /api/v1"| BE
    BRW["Browser POS, for testing"] -->|"HTTPS /api/v1"| BE
    BO["Backoffice web app on Cloudflare Pages"] -->|"HTTPS /api/v1"| BE
    BE["Go backend on Cloud Run, asia-southeast2"]
    BE -->|"reads and writes"| PG["Postgres on Supabase"]
    BE -->|"read cache, counters, sign-in and rights state"| RD["Redis on Upstash, optional"]
    BE -->|"pulls catalog and outlets, relays stock documents"| ERP["ERP, company system"]
    TAB -->|"asks POST /api/v1/ota/check for a new web layer"| BE
    TAB -->|"downloads the bundle"| OTA["OTA store: GCS bucket"]
    SCH["Cloud Scheduler"] -->|"every 15 min catalog pull, every 2 min relay, with the scheduler secret"| BE
```

Figure 1: where the apps, the backend, the database, Redis, the ERP and the OTA store sit.

Notes:

- Redis holds a read cache, rate-limit counters and mirrors of sign-in and permission state. If it is down, nothing stops: Postgres is the authority.
- OTA ("over the air") updates the POS web layer on a tablet without a new APK. Native changes still need a new APK.
- The ERP is another team's system. Our side is the pull and the relay only.

### Glossary of screen terms

These labels are in the app's text (checked in `apps/backoffice` and `apps/pos`). Keep them in Indonesian when you write bug reports.

| Term | Meaning |
|---|---|
| Kasir | Cashier. A user role; also the cashier name on orders and receipts |
| **Bayar** | Pay. The payment button on the POS cart |
| Riwayat | History. Past orders on the POS, including the "Outlet lain" tab for another outlet's orders |
| Shift Aktif | The cashier's open shift. A shift is one cashier's work session with cash counted at its start and end ("Tutup Shift") |
| Stok Masuk/Keluar | Stock in / stock out documents (a Backoffice tab under Inventori) |
| Retur ke Gudang | Return to warehouse: an outlet sends stock back |
| Tinjauan Sinkron | Sync review: a head-office queue of tablet entries (sales, voids and others) the server parked for a person to resolve |
| Persetujuan Stok | Stock approvals: queue of stock documents waiting for approval |
| Permintaan Barang | Stock request from an outlet to the warehouse |
| Ringkasan | Summary: the Backoffice dashboard |
| Laporan | Reports |
| Jam Ramai | Peak hours report |
| Pencapaian Mingguan | Weekly achievement: bottle targets against sales |
| Lepas terminal | Release terminal: the guarded action that unbinds a tablet from its outlet and signs out |
| Tata Letak Kasir | Cashier layout: per-outlet arrangement of the POS screen (a setting) |
| Tim Sales | Sales team: the per-outlet list of sales staff (they have no login) |
| Riwayat Login | Login history |
| Pengaturan | Settings |
| Perlu APK baru | "New APK needed": a tablet whose app is too old for an OTA update |
| Versi baru siap | "New version ready": the POS shows an update is waiting |

## 4. Environments

In short: three environments. Production and staging are real servers; local is your laptop. **Test on staging, never on production.** Server, database and POS changes go through staging first.

| | Production | Staging | Local |
|---|---|---|---|
| Server | Cloud Run `mandalika-pos` | Cloud Run `mandalika-pos-staging` | `go run ./cmd/server` on `localhost:8080` |
| Backoffice | `mandalika-pos.pages.dev` | `staging.mandalika-pos.pages.dev` | `localhost:5174` |
| Browser POS | none: production POS is the APK (the browser POS is for development and QA) | `mandalika-kasir-staging.pages.dev` | `localhost:5173` |
| App id (APK) | `com.mandalika.pos`, "Mandalika POS" | `com.mandalika.pos.staging`, "Mandalika POS Staging" (installs next to production) | debug build or browser |
| Database | Supabase (secret `DATABASE_URL_SUPABASE`) | its own Supabase project (secret `DATABASE_URL_STAGING`) | Postgres in Docker, port 5433 |
| Redis | Upstash (secret `REDIS_URL`) | its own Upstash (secret `REDIS_URL_STAGING`) | Redis in Docker (optional) |
| OTA bucket | `mandalika-pos-ota` | `mandalika-pos-ota-staging` | none |
| Git branch | `main` | `staging` | any branch |
| ERP | the shared staging ERP, same key as staging; pull and relay ON | the same staging ERP and the same key as production, relay ON | none (stub available: `backend/cmd/erpstub`) |
| Who may write | SA's go-ahead for every change | SA's go-ahead for deploys and database writes; QA and Security run tests through the app, within the private supplement (below) | you |
| Data | test data (pre-launch) | a copy of production's test data, phone numbers not masked | made-up seed data |

The server addresses are in `docs/runbooks/staging.md` (staging) and `RUNBOOK.md` (production).

The server always reads the env var `DATABASE_URL`; Cloud Run fills it from the secrets above. The Secret Manager secret literally named `DATABASE_URL` is the old Neon database: never use it (older dated notes still show `--secret=DATABASE_URL`; the current docs were fixed on 2026-12-21).

Staging rules:

- **Staging-first.** Server, database and POS changes are merged into `staging`, deployed and tested there before `main`. Backoffice-only fixes and docs may go straight to `main` with the SA's OK. After such a change, `main` is merged back into `staging`.
- **Test on staging only.** Load and security tests on staging follow the private supplement (ask the SA); agree them with the SA first. The ERP's own host is another team's system: do not aim anything at it directly.
- **Staging holds customer-shaped data.** Phone numbers are not masked. Never export customer lists off staging. Blur names and phone numbers in screenshots and bug reports. Use made-up customers for new test data.
- Staging pages show a `STAGING · ` title prefix and a STAGING label. If you do not see them, you are not on staging.

## 5. Getting access

In short: ask the SA. Nothing in this handbook contains a credential, and none should ever be pasted into it.

1. **GitHub.** The repository `mandalikaitdeveloper/mandalika-pos` is public. Anyone can read it. Team members get write access as collaborators. Admin work (settings, rulesets, secrets, collaborators) is done signed in as the company account, by the SA.
2. **Staging Backoffice account.** The SA creates one account per person, with the least role your tests need, and hands the password over privately (not in chat groups, tickets, issues or this repository). Ask for a different role when a test needs it.
3. **Staging tablet and APK.** A test tablet runs the staging app "Mandalika POS Staging". Ask the SA for the APK and a test outlet to bind it to. (As of 2026-12-21 the staging app was built but not yet installed on a tablet.)
4. **Local stack.** Follow `ONBOARDING.md` and [Part 2](../2-backend-architecture/02-repo-and-local-dev.md) to run the backend, Backoffice and POS on your laptop; read the ONBOARDING caveats in section 7 first. Use test accounts on localhost only.
5. **The private supplement.** A small set of security and design-rule notes is kept privately in the team Drive folder. The SA shares it with the team. Do not re-share it outside the team.

Never sign in to production with a test account, and never create test accounts on production.

## 6. House rules

In short: the repo is public, so keep secrets and weakness detail out of it. Production is protected by approvals. A few code areas need a review for every change.

**The repo is public.**

- Never commit secrets, `.env` files, keystores, credentials, customer data, or details of a security weakness. Not in code, comments, issues, pull requests, commit messages or screenshots.
- Secret **names** (for example `DATABASE_URL_STAGING`) are fine. Secret **values** are not.
- If you committed something sensitive by mistake, tell the SA at once. Do not try to hide it with a new commit.

**Commits and branches.**

- A docs-only commit that must not deploy starts its subject with `[CF-Pages-Skip] [skip ci]`. A push to `main` or `staging` rebuilds the Cloudflare sites unless the head commit's subject starts with a Cloudflare skip flag. `[skip ci]` at the start also stops Cloudflare, so to publish the Backoffice without running GitHub Actions use `[skip actions]` instead.
- Any `package.json` change must come with an updated `pnpm-lock.yaml`. Otherwise the Cloudflare deploy breaks silently.
- Work on short branches, open a pull request, let CI pass. Merging to `main` needs the SA's go-ahead.
- APK builds use the code on origin. Push before you trigger a build.

**Business and safety guards.**

- Never auto-merge duplicate customers.
- Never weaken a stock, sync or refund guard to make a test pass. Fix the cause.
- Never re-add the chi `RealIP` middleware. Client IP comes only from `backend/internal/clientip/`.
- No PINs anywhere, no dark theme, and no permission gate on manual discount. These are owner decisions.

**Reviews.** Any change to the sync engine, stock or inventory, the offline outbox, optimistic updates, generated types, auth, payments or client-IP trust needs a review by someone else, even a one-line change.

**Reporting bugs.**

| Kind | Where |
|---|---|
| Ordinary bug | GitHub issue on the public repo. No customer data, no credentials, no security detail. Blur names and phone numbers in screenshots. |
| Anything with a security angle | Privately and directly to the SA. Never as a public issue, a pull request comment or a commit message. |

If you are unsure which kind it is, treat it as security and tell the SA privately. [Part 1, chapter 7](../1-qa-security/07-bug-reporting.md) has the report template.

## 7. Where things live

In short: the repo has plenty of docs, but some are partly out of date. This handbook is the current picture; when they disagree, check the code, then ask.

| Document | What it is | Status |
|---|---|---|
| `README.md` | Short entry point and the JS/TS quality gate | Current |
| `AGENTS.md` | Working rules, model routing, branch and release notes | Current (fixed 2026-12-21, PR #233) |
| `ONBOARDING.md` | Long walkthrough for a new laptop | Current for setup, secrets and releases (fixed 2026-12-21, PR #233: Supabase, `deploy-backend.sh`/`promote-backend.sh`, `.env` lines to create since `backend/.env.example` is gone). Some background sections are older; trust dates |
| `RUNBOOK.md` | Production operations: release, rollback, OTA, secrets, monitoring | Current (fixed 2026-12-21, PR #233) |
| `HANDOFF.md` | Current state and dated progress board | The Progress board at the top is the live state; "Now" and "Next" point to it. Older dated entries still say `prod-hardening` and Neon: that is history |
| `docs/runbooks/` | Per-topic runbooks. `staging.md` is the staging guide; others cover ERP relay, ERP catalog sync, outlet go-live, brand builds, browser POS support and the CI mirror; the ERP stand-in demo runbook and checklist are 2 Nov demo history | Current (fixed 2026-12-21, PR #233). Never rerun the stand-in demo against production |
| `docs/plans/` | Dated design and plan documents | Historical record, not instructions |
| `docs/qa/` | Dated test reports and load-test notes | Historical record |
| `AUDIT_REPORT.md` and `docs/AUDIT_COVERAGE_TRACKER.md` | Audit findings A01–A44 and their status | A backlog. The eight P0 rows, A37 and A39 were brought up to date on 2026-12-21; other rows may lag, so read the tracker's top note and the newest `HANDOFF.md` entries. `docs/audits/2026-10-20-pre-reaudit-status.md` is a dated snapshot |

Old names you will meet: the deploy branch was `prod-hardening` (now `main`); the repo used to sit under a personal GitHub account (now `mandalikaitdeveloper/mandalika-pos`; old links redirect); the database was Neon (now Supabase).

**Keeping this handbook current.**

- Each part has one owner: Part 0 the SA; Part 1 QA & Security; Part 2 Backend & Architect; Part 3 Frontend & UI/UX. While the SA also covers a role, the SA owns that part.
- When your work changes what a part says (a new environment, a new flow, a changed rule), update that part in the same pull request.
- Every change raises Rev. by one and adds a row to the part's change log (`99-change-log.md`).
- The "Sumber kode" field names the commit the part was checked against. Re-check facts against the code before you raise a revision.
- This handbook lives in the repo (`docs/handbook/`). Keep secrets and weakness detail out of it.
