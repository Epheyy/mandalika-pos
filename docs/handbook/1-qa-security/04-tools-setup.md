# 4. Tools and setup

**In short:** most testing uses the staging Backoffice and the staging browser POS. Anything that touches
durability, printing or updates needs the staging Android app on a tablet. API checks use `curl` or a small
script against the staging server. The local stack is for code-level checks only.

## 4.1 What you need

| Tool | Used for |
|---|---|
| A browser (Chromium family) | Staging Backoffice and browser POS. Keep DevTools open on the Network tab. |
| A test Android tablet with USB debugging | The staging APK, offline tests, printing, OTA. |
| `adb` (Android platform tools) | Install the APK, forward the WebView debug port, read logs. |
| `curl` and `jq` | API calls against staging. |
| Node 20 or newer | The smoke scripts in `scripts/smoke/`. |
| Git and a clone of the public repo | Read the code and the test files; run local tests. |
| Docker, Go, Node 22 with pnpm 9.15.0 | Only for the local stack and the local test suites. |

You do not need cloud console access. Anything that needs the cloud console (logs, revisions, Scheduler,
Secret Manager) is a request to the SA.

## 4.2 Addresses and what to open

| Surface | Address |
|---|---|
| Staging Backoffice | `https://staging.mandalika-pos.pages.dev` |
| Staging browser POS | `https://mandalika-kasir-staging.pages.dev` |
| Staging API base | `https://mandalika-pos-staging-538849926142.asia-southeast2.run.app/api/v1` |
| Health | `<staging server>/readyz` (process up, no dependencies) and `<staging server>/livez` (deep: database down answers 503; Redis down answers 200 with status "degraded") |

On Cloud Run use `/livez`. `/healthz` is reserved by Google and answers 404.

Before every session, confirm the page title starts with `STAGING · ` and the STAGING label shows
(chapter 2.4).

## 4.3 Staging Backoffice

Sign in with your account. Useful screens (sidebar sections in brackets):

| Screen | Where | You use it to |
|---|---|---|
| "Ringkasan" | Penjualan | Totals for a day; compare with the sales you made |
| "Laporan" | Penjualan | Tabs: "Transaksi", "Unduh data", "Shift", "Hadiah Promo", "Kode Diskon", "Refund", "Bundle", "Pembatalan", "Performa Sales", "Jam Ramai", "Bandingkan Periode", "Pencapaian Mingguan", "Stok Minus" |
| "Pelanggan", "Promosi" | Pelanggan | Customers and promotions |
| "Produk" | Produk & Stok | Products, categories, bundles |
| "Inventori" | Produk & Stok | Tabs: "Stok Produk", "Transfer", "Stok Masuk/Keluar", "Barang Masuk", "Bahan", "Opname" |
| "Persetujuan Stok" | Produk & Stok | Approvals queue |
| "Permintaan Barang", "Retur ke Gudang" | Produk & Stok | Stock requests and store returns |
| "Pengguna", "Tim Sales", "Tinjauan Sinkron", "Pengaturan" | Operasional | Users, sales staff, sync review, settings |
| "Integrasi ERP", "Log Kesalahan", "Log Pencarian Outlet Lain", "Riwayat Login" | Sistem | ERP outbox, error log, cross-outlet lookup log, login history |

You see only the screens your permissions allow. A deep link to a screen you cannot use shows "Akses tidak
diizinkan".

## 4.4 Staging browser POS

Open the browser POS address, sign in as a cashier. Use it for fast sale, payment, promotion, bundle,
customer and refund checks. Limits:

- No native journal: it cannot prove that a queued sale survives a crash or a restart.
- No native printing.
- No OTA updater.

For those, use the staging APK.

## 4.5 Staging Android app

The staging app is "Mandalika POS Staging" (`com.mandalika.pos.staging`). It installs next to the live app
and talks only to staging.

Build (by the SA, because the build workflow is a manual dispatch from origin):

```bash
gh workflow run android-release.yml --ref staging -f app_env=staging -f api_url=<staging server address>
```

The workflow needs the quality, database, backend and browser gates to pass first. It produces an APK and a
`release-manifest.json` (commit, run id, release type, app environment, application ID, server address,
version, APK checksum). Check the manifest says `staging`.

**Install rules for tablets (`RUNBOOK.md`, "Tablet upgrade rules"):**

1. Confirm 0 pending sales in the outbox first.
2. Install over the existing app: `adb install -r <apk>`. Never uninstall and never clear app data while
   items are pending: the queue lives in the app's storage.
3. Confirm the session and queue survive, sign in, and sell one test sale.

Install the staging app on the test tablet before you start. As of 2026-12-21 this has not been done yet.

## 4.6 Inspecting the app on the tablet (read only)

On a test build (`release_type=test`, which keeps debug settings) the POS WebView can be inspected. With USB
debugging on and the staging app open:

```bash
adb devices
adb shell "cat /proc/net/unix" | grep webview_devtools_remote
adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>
node scripts/smoke/cdp.mjs "document.title"
```

`cdp.mjs` runs one JavaScript expression in the POS page and prints the result. Use it to read state
(for example the outbox key `mandalika.pos.outbox` in local storage), never to change data. Never type or
read credentials this way.

Use `adb logcat` for native messages. Turn the tablet's Wi-Fi off and on with the quick settings, or use
airplane mode, for offline tests.

## 4.7 Calling the API on staging

Read the base address from section 4.2. Sign in once, keep the token in a shell variable, and never echo it
or paste it into a report.

```bash
BASE="https://mandalika-pos-staging-538849926142.asia-southeast2.run.app/api/v1"
QA_EMAIL="<your staging email>"
read -r -s -p "Staging password: " QA_PW; echo
ACCESS="$(curl -s -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
  -d "$(jq -n --arg e "$QA_EMAIL" --arg p "$QA_PW" '{email:$e,password:$p}')" | jq -r '.data.access // .access')"
unset QA_PW
curl -s "$BASE/auth/me" -H "Authorization: Bearer $ACCESS" | jq .
```

Notes:

- Success responses use a `data` wrapper and errors use `{"error": "<message>"}`. Check one response before you
  write assertions.
- Unknown JSON fields are refused with 400 only on a few strict routes (sign-in, users, imports and some
  settings). Most write routes, `POST /orders` included, ignore them silently.
- To act on a specific outlet add `-H "X-Outlet-Id: <outlet id>"`. To make a write idempotent add
  `-H "Idempotency-Key: <uuid>"` where the route supports it.
- An access token lives 15 minutes by default. Refresh with `POST /auth/refresh` and the refresh token, or
  sign in again.
- The sign-in route is rate limited. Reuse one token for a whole script.

## 4.8 Smoke scripts

`scripts/smoke/` holds Node scripts with no dependencies:

| Script | Checks |
|---|---|
| `smoke-auth.mjs` | Sign in, refresh rotation, replay of an old refresh token, sign out, `/livez`, sync pull |
| `smoke-release.mjs` (set `RELEASE2=1`) | Device codes, stock-count lifecycle, shift and outlet guards |
| `smoke-a44.mjs` | An oversold sale, stock goes negative, the exception row, the report, acknowledge, refund |
| `smoke-a39.mjs`, `smoke-a39b.mjs` | CSV import (preview, commit, replay, dedupe), ingredient SKU rules |
| `cdp.mjs` | One expression in the POS WebView |

They read `BASE` and an admin password or token from the environment and write throwaway data that they
clean up (some leave audit rows by design). The README example points at a production-style address: set
`BASE` to the **staging** server and ask the SA for an admin token. Never aim them at production.

## 4.9 Test suites and the local stack

Most QA work runs on staging. Run code-level checks from a clone of the repo; they run on your machine, not on
staging. The full command list and the local stack steps are in [Part 2, chapter 2](../2-backend-architecture/02-repo-and-local-dev.md) (2.4 and 2.5). The ones QA
uses most:

| Suite | Command |
|---|---|
| Full JS/TS gate | `corepack pnpm quality:ci` |
| Chromium browser gate | `corepack pnpm browser:ci` |
| Backend tests | `cd backend && make test` (some tests need Postgres) |
| Secret scan | `python scripts/ci/secret_scan.py` (prints `file:line: rule` only) |

`tests/browser/required-scenarios.json` lists the accepted browser scenarios; skim it before you write a UI
test. Earlier local test records live in `docs/qa/` (role matrix, load test, inventory reports and others);
read the one nearest to what you test.

**Local `.env`.** `backend/.env.example` does not exist in the repository. `ONBOARDING.md` (fixed 2026-12-21,
PR #233) now lists the `.env` lines to create. Create a gitignored `backend/.env` yourself (the server loads it at start).
Set at least a local `SEED_ADMIN_PASSWORD`, a `DATABASE_URL` that uses port 5433 (the code default is 5432,
while `backend/docker-compose.yml` publishes 5433), and add `http://localhost:5174` to `CORS_ORIGINS` for the
local Backoffice (the default allows only `http://localhost:5173`). Local sign-in accounts are yours to
create. Never commit `backend/.env`.
