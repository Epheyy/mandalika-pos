# 6. Backoffice structure

In short: the Backoffice is a single-page React app with a small hand-written hash router. One route table in `apps/backoffice/src/lib/router/routes.ts` drives the sidebar, the breadcrumb, the access check and the lazy loading of each screen. Screens fetch with the typed API client, keep their list state in the URL, and compose a shared kit of components from `src/ui/`.

## 6.1 Who uses it

The Backoffice is for head office and area managers. Only the roles `admin` and `manager` may sign in (`ALLOWED_ROLES` in `src/lib/sessionRefresh.ts`); a cashier account is refused. What a manager sees depends on the permissions their role carries and the outlets they cover. The server enforces every permission. The UI only hides what a user may not use, so a missing check in the UI is a usability bug, but a missing check on the server is a security bug.

## 6.2 Boot and shell

`apps/backoffice/src/main.tsx` renders `AuthProvider > OutletProvider > ToastProvider > ConfirmProvider > App`, after it has:

- applied the surface material and brand attributes to `<html>` (`applyMaterial`),
- installed the STAGING marker on a staging build (`installStagingMarker`),
- installed the stale-chunk reload guard (`installChunkReloadGuard`).

The shell is in `src/shell/`: `Sidebar` (menu with search, `Ctrl+K` or `Cmd+K` focuses it), `Header` (top bar, outlet switcher, user menu), `ScreenHost` (loads the screen), `LoginScreen`, `UserMenu`. `App.tsx` computes the visible routes from the signed-in user and shows one of: the login screen, "Akses tidak diizinkan" (a real screen the user may not open), the redirect to the first visible menu item, or the screen.

## 6.3 Routing

The router is hash-based: `#/<screen>/<tab>?<query>`. For example `#/laporan/refund?dari=2026-11-01&status=open`. Reload, Back and Forward, and a pasted link all land on the same view. The files:

| File | Role |
|---|---|
| `lib/router/hash.ts` | Pure parse and build helpers between a hash string and `{ path, query }` |
| `lib/router/routes.ts` | The single route table, the section list, and the access helpers |
| `lib/router/navigate.ts`, `useRoute.ts`, `Link.tsx` | Moving and reading the location |
| `lib/router/useScreenTabs.ts`, `useRouteTab.ts`, `tabs.ts` | Top-level tabs of a screen, kept in the path |
| `lib/router/useListState.ts` | List state (search text, page, filters) kept in the query string |
| `lib/navGuard.ts`, `lib/useUnsavedChanges.ts` | Leave guards: ask before leaving a screen that has unsaved work |
| `shell/ScreenHost.tsx` | One `lazy()` component per screen, with an error boundary and a retry |

The route table has 17 screens in five sidebar sections:

| Section | Screens (path) |
|---|---|
| Penjualan (Sales) | Ringkasan (`ringkasan`), Laporan (`laporan`) |
| Pelanggan (Customers) | Pelanggan (`pelanggan`), Promosi (`promosi`) |
| Produk & Stok | Produk (`produk`), Inventori (`inventori`), Persetujuan Stok (`persetujuan-stok`), Permintaan Barang (`permintaan-barang`), Retur ke Gudang (`retur-gudang`) |
| Operasional | Pengguna (`pengguna`), Tim Sales (`tim-sales`), Tinjauan Sinkron (`tinjauan-sinkron`), Pengaturan (`pengaturan`) |
| Sistem | Integrasi ERP (`integrasi-erp`), Log Kesalahan (`log-kesalahan`), Log Pencarian Outlet Lain (`log-pencarian-outlet-lain`), Riwayat Login (`riwayat-login`) |

Rules the route table keeps (and `routes.test.ts` checks):

- Each route has a unique id and a unique path. Paths are lowercase Indonesian slugs matching `^[a-z]+(-[a-z]+)*$`.
- Sections appear in a fixed order, and routes in the order of the sidebar.
- Tabs have unique keys and slugs inside one screen. The first tab is what a bare `#/<screen>` shows. A tab can carry its own permission and can be hidden from cashiers.
- "Laporan" is special: a bare `#/laporan` is a chooser ("Pilih laporan"), not a report. A user who may open exactly one report goes straight to it.
- Admin-only screens (Integrasi ERP, Log Kesalahan, Log Pencarian Outlet Lain, and Pengguna in `canSeeNav`) are hidden from everyone else. The server also enforces it.

Screens are loaded lazily, one chunk per screen, so heavy libraries (charts, PDF) stay out of the first bundle. After a deploy, an old tab may ask for a chunk that no longer exists. `lib/chunkReload.ts` reloads the page once to fetch the new `index.html`, guarded so it cannot loop.

## 6.4 Access and scope

| Concept | Where | Notes |
|---|---|---|
| Menu access | `lib/navAccess.ts` (`canSeeNav`) | Admin sees all. A manager needs the screen's permission. Some screens accept more than one (Inventori and Persetujuan Stok: `manage_inventory` or `manage_stock_count`; Retur and Permintaan Barang: `request_stock` or `manage_inventory`; Laporan: `view_reports` or `view_transactions`) |
| Tab access | `canSeeTab` in `routes.ts` | Per-tab permission, and a "hidden from cashier" flag |
| Special rights | `navAccess.ts` helpers (`canVoidAny`, `canEditCatalogue`, `canEditBundles`, `canCheckInReturns`, ...) | Mirror the server's rules to hide buttons. The server re-checks |
| Outlet scope | `src/outlet.tsx` (`OutletProvider`, `useOutlet`), `lib/outletCoverage.ts` | The outlet switcher. `outletId` null means no override: the combined view for an admin or an all-outlets manager, otherwise the user's own outlet |
| The request header | `src/api.ts` | Sends `X-Outlet-Id` from `authStore.outletId` on every call |

Treat the outlet scope as part of the data's identity. Cached lists are keyed by user and outlet, so one user's data never shows for another and a scope switch never shows the old outlet's rows.

## 6.5 Authentication

- `src/auth.tsx` and `src/api.ts` share `authStore`. The access token lives only in memory. The refresh token is kept in browser storage under `mandalika.backoffice.refresh`. A silent refresh keeps the user signed in through the working day and also adopts the refreshed user, so a rights change applies without signing in again.
- Sessions are day-bound. The key `mandalika.backoffice.loginDate` holds the sign-in day, and a refresh token from an earlier calendar day is not honoured. A new day means a new sign-in.
- On a 401 the API client calls `onUnauthorized`, which clears the tokens and the cached lists.
- Private supplement (ask the SA): security notes on token storage.

## 6.6 Data fetching

There is no React Query or SWR. Three patterns are in use:

| Pattern | Use for | Where |
|---|---|---|
| `usePolledQuery(fetcher, deps, intervalMs)` | A list that should stay fresh while the tab is visible. Runs on mount and every 12 seconds by default. Errors are returned, not thrown. A late response from an old fetch is ignored | `src/hooks/usePolledQuery.ts` |
| `useCachedList(cache, opts)` over a `ScopedCache` | A list that is expensive to load in full (the whole catalogue) and shared by several screens. One entry per user and outlet scope, a time to live, explicit invalidation, and the last good data kept on a failed refresh | `src/hooks/useCachedList.ts`, `src/lib/scopedCache.ts`, `src/lib/productCatalogue.ts` |
| An effect that calls `api.*` once | A form, a detail, a settings page. Use an `alive` flag so a late answer cannot set state after the screen has moved on | Most screens |

Writes that change the catalogue or stock are wrapped in `withCatalogueSignal` (`src/api.ts`), which tells the shared product cache to refresh once the write settles, even when it failed (a failed write may have half-applied). If you add a write that changes products, variants, outlet config or stock, add its name to the `CATALOGUE_WRITES` list there.

All server calls go through `@mandalika/api` (chapter 7). Do not call `fetch` directly from a screen.

## 6.7 List state in the URL

Search text, page, page size, filters and the selected period live in the query string through `useListState(SCHEMA)`. A schema entry names the query key and a default, and the type of the default decides how the value is read (number, boolean, string). A value equal to its default is left out of the URL, so links stay short. `src/screens/LoginHistory.tsx` is a compact example to copy: it uses a schema, `usePolledQuery`, `PageHeader`, `DataTable`, `Pagination`, `ExportButton`, `EmptyState` and `MessageStrip`.

Rules that came from past bugs:

- Reset the page to 1 when a filter changes (`useResetPageOnChange`, or `setState({ q, hal: 1 })`).
- If the user is on a page past the end after a filter or data change, redirect to the last page (`lib/pastEndRedirect.ts`).
- Debounce a search box (300 ms is typical) and keep exports disabled until the list and the text in the box agree.

## 6.8 Exports, imports and printing

| Feature | Code |
|---|---|
| CSV and XLSX export | `lib/csvUtils.ts`: `exportToCSV`, `exportToXLSX`, `buildCSV`, `downloadCsvText`, `buildExportName`. The CSV writer protects against formula injection: a text cell that could run as a formula in a spreadsheet gets a leading apostrophe, and real numbers stay numbers. The backend importer strips exactly one such apostrophe, so a round trip is lossless |
| Export button | `ui/ExportButton.tsx`, `ui/ImportExportMenu.tsx` |
| Import | `components/ImportDialog.tsx`, `components/ImportExportBar.tsx`, `lib/importTemplates.ts`. A dry run first, then a confirm. Limits are set by the server (16 MiB, 50,000 rows, 40 columns per file) |
| Printing a sheet | `ui/PrintSheet.tsx` renders into a hidden portal that shows only on print; print rules are at the top of `src/index.css` |
| PDF and image export | `jspdf` and `html-to-image` (chart and receipt snapshots) |

Export file names include the active outlet, so a file never hides which outlet it came from. Customer exports contain personal data: on staging, never export customer lists off the system ([Part 0, house rules](../0-start-here/01-start-here.md)).

## 6.9 Procedure: add a Backoffice screen

Use this checklist. Read chapter 9 and the Backoffice design rules (private supplement, ask the SA) first, and decide the page type before you write any code.

1. **Agree the goal and the page type.** Pick the page type from the Backoffice design rules (private supplement, ask the SA). Write down the screen's name, path, section, icon and the permission that unlocks it.
2. **Server first, if you need data that does not exist.** A new endpoint means a change to `backend/api/openapi.yaml`, a backend change, regenerated types (`corepack pnpm --filter @mandalika/api gen`) and `gen:check`. Part 2 covers the backend side. Generated types need a stronger review (chapter 3, section 3.9).
3. **Add the route.** In `lib/router/routes.ts`:
   - add the id to the `NavId` union,
   - add the tabs, if any, with the `tab(...)` helper (key, slug, label, optional permission),
   - add an entry to `ROUTES` with `id`, `path`, `label`, `section`, `icon` (a Lucide icon), `perm`, `load: () => import('../../screens/<Name>')` and `tabs`. The position in the array is the position in the sidebar.
4. **Add the access rule.** If one permission is enough, `canSeeNav` already handles it through `perm`. If the screen is admin-only or needs several permissions, edit `lib/navAccess.ts` and add cases to `navAccess.test.ts`.
5. **Create the screen** at `src/screens/<Name>.tsx` with a default export. Put sub-components, view helpers and tests in a folder next to it (for example `screens/loginHistory/`). Build it from the kit in `src/ui/` (chapter 10): `PageHeader`, `FilterBar`, `DataTable`, `Pagination`, `EmptyState`, `MessageStrip`, `SaveBar` and the rest. Do not write a one-off version of a component the kit already has.
6. **Keep state in the right place.** List state in the URL (`useListState`), server data through one of the three patterns in section 6.6, unsaved form state guarded by `useUnsavedChanges`.
7. **Words.** Indonesian labels and copy that follow chapter 11 and the Backoffice design rules (private supplement).
8. **Style.** Use Tailwind classes and the tokens. Never hard-code a colour. Use rem breakpoints, not px ones (chapter 10, section 10.2). Add a CSS file next to the screen only for what utilities cannot do.
9. **Tests.** Add colocated unit tests (`*.test.ts` or `*.test.tsx`) for the view logic. `routes.test.ts` already checks id, path and tab uniqueness. Add a browser scenario in `tests/browser/` using `openBackoffice(page)` and `navTo(page, '<navId>')`: sidebar items carry `data-nav-id` and tab buttons carry `data-tab-key`, so label renames never break a scenario. Register its test id in `tests/browser/required-scenarios.json`: the browser gate rejects unregistered ids.
10. **Run the gate** (`corepack pnpm quality`, then `corepack pnpm browser:ci`).
11. **Compare with the mock-up** side by side at the four tested widths (chapter 12, section 12.4) and fix the differences before asking for a release.
12. **Release** (chapter 13). A Backoffice-only change may go straight to `main` with the SA's OK; then `main` is merged back into `staging`.

## 6.10 Folder map of `apps/backoffice/src`

| Folder | Content |
|---|---|
| `screens/` | One file or folder per screen. About 15 top-level screen files plus sub-folders (`approvals`, `customers`, `dashboard`, `inventory`, `ingredients`, `orders`, `products`, `promotions`, `reports`, `settings`, `stockio`, `syncReview`, `transfers`, and others) |
| `ui/` | The shared component kit (about 30 component files), with `kit.test.tsx` and `sharedPieces.test.tsx` |
| `components/` | Larger shared pieces: import dialog, import/export bar, skeleton |
| `hooks/` | `usePolledQuery`, `useCachedList`, `useStockDocumentGuard` |
| `lib/` | Pure helpers: money input, formatting, labels, payment labels, outlet coverage, access rules, caches, router |
| `shell/` | The frame around screens |
| `erp.css`, `index.css` | The blue look (chapter 10) and print rules |
