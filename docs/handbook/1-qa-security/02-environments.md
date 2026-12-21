# 2. Environments for testing

**In short:** you test on staging. Production is off limits. Staging is a full second copy of the system
(own server, own database, own Redis, own bucket) with one important exception: it shares the same ERP, and
the same ERP key, as production. Staging data is a copy of production test data, with customer phone
numbers unmasked.

## 2.1 The three environments

| | Production | Staging | Local |
|---|---|---|---|
| Purpose | The live system (pre-launch, test data only) | Where all QA and security testing happens | Developer machine; for code-level checks |
| Git branch | `main` | `staging` | any |
| Server | Cloud Run `mandalika-pos`, project `mandalika-pos`, region `asia-southeast2` | Cloud Run `mandalika-pos-staging`, same project and region, 0 to 2 instances | `go run ./cmd/server` on port 8080 |
| Server address | `https://mandalika-pos-538849926142.asia-southeast2.run.app` | `https://mandalika-pos-staging-538849926142.asia-southeast2.run.app` | `http://localhost:8080` |
| Database | Supabase Postgres (production since 2026-11-20; Neon is history) | Own Supabase project, secret `DATABASE_URL_STAGING`; Data API off | Docker Postgres 16 on port 5433 |
| Redis | Own instance | Own instance, secret `REDIS_URL_STAGING` | Docker Redis 7 on port 6379 |
| Backoffice | `mandalika-pos.pages.dev` (Cloudflare Pages, deploys on push to `main`) | `staging.mandalika-pos.pages.dev` (preview build of branch `staging`) | `http://localhost:5174` |
| Browser POS | not a product surface | `mandalika-kasir-staging.pages.dev` (Cloudflare Pages) | `http://localhost:5173` |
| Android app | `com.mandalika.pos`, "Mandalika POS" | `com.mandalika.pos.staging`, "Mandalika POS Staging" (installs next to the live app) | emulator or debug build |
| OTA bucket | `gs://mandalika-pos-ota` | `gs://mandalika-pos-ota-staging` | none |
| Scheduler jobs | ERP catalog pull every 15 min, full pull daily, ERP relay every 2 min (per the ERP runbooks; not verified live) | `erp-catalog-pull-incremental-staging` and `erp-relay-staging` only | none |
| ERP | the shared staging ERP | the same staging ERP and the same key; relay ON | stub or off |
| QA may test here | **No** | **Yes** | For code-level checks, with the SA's agreement |

Sources: `docs/runbooks/staging.md`, `RUNBOOK.md`, `docs/plans/2026-12-20-staging-plan.md`.

Production runs on Supabase, not Neon. The repo docs were fixed on 2026-12-21 (PR #233). Older dated `HANDOFF.md`
entries and plans still say Neon: that is history. A few code comments still mention Neon ([Part 2, 13.7](../2-backend-architecture/13-known-limits.md)).

## 2.2 Why the staging ERP matters

Staging sends **real stock documents** to the shared staging ERP, with the same key as production. That has
two effects you must keep in mind:

1. Your test sales, refunds, voids and stock documents on staging end up in the staging ERP. ERP stock and
   reports mix production test data and staging test data. The owner accepted this.
2. The ERP team knows to expect test traffic from us. That covers traffic our staging server sends through
   the relay. It does **not** cover attacking the ERP host directly. That host belongs to another team.

The relay sends at most 50 documents per run and runs every 2 minutes (`docs/runbooks/erp-relay.md`). A
load test on staging therefore does not reach the ERP at the speed you generate traffic. Documents queue in
the `erp_outbox` table and flow slowly. The Backoffice "Integrasi ERP" screen shows them.

Outlet push from the POS to the ERP is **off** on staging (`ERP_OUTLET_PUSH_ENABLED=false`). Do not ask to
turn it on without the SA.

## 2.3 What staging holds

Staging was filled with a copy of the production `public` schema and then neutralised
(`scripts/staging/copy-prod-to-staging.sh`, `neutralise` step). The neutralise step:

- empties the OTA release table, so production bundles never reach staging apps;
- empties refresh tokens, so nobody stays signed in from production;
- deletes undelivered ERP outbox rows (pending, held, sending, dead); delivered and replayed rows stay;
- inserts the device code `STA`, so staging receipt numbers start at `STB`;
- adds 90,000 to the document sequences (sale document, transfer, adjustment and others), so staging
  document numbers stay apart from production ones;
- empties receipt links, test prints and error logs;
- closes open documents.

At copy time the data was small: 15 orders, 212 products, 3 shifts and 28 outlets (the copy counts recorded
in `HANDOFF.md`, 2026-12-21). Expect to create your own data.

**Personal data.** The copy holds customer names and phone numbers, **unmasked**, by owner decision. So:

- never export customer lists off staging (no Pelanggan CSV export, no screenshots of the full list);
- blur customer names and phone numbers in every screenshot and bug report;
- create new test customers with made-up names and numbers. Use obviously fake numbers.

**Delivered ERP rows were copied too.** Delivered and replayed outbox rows kept their production document
IDs. Pressing "Kirim ulang" (resend) on a row that is older than the copy date may re-send a production
document to the ERP. This is inferred from the neutralise script, not tested. Until the SA confirms
otherwise, do not resend any outbox row created before the copy date.

## 2.4 Staging protections and how to tell you are on staging

- The page title of the Backoffice and the browser POS starts with `STAGING · `, and a STAGING label sits at
  the top of the page. If you do not see them, stop: you may be on production.
- A staging build that is given the production server address fails to build, by design. A wrong variable
  shows up as a failed build, not as a staging screen talking to production. The check is in
  `scripts/ci/app_env_guard.mjs`.
- The server refuses to boot with unsafe settings when `ENV=production`, and staging sets `ENV=production`
  on purpose so those boot checks run. It sets `APP_ENV=staging` to mark itself (`backend/internal/config/`).
- Staging uses its own runtime account, which reads only the `*_STAGING` secrets plus three shared ones
  (see 2.5).
- The staging APK has its own application ID and name, so it installs next to the live app and cannot
  overwrite it.
- A wrong sign-in from the staging page must return 401 from the staging server. That is the quick proof the
  page talks to staging.

## 2.5 Shared resources and cross-environment effects

Staging shares some things with production. Know them before you run anything heavy.

| Shared resource | Effect |
|---|---|
| GCP project `mandalika-pos` | Staging and production run in one project, so they share one billing account. Heavy staging load costs real money and counts against the same quotas. (Cost cap: staging has at most 2 instances, which limits compute cost.) |
| `SENTRY_DSN` | Staging reports errors to the same Sentry project as production, tagged `SENTRY_ENVIRONMENT=staging`. Staging errors count against the same event quota. |
| `CLOUDINARY_API_SECRET` | Staging uses the same Cloudinary account. Image uploads and receipt-logo fetches count against one quota. |
| ERP key and ERP host | Same key, same ERP (see 2.2). |
| Supabase free plan, Redis free instance | Staging has its own, but they are free tier. Quota limits are not verified. A free Supabase project pauses after some idle days (7, not verified); the 15-minute catalog pull job keeps it awake. |
| Cloud Scheduler | Free for 3 jobs per billing account, then billed (`docs/plans/2026-12-20-staging-plan.md`). |

Rules that follow:

- Do not run load or security tests without telling the SA first, and agree the size and time window.
- Watch Sentry and the Cloud Run logs while you run. If you see production affected, stop and tell the SA.

## 2.6 Known limits of staging

- **The browser POS skips the native journal and printing.** The durable outbox journal, native printing and
  the OTA updater exist only in the Android app. Anything about durability after a crash, printing or
  updates needs the staging APK.
- **As of 2026-12-21 the staging OTA bundle is not published, and no test tablet has the staging APK.**
  Cases that need them are marked BLOCKED in chapter 5. The SA builds the staging APK on request
  (chapter 4).
- Staging scales to zero. The first request after idle can be slow (a cold start). A first request that
  fails right after a long idle period may also be a stale pooled database connection (not verified on
  the current database). Retry once before filing a bug, and say in the report that you retried.
- Document sequences on staging were moved for 2026 and 2027 only. Staging data should be refreshed after
  2027 (`docs/runbooks/staging.md`).
- Staging is a refreshed copy. When the SA refreshes it, your accounts, tablets and test data go away.
  Tablets must be at 0 pending first (the SA will warn you).

## 2.7 Rules for changing staging

| You want to | Who does it |
|---|---|
| Create sales, refunds, voids, stock documents, customers, promotions through the apps | You. This is the test. |
| Change Pengaturan (settings) that affect everyone on staging | Tell the SA first. Put the setting back when you are done. |
| Run SQL against the staging database, change environment variables, secrets, Scheduler jobs or Cloud Run settings | The SA, after you ask. |
| Deploy a backend revision, publish an OTA bundle, build the staging APK | The SA (or the backend dev with the SA's go-ahead). |
| Refresh staging data from production | The SA. |
