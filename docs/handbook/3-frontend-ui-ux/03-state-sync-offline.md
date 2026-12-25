# 3. State, local storage and sync

In short: the POS keeps a read-only copy of the reference data (products, prices, promotions, customers) and a durable outbox of things the cashier did. It never waits for the network to finish a sale. `packages/sync` owns all of this. It is the highest-risk code in the repository: a bug here loses or duplicates money or stock. Any change that touches it needs an Opus-level review (section 3.9).

## 3.1 The model

| Piece | What it is | Who writes it |
|---|---|---|
| Snapshot | A read-only local copy of the reference data bundle (`SyncPullBundle`): products, categories, bundles, promotions, discount codes, loyalty conditions, settings, layout, receipt template, sales staff | Only the sync engine, from a server pull. The Backoffice is the single writer of the data itself, so the POS never has a conflict to resolve |
| Outbox | A durable, ordered queue of operations the cashier performed | The cashier screen, through `engine.enqueue` |
| Journal | The Android implementation of the outbox: a SQLite database managed by a native plugin | `JournalOutboxStore` |
| Receipt archive | Local copies of recent receipts for reprint and history | The engine |
| Terminal binding | Which outlet this tablet sells for | `terminalBinding.ts` |

Server data that the POS must show right now but that is not in the snapshot (order history, customer history) is fetched online and has an offline fallback only where the code says so (`src/lib/offlineCache.ts`).

## 3.2 The outbox

An outbox item (`packages/sync/src/outbox.ts`) has:

| Field | Meaning |
|---|---|
| `idempotencyKey` | `${deviceId}:${orderUuid}`. Unique on the server. A resend of the same key never creates a second record |
| `type` | One of `order`, `refund`, `void`, `shift_open`, `shift_close`, `cash_flow`, `customer_create`, `transfer_receive` |
| `payload` | The operation data. The server fingerprints it, so it must never be rewritten after capture |
| `seq` | Order of capture. The queue is flushed in order |
| `status` | `pending`, `sent`, `acked`, `failed` |
| `envelope` | Who, where and when the operation was captured (user, outlet, terminal, time). Stamped at capture time, never derived later |
| `attempts`, `retryableFailures`, `lastError` | Retry bookkeeping |
| `reviewCode`, `reviewReason` | Why an item is parked for human review |
| `ackedOrderId` | The server id of an acknowledged order or refund |

Rules that come from this model:

- The `payload` is sacred. Do not edit it after `enqueue`. Extra display data goes in other top-level optional fields, which older app versions ignore.
- An item parked for review (after `MAX_ATTEMPTS` = 5 server rejections, or straight away for a known permanent error such as `competing_receipt`) is never deleted and never sent by another account. Head office resolves it in the Backoffice ("Tinjauan Sinkron"). The tablet then removes it and tells the cashier.
- A "retryable" server answer never counts toward the five attempts. After 10 in a row the item is flagged for attention but keeps retrying.

## 3.3 The sync engine

`packages/sync/src/engine.ts` (`SyncEngine`) is created by `apps/pos/src/cashier/SyncProvider.tsx`. It does these jobs:

| Job | Detail |
|---|---|
| Flush | Posts the outbox to `POST /sync/batch` in slices of at most 25 items (`BATCH_MAX_ITEMS`). The whole request is cut off after 30 seconds (`BATCH_TIMEOUT_MS`) so a hung connection cannot freeze the flush |
| Poll | `start(12_000)` ticks every 12 seconds: flush, and check the server's content version. This also drives the online/offline dot in the header |
| Pull | `resync()` downloads the reference bundle when the server's version is newer than the stored one. A background scheduler (`AutoPullScheduler`) picks the moment: a random wait of 5 to 15 seconds after a change is noticed, never later than 2 minutes, at most one pull a minute, at most 20 a rolling hour. It waits until the app is idle (no cart, no checkout) |
| Review check-in | Every 5 minutes (new items within 30 seconds) the engine reports parked items to the server so head office sees them |
| Optimistic stock | Local counts are adjusted for queued sales and refunds so the next sale sees the effect, then retired when the server acknowledges (`pendingStockDeltas`, `pendingCredits`, `settlingDebits`) |

The engine has a flush-only mode. When a terminal is in "mismatch" state, `SyncProvider flushOnly` still sends what is queued, but capture is refused.

```mermaid
sequenceDiagram
    participant C as Cashier
    participant P as POS engine
    participant J as Local journal
    participant S as Server
    C->>P: Completes a sale while offline
    P->>J: enqueue, durable write, status pending
    J-->>P: stored, the sale is saved on the tablet
    P-->>C: Success, the sale shows Tersimpan di tablet
    Note over P,S: Each 12 s tick skips the flush while offline, the version check fails
    Note over P,S: Network returns
    P->>S: POST /sync/batch, up to 25 items in order
    S-->>P: Per item ok, duplicate or error with a code
    P->>J: Mark acked, or park for review at once for a known permanent error, else after 5 rejections
    P->>S: GET /sync/version
    S-->>P: Content version and stockSeq
    P->>S: GET /sync/pull when the version or stockSeq is newer, timed by the auto-pull scheduler
    S-->>P: Full snapshot, swapped in atomically
```

Figure 1: an offline sale queued, sent when the network returns, acknowledged, and followed by a pull.

## 3.4 Offline limits

`packages/sync/src/offlineContact.ts` defines how long a tablet may stay offline:

| Level | After | Effect |
|---|---|---|
| ok | under 10 hours | Normal |
| warn | 10 hours | Warning chip, sales still allowed |
| locked | 12 hours (`OFFLINE_CAP_MS`) | Selling is locked until the tablet reaches the server. Queued transactions stay safe |

The connection chip combines two axes: connection (online, offline, warn, locked) and queue (empty, sending, queued, stuck, parked, account problem). The matrix and the wording are in the UX direction plan, section 3.5. The pure logic is in `src/lib/connectionChip.ts`.

## 3.5 Storage layers

| Layer | Used for | Notes |
|---|---|---|
| `localStorage` | Everything in the browser POS | Synchronous. A write that fails (quota, private mode) is silent for ordinary keys |
| Capacitor Preferences (`initSecureKV`) | On Android: refresh token, device id, snapshot, small stores | App-private storage, not the evictable WebView storage |
| SQLite journal (`OutboxJournalPlugin`) | On Android: the outbox itself | Opened with strict settings: `quick_check` must say `ok`, `synchronous` must be FULL or EXTRA, and the journal mode must be `truncate` or `persist`. Otherwise the app refuses to adopt it |

The store interface has a `setDurable` write that rejects when the value could not be stored. Money and stock state must use it. `enqueue` resolves only after the item is durably stored, and rejects if the write failed, in which case nothing was queued.

If the journal cannot be adopted at boot and has never taken over on this tablet, the app keeps selling on the old storage and reports a `journal_fallback` error. Once the journal has taken over, it is the system of record: a later journal failure stops the app with the retryable boot error instead (`packages/sync/src/journalBoot.ts`). If an outbox cannot be parsed, its raw bytes are copied to a quarantine key (never deleted) and an `outbox_corrupt` error is reported.

## 3.6 What the cashier screens must do around a write

Use the single-flight gate in `apps/pos/src/lib/durableSubmit.ts` for every action whose success means "durably queued on this device" (sale, refund, shift, cash flow, customer, transfer receive):

1. Wrap the call: `gate.run(() => engine.enqueue(...))`.
2. The gate flips a flag before the first `await`, so a double tap in one frame cannot create two operations with different keys. A disabled prop only takes effect on the next render, so it is not enough.
3. Show success, clear the form and print only when the outcome is `saved`. On `failed`, tell the cashier nothing was saved.

## 3.7 Procedure: add a POS feature that writes offline

Use this when a cashier action must work with no network and must reach the server later. If the action can simply require the network, do not use the outbox. Call the API directly and lock the control with the reason "Butuh internet".

1. **Write the server side first.** The operation needs an endpoint or a batch item the server understands. Extend `backend/api/openapi.yaml`, then regenerate the types and check for drift:

   ```bash
   corepack pnpm --filter @mandalika/api gen
   corepack pnpm gen:check
   ```

   Generated types are a mandatory-review surface (section 3.9).
2. **Decide the outbox type.** Reuse one of the eight types if you can. A new `OutboxType`, or a new required payload key, is a two-step release: ship the server that accepts it first, then the app that writes it. If the older app's local views (queue summary, refund gate, recap) would not tolerate the new item, the change is APK-only (section 3.8).
3. **Build the payload.** Add optional keys only. Never rename or remove a field of `OutboxItem`, never change what a `status` means, and never reformat numbers in a stored payload: the server fingerprints the text.
4. **Enqueue through the gate.** `engine.enqueue(type, payload, orderUuid)` inside `createSubmitGate().run(...)`, as in section 3.6. Reuse the same `orderUuid` for retries of the same user action so a lost response never becomes a second record.
5. **Do not derive identity later.** The engine stamps the envelope at capture. Do not rebuild user or outlet from whoever is signed in when the item is sent.
6. **Optimistic effects.** If the cashier must see the effect at once (stock goes down, a credit is used), put it in the engine's pending-delta structures, and make sure the matching entry is retired on acknowledgement, on discard and on review. A leaked entry shows wrong stock for the rest of the day.
7. **Show the states.** The feature must make sense in all four item states and in the review state. Queue status text comes from `src/lib/` and `components/SyncStatus.tsx`; reuse the glossary in chapter 11.
8. **Tests.** Add engine tests in `packages/sync/src/` (for example next to `engine.refund-queue.test.ts`), a wiring test where an existing pattern asks for one, and a browser scenario in `tests/browser/` for the visible flow. Run `corepack pnpm quality`.
9. **Review.** Request the Opus-level review before you ask for a merge (section 3.9). Say in the pull request which of the listed surfaces you touched.
10. **Verify on the staging Android app.** The browser POS has no native journal. Install the staging app on a test tablet, go offline, perform the action, reconnect, and watch it reach the server. Check the same on a restart with items still queued.
11. **Release through staging**, server first (chapter 13).

## 3.8 Rollback compatibility (why some changes cannot be an OTA)

A web-layer update can be rolled back by the updater, so every OTA must leave the journal readable by the previous bundle and by the app's built-in bundle. The rule is in `RUNBOOK.md` ("Journal rollback-compatibility rule"). In short:

| Change | How it ships |
|---|---|
| Additive optional `OutboxItem` fields or payload keys that older bundles ignore | OTA is fine |
| `journalBoot.ts` migration states and keys, the sentinel, `OUTBOX_KEY`, the format of journal meta values, removing or renaming an `OutboxItem` field, changing what a status means, anything native | New APK only |
| New `OutboxType` or new required payload key | Server first, then the bundle. APK-only if the built-in bundle's local views cannot tolerate it |

`scripts/ota-release.sh` enforces part of this. It refuses when journal-adjacent files changed since the target APK was built, unless you set `OTA_JOURNAL_CHANGE_ACK=1`, and it asks for `APK_BUILD_SHA` when you override the native version code. Those files are `packages/sync/src/journal*.ts`, `outbox.ts`, `outboxStore.ts`, `storage.ts`, `syncedRefunds.ts`, `partialRefunds.ts`, `apps/pos/src/bootStorage.ts`, `apps/pos/src/terminalBinding.ts` and `apps/pos/android`. Do not set the acknowledgement just to get past the script. Prefer an APK, confirm 0 pending sales on the tablets first, and ask the SA.

## 3.9 Mandatory reviews

The project's model routing (`AGENTS.md`) says the reviewer is chosen by what a change touches, not by its size. These surfaces need an Opus-level review, even for a one-line change:

| Surface | Why |
|---|---|
| `SyncEngine` and anything in `packages/sync` | A bug loses, duplicates or double-counts sales |
| Stock logic (counts, deltas, movements) | Stock is also an ERP document |
| The offline outbox and the journal | Data on the tablet that is not yet on the server |
| Optimistic updates | A leaked local effect shows wrong numbers until the next pull |
| Generated types (`packages/api/src/schema.d.ts`) and the OpenAPI contract | A silent contract break between app and server |
| Authentication and the session code | Token handling, refresh, role checks |
| Payments (tender, split payment, refunds, voids, rounding) | Money |
| Client-IP trust (backend `internal/clientip`) | Rate limiting and audit data. Mentioned for completeness: it is backend code |

Reviews by a cheaper model are fine for copy, style, docs and config changes that add no logic. If a cheap review raises a finding, a stronger reviewer re-derives it from the source before it is accepted or dismissed.

## 3.10 The two-implementations rule

Some business rules must work offline, so they exist twice: in Go on the server and in TypeScript on the POS. Promotions, bundle prices, tender splitting and loyalty eligibility work this way. Examples in the POS: `src/cashier/promoValidate.ts` is a deliberate port of the Go validator; `allocateNet`, `setBundleDiscount` and `tenderSplit` have golden tests; `combinabilityParity.test.ts` guards the promo combination rules. The promotion sums are pinned on both sides by two files in `backend/internal/service/testdata/`: `promo_parity_golden.json` (hand-calculated cases) and `promo_random_golden.json` (random carts from a fixed seed). Regenerate the second from `backend/` with `UPDATE_GOLDEN=1 go test -run TestPromoRandomGolden ./internal/service/`, then run `promoRandomParity.test.ts`.

When you change one side, change the other and the golden tests in the same pull request. Otherwise the POS shows a price the server then rejects. The server's answer is final. The POS number is a preview.
