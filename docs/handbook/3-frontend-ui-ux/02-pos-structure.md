# 2. POS app structure

In short: the POS is a single-page React app with no router. `App.tsx` picks one of a few screens from the sign-in and terminal state, and almost everything else is the cashier screen with sheets on top. The same bundle runs inside an Android shell (production) and in a browser (dev and QA). Nothing in the POS is allowed to block a sale because the network is down.

## 2.1 The product in one paragraph

The POS is an offline-first cashier tool for Android tablets in perfume outlets. The server is the authority for money, stock and loyalty. The tablet shows provisional numbers (for example `apps/pos/src/cashier/pricing.ts` says in its header: display only), records every sale in a durable queue, and sends the queue when it can. Chapter 3 covers the queue. The brand (Mandalika, Flamboyan, Performance Perfume) is chosen when the app is built (chapter 8).

## 2.2 Boot sequence

`apps/pos/src/main.tsx` boots in a fixed order. The order matters because later steps read what earlier steps prepared.

| Step | What happens | Why it is first |
|---|---|---|
| 1 | `installStagingMarker()` | On a staging build, adds the red STAGING label and the title prefix before anything else shows |
| 2 | `applyBrand`, `applyMaterial`, `installKeyboardInset` | Colours and the soft-keyboard inset are set before the first render |
| 3 | `claimActiveTab()` | One live tab per browser profile (Web Locks). A second tab waits and shows a notice. The Android app skips this |
| 4 | `startupOta()` | Arms the "do not apply an update when the app goes to the background" delay and applies a queued bundle once on a cold start. Bounded, never throws |
| 5 | `bootStorage()` | `initSecureKV()` then `initJournal()`: the secure key-value store and the SQLite outbox journal. If this fails, the app shows a retryable boot error and never falls back to an empty queue |
| 6 | `bootNativeShell()`, error handler, cache sweeps | Android back-button guard (the system bars are managed natively in `MainActivity`), global error reporting, the order-history cache sweep and `dropLegacyPinLockout()` |
| 7 | Render `AuthProvider > PrinterProvider > App` | The React tree |

Never add a step that reads the queue before step 5 finishes.

## 2.3 Screen selection

There is no router library. `apps/pos/src/App.tsx` chooses what to show from the sign-in state and the terminal state:

| State | Screen |
|---|---|
| Not ready | "Memuat…" (loading) |
| No user | Login screen |
| Terminal "unassigned" | A message: the account has no outlet, ask the admin |
| Terminal "mismatch" | Outlet mismatch screen, with a flush-only sync engine so queued items can still be sent or parked |
| Terminal "pick" | Outlet pick screen (admin picks the outlet once) |
| Otherwise | `ToastProvider > SyncProvider > CashierScreen` |

A tablet is one fixed terminal for one outlet. The binding lives in `apps/pos/src/terminalBinding.ts` and changes only through "Lepas terminal" (release terminal) in the settings. While sales are waiting to be sent, a different account is refused. Treat this as a data-integrity rule, not a nuisance.

`App.tsx` also calls `otaNotifyReady()` in its first effect. That call confirms to the updater that the new web bundle started. Chapter 5 explains why it must not move.

## 2.4 Folder map

| Folder | What lives there |
|---|---|
| `src/cashier/` | The cashier screen (`CashierScreen.tsx`), its panels and sheets, and the sale logic: cart, pricing, promos, bundles, tender, refund, void, shift, receive, requisitions, spin wheel. About 280 files. Colocated tests |
| `src/cashier/state/` | The cart reducer (`cashierReducer.ts`) |
| `src/components/` | `SyncStatus`, `QueueGuardLine`, `Skeleton` |
| `src/components/ui/` | The POS component kit: `Sheet`, `ConfirmDialog`, `Toast`, `Banner`, `Chip`, `Money`, `Stepper`, `StatusBadge`, `Button`, icons (chapter 10) |
| `src/hooks/` | `useCart`, `useShift`, `useOfflineData`, `useOtaUpdate`, `useQueueCounts`, and similar |
| `src/lib/` | Pure helpers: offline cache, parked sale, connection chip, offline cap, queue guard, OTA gate, error reporter, durable submit |
| `src/screens/` | Settings, outlet pick, outlet mismatch, display and terminal sections |
| `src/brand/` | The brand registry and `applyBrand` (chapter 8) |
| `src/auth.tsx`, `authBoot.ts` | Sign-in state, cached user, refresh |
| `src/api.ts` | The API client instance (`VITE_API_URL`, token, `X-Outlet-Id`) |
| `src/native.ts`, `otaUpdate.ts`, `appVersion.ts` | The native bridge, the OTA glue, the version report |
| `src/printer.tsx` | `PrinterProvider` (chapter 4) |
| `tests/` | Larger scenario tests: failed diagnostics, offline return, parked per item, refund permission |
| `android/` | The Capacitor Android project |
| `assets/`, `NATIVE.md`, `STORE_LISTING.md` | Icon sources and native notes |

State is React context plus hooks. There is no Redux, Zustand or React Query. The cart is a reducer. Server data comes from the synced snapshot (chapter 3), not from per-screen fetches.

## 2.5 The cashier screen layout

The cashier screen follows the "Kertas & Emas" direction (chapter 9):

- A header strip with the outlet name, the shift chip, one connection-and-queue chip, and the menu.
- The catalogue: search and scan field, a category chip row, and the product tile grid.
- The cart column on the right, with the customer chip, cart lines, totals, secondary buttons ("Promo & Diskon", "Catatan") and the full-width **Bayar** bar.
- Sheets that slide over the cart or the catalogue for one task: variant, line, promo, customer, checkout, connection. Sheets can stack where a task needs it (the customer profile, "Profil Pelanggan", opens over the customer picker); only the top sheet handles focus and Escape (`components/ui/sheetLayers.ts`).

Outlets can use named layouts and quick buttons chosen in the Backoffice ("Tata Letak Kasir"). The POS reads the layout from the synced snapshot (`useAppliedLayout`).

## 2.6 The browser POS

The same bundle runs in a browser. It is for development and QA only; production is the Android app. The rules are in `docs/runbooks/browser-pos-support-policy.md`.

| Environment | Support |
|---|---|
| Android app (Capacitor) | Production. No tab guard |
| Chrome and Edge (Chromium, with Web Locks) | Supported for dev and QA. One-tab protection tested in the browser gate |
| Firefox and Safari | Not supported. The guard runs but is not tested |
| No Web Locks (old browser, or plain `http` on a LAN address) | Runs with the guard off and a persistent notice: open one tab only |

Differences you must remember:

- The browser POS stores data in `localStorage`. The Android app uses Capacitor Preferences and the native SQLite journal.
- The browser POS has no native journal and no Bluetooth printing. Sync-sensitive changes must be checked on the staging Android app, not only in a browser.
- Where the tab guard is off, two tabs can still overwrite the outbox. That is why the guard exists.

## 2.7 The Android project

| Item | Value |
|---|---|
| Location | `apps/pos/android/` |
| Package (namespace) | `com.mandalika.pos` |
| Application id, production | `com.mandalika.pos`, label "Mandalika POS" |
| Application id, staging | `com.mandalika.pos.staging`, label "Mandalika POS Staging" |
| Chosen by | The Gradle property `posAppEnv` (`production` or `staging`), set by the APK workflow |
| Version | `versionCode` and `versionName` in `apps/pos/android/app/build.gradle` (14 and "2.3" at this revision) |
| Native plugins (Java) | `OutboxJournalPlugin` (SQLite journal) and `ClassicPrinterPlugin` (Bluetooth Classic printing), both registered in `MainActivity.java` |
| Web view | Served from the bundled `dist/` (no `server.url`), so the app never loads a dev server |
| Text zoom | Pinned to 100 percent in `MainActivity`, so the system font size cannot clip the cart or the Bayar amount |

The two app ids let a staging app sit next to the live app on the same tablet. The staging app has its own storage, its own server address and its own OTA channel.

Capacitor settings come from `apps/pos/capacitor.config.ts`, which calls `capacitorSettings()` from `scripts/ci/app_env_guard.mjs`. A mismatch between the environment and the server address throws, so `cap sync` fails instead of baking in the wrong server.

Native work (Java plugins, manifest, Gradle, Capacitor plugin versions) always needs a new APK. A web-layer OTA cannot carry it. Chapter 13 lists when an APK is required.

## 2.8 Things that look like bugs but are not

- The POS never shows a dark theme. That is an owner decision.
- Owner decision: no PINs in new work, and none in the Backoffice (not for stock approvals, not for deletes). One older PIN flow still exists in the POS: approving a transfer receive (`src/cashier/receive/ReceiveApprovalModal.tsx`; the server checks the approver's PIN and returns a single-use grant, and the queued receive carries the grant id, never the PIN). Do not extend it and ask the SA before you touch it. Whether it is planned for removal was not verified. `legacyPinLockout.ts` only deletes an old local copy of a lockout.
- Manual discount has no permission gate. This is an owner decision (D-11 in the UX direction plan). Do not add one.
- The POS shows prices and totals itself. The server recomputes them. If the two differ, the server wins, and the fix is to make the two implementations agree (chapter 3, section 3.8).
