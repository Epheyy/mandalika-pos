# 5. OTA inside the app

In short: OTA (over the air) lets the team update the POS web layer on tablets without reinstalling the app. The app downloads a new bundle in the background and queues it. The cashier applies it with one tap when the till is empty, or it applies once on the next cold start. The app must confirm each new bundle at start-up, or the updater rolls it back. The release steps are in chapter 13; this chapter explains what the app does and the rules it must keep.

## 5.1 The parts

| Part | Where | Role |
|---|---|---|
| Capgo updater plugin | `@capgo/capacitor-updater` in `apps/pos` | Checks the server, downloads and installs bundles. Runs in its default `autoUpdate: true` mode |
| Update address | `plugins.CapacitorUpdater.updateUrl` in `apps/pos/capacitor.config.ts` | Baked into the APK at `cap sync`: `<server>/api/v1/ota/check` for the environment the APK was built for |
| Server | Backend endpoints `/ota/check` (public) and `/ota/publish` (admin) | Offers the latest release for a device's APK version code. [Part 2, chapter 7](../2-backend-architecture/07-integrations.md) covers it |
| Bundle storage | A public Cloud Storage bucket per environment: `mandalika-pos-ota` (production) and `mandalika-pos-ota-staging` | Holds the zip files |
| Glue code | `apps/pos/src/otaUpdate.ts`, `src/native.ts`, `src/lib/otaUpdateController.ts`, `src/lib/otaApplyGate.ts`, `src/hooks/useOtaUpdate.ts` | The app's own behaviour on top of the plugin |
| Version report | `apps/pos/src/appVersion.ts` | Reads the bundle version and the APK version code and reports them with the version poll and at sign-in |

## 5.2 What the app does with an update

1. The plugin downloads a new bundle in the background and emits `updateAvailable`. The bundle is queued as "next".
2. Left alone, the plugin would apply a queued bundle the moment the app goes to the background. That reloads the web view and destroys an open cart, for example when the cashier switches to a card-reader app in the middle of a payment. So the app arms a "kill" delay (`armOtaKillDelay`) at every launch and again on every `updateAvailable`. With the delay armed, only two things apply a bundle.
3. **The cashier's button.** `watchOtaUpdates` reports the queued bundle. The cashier sees the banner "Versi baru siap, mulai ulang saat kasir kosong" and, in the connection sheet, the button "Mulai ulang sekarang". The button works only when nothing is mid-sale: `src/lib/otaApplyGate.ts` blocks while a write is in flight ("Transaksi sedang disimpan. Tunggu sebentar."), while checkout or the success screen is open ("Pembayaran sedang berjalan."), while a refund runs ("Refund sedang berjalan."), or while the cart has items ("Keranjang belum kosong."). The gate is read again at tap time, so a stale render cannot apply an update mid-sale.
4. **A cold start.** With the delay armed, a queued bundle would otherwise wait for the button forever. So `startupOta()` runs first in `boot()`, before storage and before any cart exists, and applies the queued bundle once. It does nothing when no usable bundle is queued, when the queued one is the running one, when the running bundle is not yet confirmed, or when a per-bundle marker says an apply was already tried (this stops a failed reload from looping).

Every call here is bounded and never throws, and each is a no-op in a browser.

```mermaid
flowchart TD
    A["Plugin checks the update address: server POST /api/v1/ota/check offers a bundle for this APK versionCode"] --> B["Plugin downloads the bundle in the background and emits updateAvailable"]
    B --> C["Bundle is queued as next, the kill delay is armed so it cannot apply on its own, banner Versi baru siap is shown"]
    C --> D{"How does it apply?"}
    D -->|"Cashier taps Mulai ulang sekarang, only when otaApplyGate allows"| E["Web view reloads on the new bundle"]
    D -->|"Next cold start, startupOta in boot applies it once"| E
    E --> F["First effect of App calls notifyAppReady"]
    F -->|"called in time"| G["Bundle confirmed and kept"]
    F -->|"never called, boot error or crash in the first render"| H["Updater rolls back to the previous good bundle or the built-in one"]
```

Figure 1: how a web-layer update reaches a tablet and how an unconfirmed bundle is rolled back.

## 5.3 Confirming a bundle: `notifyAppReady`

A new bundle must tell the updater that it started. `otaNotifyReady()` in `src/native.ts` calls `CapacitorUpdater.notifyAppReady()`. It is called from the first effect of `App` in `apps/pos/src/App.tsx`.

If a bundle never confirms, the plugin rolls back to the previous good bundle (or the app's built-in one) after a short timeout (about 30 seconds on the first launch of an unconfirmed bundle, per `RUNBOOK.md`). A rolled-back version is never retried on that tablet. Publish a higher version number to fix it.

Rules for this call:

- It must stay in `App`'s first effect, not in `main.tsx`. `main.tsx` mounts `App` only after `bootStorage()` succeeded, so reaching the effect proves the journal booted. A boot error never reaches it, so a broken bundle stays unconfirmed and is rolled back. A crash while `App` first renders also stays unconfirmed.
- Never gate it on the network, on sign-in or on sync. A tablet that is offline or signed out would otherwise be rolled back for no reason.
- A crash in a later screen (login or cashier) is not auto-reverted, because the bundle has already confirmed. There is no error boundary around the cashier screen yet. Fix it by rolling forward with a higher version.
- It is locked by `App.otaReady.test.tsx` and `bootStorage.wiring.test.ts`. Do not weaken those tests.

## 5.4 One bundle, one APK

Each OTA bundle is registered for exactly one APK version code (`nativeVersionCode`). The server offers a bundle only to a tablet running that APK build (the min-version guard, backend migration 0049). Consequences:

- Bump `versionCode` in `apps/pos/android/app/build.gradle` for every APK build, and never reuse a code. Otherwise a bundle could reach a tablet whose native layer does not match.
- After a new APK, tablets on the old APK stop receiving new bundles. The Backoffice (Pengaturan, "Tablet POS") lists each tablet's bundle version and APK version code, and flags a tablet on an older APK as "Perlu APK baru".
- A staging bundle only reaches the staging app, because the staging app has its own app id, address and bucket.

## 5.5 Rules for changing this code

| Rule | Why |
|---|---|
| Never make an update apply on its own while the app is running | It would destroy a cart or a payment |
| Never add network or sync conditions to `notifyAppReady` | Offline tablets would be rolled back |
| Keep every plugin call bounded and non-throwing | Boot must never hang on the updater |
| Keep `otaApplyGate` pure and tested for every blocking condition | It is the only thing between a tap and a reload |
| Treat journal-adjacent changes as APK-only unless the rollback rule says otherwise (chapter 3, section 3.8) | An OTA can be rolled back |

Changes to `otaUpdate.ts`, `native.ts` or the gate affect the update path of every tablet. Ask for a stronger review and test on the staging app: publish two staging OTA versions in a row and watch the second arrive while a cart is open.
