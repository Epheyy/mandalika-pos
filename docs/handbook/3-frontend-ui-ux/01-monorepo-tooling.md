# 1. Monorepo, tooling and commands

In short: one pnpm workspace holds two apps and five packages. Everything is TypeScript and React 19, built with Vite and styled with Tailwind v4. One rule can break production silently: any `package.json` change must ship with an updated `pnpm-lock.yaml`. This chapter also gives the steps to run both apps on your machine.

## 1.1 What is in the workspace

`pnpm-workspace.yaml` lists `apps/*` and `packages/*`.

| Path | Package name | What it is |
|---|---|---|
| `apps/pos` | `@mandalika/pos` | The cashier app. Runs in the Android tablet shell (Capacitor) and in a browser (dev and QA only) |
| `apps/backoffice` | `@mandalika/backoffice` | The management web app: reports, products, stock, users, settings |
| `packages/api` | `@mandalika/api` | The typed API client, generated types from the OpenAPI file |
| `packages/types` | `@mandalika/types` | Small shared types and pure helpers (phone, payment method, WhatsApp receipt text) |
| `packages/sync` | `@mandalika/sync` | The offline core of the POS: outbox, journal, sync engine, snapshot |
| `packages/printer` | `@mandalika/printer` | ESC/POS receipt building and Bluetooth transports |
| `packages/ui-tokens` | none (plain CSS) | Shared design tokens and surface materials. It has no `package.json` on purpose, so it never changes the lockfile |

The Go backend is in `backend/` and is covered in Part 2. The server contract is `backend/api/openapi.yaml`.

## 1.2 Versions

| Tool | Version | Where it is fixed |
|---|---|---|
| Node.js | 22 (LTS) | CI workflows. There is no `.nvmrc` and no `engines` field |
| pnpm | 9.15.0 | `packageManager` in the root `package.json`, and `corepack prepare` in every workflow that installs Node packages |
| TypeScript | ~5.9.3 | root and each package |
| React | ^19.2.4 | both apps |
| Vite | ^8.1.7 | both apps |
| Tailwind CSS | ^4.2.2 (`@tailwindcss/vite`) | both apps |
| Vitest | 4.1.12 | both apps and `packages/printer`, `packages/sync` |
| Playwright | 1.63.0 (Chromium only) | root dev dependency |
| Capacitor | 8.5.3 (core, android, ios, cli); `@capacitor/app` is 8.1.0 | `apps/pos` |
| Capgo updater | ^8 (`@capgo/capacitor-updater`) | `apps/pos` |

Use pnpm through corepack, never a global install:

```bash
corepack enable
corepack prepare pnpm@9.15.0 --activate
```

If `corepack enable` fails with a permission error on Windows, skip it and put `corepack` in front of every pnpm command, as this chapter does.

Note on the lockfile version: `ONBOARDING.md` says the lockfile was last written by pnpm 10.11.1. Both 9.15.0 and 10.11.1 write `lockfileVersion: '9.0'`, so they interoperate. CI uses 9.15.0. Use 9.15.0 too.

## 1.3 Commands

Run these from the repository root.

| Command | What it does |
|---|---|
| `corepack pnpm install` | Install all workspace dependencies |
| `corepack pnpm dev:pos` | Start the POS dev server on port 5173 |
| `corepack pnpm dev:backoffice` | Start the Backoffice dev server on port 5174 |
| `corepack pnpm lint` | ESLint over the repo (typescript-eslint, react-hooks, react-refresh) |
| `corepack pnpm build` | Build every package that has a build script |
| `corepack pnpm quality` | The full JS/TS gate: dependency consumer tests, the build-guard tests, unit tests, type checks (including test code and browser tests), builds and the API drift check |
| `corepack pnpm quality:ci` | What CI runs: vendor check, frozen install, then `quality` |
| `corepack pnpm test:ci` | Vitest for pos, backoffice, sync and printer |
| `corepack pnpm typecheck:ci` | `tsc` for both apps and four packages (sync, printer, api, types), then test code and browser tests |
| `corepack pnpm gen:check` | Regenerates `packages/api/src/schema.d.ts` from OpenAPI and fails if the file differs |
| `corepack pnpm --filter @mandalika/api gen` | Regenerates the types (run this after a contract change) |
| `corepack pnpm browser:install` | Installs the Playwright Chromium build |
| `corepack pnpm browser:ci` | The Chromium browser gate (chapter 12) |
| `corepack pnpm doctor` | Runs react-doctor (advisory, chapter 12) |

There is no Prettier or Stylelint configuration. ESLint is the only formatter-like check. Match the surrounding code.

## 1.4 The lockfile rule

If you add, remove or bump any dependency in any `package.json`, regenerate and commit the lockfile in the same change:

```bash
corepack pnpm install --lockfile-only
```

Why it matters: Cloudflare Pages builds the Backoffice with a frozen lockfile. A `package.json` that disagrees with `pnpm-lock.yaml` fails the Pages build with `ERR_PNPM_OUTDATED_LOCKFILE`. The backend pipeline is separate and stays green, so the failure is easy to miss. After any dependency change, open the Cloudflare Pages dashboard (or ask the SA) and confirm the build went green.

Two related files you may meet:

- `pnpm.overrides` in the root `package.json` pins transitive packages for security reasons. Do not edit them without the SA.
- `vendor/sheetjs/xlsx-0.20.3.tgz` is the spreadsheet library the Backoffice installs from a local file. `scripts/ci/dependency_vendor.py` verifies it in CI.

## 1.5 Run both apps locally

You need Git, Node 22, corepack with pnpm 9.15.0, Docker Desktop (for local Postgres and Redis) and Go 1.26 (for the backend). [Part 2, chapter 2](../2-backend-architecture/02-repo-and-local-dev.md) has the full backend setup. This is the short path.

### Against a local backend (the normal way)

1. Clone the repository and check out `main`. Avoid a folder path with spaces: Android builds and shell quoting both suffer.
2. Install dependencies:

   ```bash
   corepack pnpm install
   ```

3. Start Postgres and Redis. The compose file maps Postgres to port 5433, not 5432:

   ```bash
   cd backend
   docker compose up -d
   ```

4. Give the backend its settings in `backend/.env` (gitignored; never commit it). You need at least:
   - `SEED_ADMIN_PASSWORD`: pick any local password. The seed command refuses to run without it.
   - `DATABASE_URL`: the local database on port 5433 (the built-in default points at 5432).
   - `CORS_ORIGINS`: the browser origins the server accepts. The built-in default is only `http://localhost:5173`, so add the Backoffice port: `http://localhost:5173,http://localhost:5174`.

   Note: `backend/.env.example` is not in the repository. `ONBOARDING.md` (fixed 2026-12-21, PR #233) now lists the `.env` lines to create. Ask the SA for the current variable list if you are unsure.
5. Seed and start the backend (migrations run automatically at boot):

   ```bash
   cd backend
   go run ./cmd/seed
   go run ./cmd/server
   ```

   The server listens on port 8080. Check `http://localhost:8080/healthz`.
6. In two more terminals, from the repository root:

   ```bash
   corepack pnpm dev:pos
   corepack pnpm dev:backoffice
   ```

7. Open `http://localhost:5173` (POS) and `http://localhost:5174` (Backoffice). Sign in with the seeded admin account.

Both apps default to `http://localhost:8080` when `VITE_API_URL` is unset. You need no frontend `.env` file for local work.

Things to know in dev:

- The build guard (chapter 8) runs only on `vite build`, not on `vite dev`.
- The browser POS takes a lock so only one tab can run it per browser profile. A second tab shows "POS sudah terbuka di tab lain".
- Staging data and local data are separate. Never point a local app at production.

### Against the staging backend

Staging's server only accepts browser requests from the two staging web sites and the staging app's own origin. According to the staging plan the list is the staging Backoffice, the staging browser POS and `https://localhost` (the Capacitor origin). A dev server on `http://localhost:5173` or `:5174` is therefore refused by the browser (a CORS error). This is by design. (The live value of the list was not re-checked for this revision.)

Use one of these instead:

- Test on the deployed staging sites: the staging Backoffice preview at `staging.mandalika-pos.pages.dev` and the staging browser POS (`mandalika-kasir-staging`). Ask the SA for a staging account with the least role you need.
- Build a staging bundle locally only to check a build, not to run it against staging from `localhost` (chapter 8, section 8.4).
- Do not ask for a local dev origin to be added to staging's CORS list: it cannot work. Staging runs with `ENV=production` (`docs/runbooks/staging.md`), and in that mode the server's boot checks (`backend/internal/config/config.go`) reject any CORS origin that contains `localhost` or starts with `http://`, except the Capacitor origins `https://localhost` and `capacitor://localhost`. The staging server would refuse to start.

The staging address is `https://mandalika-pos-staging-538849926142.asia-southeast2.run.app`. Never type production's address into a staging task or the reverse.

## 1.6 Folder map for a first day

| You want to change | Start in |
|---|---|
| A cashier screen | `apps/pos/src/cashier/` |
| What the POS does offline | `packages/sync/src/` |
| A receipt | `packages/printer/src/receipt/` |
| A Backoffice screen | `apps/backoffice/src/screens/` |
| The Backoffice menu and URLs | `apps/backoffice/src/lib/router/routes.ts` |
| A shared Backoffice component | `apps/backoffice/src/ui/` |
| Colours, radii, type scale | `packages/ui-tokens/tokens.css` and, for the Backoffice, `apps/backoffice/src/erp.css` |
| An API field | `backend/api/openapi.yaml`, then regenerate `packages/api/src/schema.d.ts` |
| A build or release script | `scripts/` |
| Browser tests | `tests/browser/` |
