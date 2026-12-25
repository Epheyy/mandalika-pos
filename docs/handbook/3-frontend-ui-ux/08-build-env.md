# 8. Build-time environment, the build guard, STAGING and brand builds

In short: both apps decide their environment when they are built, from `VITE_*` variables. Production is the default. A guard in the Vite config stops a build that mixes staging and production addresses. A staging build shows a red STAGING label. The brand (Mandalika, Flamboyan, Performance Perfume) is also chosen at build time.

## 8.1 The variables

Vite bakes `VITE_*` values into the bundle at build time. They are public: they end up in files that anyone can download. Never put a secret in one.

| Variable | Read in | Values and default | Meaning |
|---|---|---|---|
| `VITE_API_URL` | `apps/pos/src/api.ts`, `apps/backoffice/src/api.ts` | A server address. Default `http://localhost:8080` | Which server the app talks to |
| `VITE_APP_ENV` | `apps/*/src/appEnv.ts`, `vite.config.ts`, `capacitor.config.ts` | `production` (default) or `staging`. Anything else fails the build | Which deployment this build is |
| `VITE_BACKOFFICE_URL` | `apps/pos/src/appEnv.ts` | A Backoffice address. Default `https://mandalika-pos.pages.dev` | Where the cashier menu's "Back Office" link goes |
| `VITE_BRAND` | `apps/pos/src/brand/index.ts`, `apps/backoffice/src/lib/brand.ts` | `mandalika` (default), `flamboyan`, `performance` | The brand name, logo and (POS only) the brand colour |
| `posAppEnv` | `apps/pos/android/app/build.gradle` (Gradle property, not Vite) | `production` or `staging` | Picks the Android application id and label |

Only `VITE_API_URL` and `VITE_BRAND` are needed for most local work. The POS `vite-env.d.ts` declares `VITE_BRAND`, `VITE_APP_ENV` and `VITE_BACKOFFICE_URL`; the Backoffice one declares only `VITE_APP_ENV`. `VITE_API_URL` is declared in neither.

## 8.2 The build guard

`scripts/ci/app_env_guard.mjs` is called from `apps/pos/vite.config.ts` and `apps/backoffice/vite.config.ts`, and only when the command is `build` (not `dev`). It protects against the two expensive mistakes: a staging app that talks to production, and a production app that talks to staging.

| Build | Rule | Failing message (shortened) |
|---|---|---|
| Any | `VITE_APP_ENV` must be empty, `production` or `staging` | "must be production or staging" |
| Staging | `VITE_API_URL` must be set | "needs VITE_API_URL set to the staging server" |
| Staging | The server host must not contain the production mark `mandalika-pos-538849926142` | "must not use the production server address" |
| Staging | The server host must contain `mandalika-pos-staging` | "needs the mandalika-pos-staging server address" |
| Staging POS only | `VITE_BACKOFFICE_URL` must be set and its host must contain `staging` | "must link to a staging Backoffice address" |
| Production | The server host must not contain `staging` | "a build with a staging server address must set VITE_APP_ENV=staging" |
| Production | If `VITE_BACKOFFICE_URL` is set, it must be the production host `mandalika-pos.pages.dev` | "must link to the production Backoffice" |

The staging Backoffice build does not check `VITE_BACKOFFICE_URL` (only the POS needs it). The Android side repeats the check in `capacitorSettings()` (called by `capacitor.config.ts` during `cap sync`) and the APK workflow verifies the package id, the label and the bundled OTA address after the build.

For a real production build always set `VITE_API_URL` explicitly. (The APK workflow input and the Cloudflare variables do.) The guard tests are `scripts/ci/app_env_guard.test.mjs`, run by `corepack pnpm quality`.

Why this matters: the live POS tablets and the live Backoffice use production data. The staging deployment shares the staging ERP, so a wrong address would also push test traffic where it must not go.

## 8.3 The STAGING marker

On a staging build `installStagingMarker()` (called in both `main.tsx` files: first thing in the POS, right after `applyMaterial` in the Backoffice):

- adds a fixed red "STAGING" label at the top centre of the page (`pointer-events: none`, `aria-hidden`), and
- prefixes the page title with `STAGING · `.

It is idempotent and does nothing in production. After any staging deployment check three things: the title starts with `STAGING · `, the label is visible, and a wrong sign-in from the page is answered by the staging server (401), not by production. The tablets show the staging app by its label "Mandalika POS Staging" because the application id is different, so it appears as a separate app on the tablet.

## 8.4 Procedure: build for staging or production

These builds are for checking a build, or for a release that the SA has approved. Releases themselves are done by the scripts and workflows in chapter 13, not by hand.

### Backoffice

Production (the address is set explicitly):

```bash
VITE_API_URL=https://mandalika-pos-538849926142.asia-southeast2.run.app \
  corepack pnpm --filter @mandalika/backoffice build
```

Staging:

```bash
VITE_APP_ENV=staging \
VITE_API_URL=https://mandalika-pos-staging-538849926142.asia-southeast2.run.app \
  corepack pnpm --filter @mandalika/backoffice build
```

### POS web layer

Production:

```bash
VITE_API_URL=https://mandalika-pos-538849926142.asia-southeast2.run.app \
  corepack pnpm --filter @mandalika/pos build
```

Staging (the Backoffice address is required here):

```bash
VITE_APP_ENV=staging \
VITE_API_URL=https://mandalika-pos-staging-538849926142.asia-southeast2.run.app \
VITE_BACKOFFICE_URL=https://staging.mandalika-pos.pages.dev \
  corepack pnpm --filter @mandalika/pos build
```

On PowerShell, set the variables first (`$env:VITE_APP_ENV='staging'`) and run the command on its own line. Unset them afterwards, so a later production build does not inherit staging values.

Expected results:

- A mixed set (for example `VITE_APP_ENV=staging` with the production address) fails with `app environment check failed: ...`. That is the guard doing its job. Fix the variables, do not edit the guard.
- The output is `dist/` in each app. Both apps run `tsc -b` before `vite build`, so a type error also fails the build.

### Android app

Never build a release APK on a laptop. The release APK is built by GitHub Actions (`android-release.yml`), signed with the project keystore from the GitHub environment `android-signing`. Inputs: `api_url`, `app_env`, `backoffice_url` (staging only) and `release_type`. The workflow refuses an `app_env` that does not match the `api_url`, refuses a production app from the `staging` branch, and verifies the package id, label, bundled config and signature. Chapter 13, section 13.5 has the steps.

## 8.5 Where the environment is set outside the repository

| Place | Production | Staging |
|---|---|---|
| Backoffice on Cloudflare Pages (project `mandalika-pos`) | Production branch `main`. Production variables are set in the Pages dashboard (their values were not checked for this revision) | Preview builds for the `staging` branch only. Preview variables `VITE_API_URL` (staging server) and `VITE_APP_ENV=staging`. They apply to every preview branch, so keep the list to `staging` |
| Browser POS on Cloudflare Pages | None documented (the Android app is production; the browser POS is for dev and QA) | Project `mandalika-kasir-staging`, production branch `staging`, variables `VITE_API_URL`, `VITE_APP_ENV=staging`, `VITE_BACKOFFICE_URL` |
| Tablets | App `com.mandalika.pos` | App `com.mandalika.pos.staging` |

The Cloudflare build settings live in the Cloudflare dashboard and are not in the repository. A merge into `staging` builds both staging sites unless the head commit carries the marker `[CF-Pages-Skip]`. A push to `main` builds the production Backoffice the same way. Use `[CF-Pages-Skip] [skip ci]` on commits that must not deploy (docs-only commits, release markers).

## 8.6 Brand builds

The POS is one template for three brands. The brand is chosen at build time with `VITE_BRAND` (decision D-29 in the UX direction plan). The full runbook is `docs/runbooks/brand-builds.md`.

| Brand | POS brand colour | Pressed | Skin overrides |
|---|---|---|---|
| `mandalika` (default) | `#b07d18` | `#8f6412` | None |
| `flamboyan` | `#9b59b6` | 15 percent darker | `promo` becomes blue (`#1d4ed8`) and `info` becomes slate (`#475569`), because purple would collide with the promo colour |
| `performance` | `#a93226` | 15 percent darker | Solid danger surfaces use the darkest ink, because red would collide with the danger colour |

```bash
corepack pnpm --filter @mandalika/pos build                          # Mandalika (default)
VITE_BRAND=flamboyan corepack pnpm --filter @mandalika/pos build     # Flamboyan
VITE_BRAND=performance corepack pnpm --filter @mandalika/pos build   # Performance Perfume
```

What the brand changes:

- POS: `applyBrand()` runs in `main.tsx` before the first render and sets `--color-brand`, `--color-brand-pressed` and the overrides on `<html>`. The brand also picks the logo, the display name and the fallback receipt header (used only when the pulled settings have none). The registry is `apps/pos/src/brand/brands.ts`.
- Backoffice: only the name, tagline and logo change (`apps/backoffice/src/lib/brand.ts`). The palette and font are the same for every brand (chapter 9).

Colour rules in the POS: the brand colour is only for the next action and the logo. Semantic colours (ok, warn, danger, info, promo, reward) never stand in for the brand, and the brand never stands in for a state. New solid danger fills must use `bg-danger-solid`, never `bg-danger` or a raw red.

Business differences (pricing, promo types, tax, rounding, loyalty, receipt layout) stay in the backend settings of each deployment, one deployment per brand. Do not write `if (brand.id === ...)` in POS code. If something cannot be a setting, make it a new setting.

Known gaps (from the runbook and the code):

- `VITE_BRAND` is not an input of the APK workflow. An APK is built for the default brand today.
- An unknown or mistyped brand value only logs one warning and falls back to Mandalika, so a typo ships the wrong skin.
- Per-brand OTA is not implemented. The owner decided (2026-10-27) that a second brand ships as a separate app id with its own deployment. Do not run `make ota-release` for a non-default brand.
- `index.html` still says "Mandalika POS", and with a feature flag off some screens still show loyalty points.
- Feature flags (`loyalty`, `requisitions`, `giveaway`, `customerProfile`) in the brand registry change only what the cashier sees. A hidden feature still exists on the server. All four are read in the POS code at this revision (`giveaway` and `customerProfile` in `CashierScreen.tsx`), although `docs/runbooks/brand-builds.md` still says those two are not wired.
