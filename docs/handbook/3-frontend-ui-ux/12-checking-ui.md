# 12. Checking UI changes

In short: a UI change is checked at four levels: unit tests and types (fast, local), the Chromium browser gate (rendered journeys on synthetic data), a side-by-side comparison with the mock-up (for anything visual), and a real-device or staging check (for anything the browser cannot show). `react-doctor` is advisory. CI runs the first two; you do the last two.

## 12.1 What CI runs

| Workflow | File | What it checks |
|---|---|---|
| JS/TS Quality | `.github/workflows/quality.yml` | Secret scan, then `corepack pnpm quality:ci`: frozen install, tests, type checks (source, test code and browser tests), builds of both apps and the OpenAPI drift check. Also script tests for restore, staging copy, release gate and Cloud Run helpers |
| Browser | `.github/workflows/browser.yml` | The mandatory Chromium gate (section 12.3) |
| Backend and Postgres | `backend.yml`, `postgres.yml` | Go tests and database checks (Part 2) |
| Dependency security | `dependency-security.yml` | Dependency policy and known-vulnerability checks |
| React Doctor | `react-doctor.yml` | Advisory scan on pull requests only. Posts a comment listing new issues. Not a blocking gate |

Quality and the other gates run on pushes to `main`, `staging` and `gate/**` branches, and on pull requests (docs-only pull requests skip the heavy ones). Android release builds call the same gates first.

## 12.2 Unit and type checks

- Tests are Vitest tests, colocated next to the code (`Name.test.ts`, `Name.test.tsx`). `apps/pos/tests/` holds a few larger scenario tests. Backoffice tests often render components to a string and assert roles, labels and text; pure helpers are tested directly.
- Run one app's tests:

  ```bash
  corepack pnpm --filter @mandalika/backoffice test
  corepack pnpm --filter @mandalika/pos test
  corepack pnpm --filter @mandalika/sync test
  ```

- Test code is type-checked too, through `tsconfig.tests.json` in each app and `tests/browser/tsconfig.json`. `corepack pnpm typecheck:ci` runs all of it.
- Write the test for the behaviour you change. For view logic, extract a pure function (as `loginHistoryView.ts` and `tabletPosView.ts` do) and test it, rather than testing through the DOM.
- Wiring tests (`*.wiring.test.ts`) read source files to lock a rule (for example that `notifyAppReady` stays in `App`'s first effect). Do not delete one to make a change pass: change the code or discuss the rule with the SA.
- Timing-sensitive tests share a host-wide lock in CI because they fail when the machine is busy.

## 12.3 The browser gate

The mandatory Chromium gate runs both real apps in headless Chromium against synthetic data. Details are in `tests/browser/README.md`.

```bash
corepack pnpm browser:install     # once: Playwright Chromium
corepack pnpm typecheck:browser
corepack pnpm browser:ci
```

How it is built:

| Fact | Detail |
|---|---|
| Browser | Chromium only, Playwright 1.63.0 locked. No Firefox or Safari |
| Servers | The real Vite configs on strict loopback ports 5183 (POS) and 5184 (Backoffice). An occupied port stops the run. It never reuses or kills an existing process |
| API | Intercepted synthetic responses at `127.0.0.1:59999`. No real server, no real login, no provider credentials. An unhandled API request fails the test |
| Network | Every other HTTP(S) request and WebSocket is aborted and fails the test, even if the app swallows the error |
| Isolation | Every browser context starts empty. Tokens are fake. Service workers are off |
| Scenarios | `tests/browser/*-scenarios.ts` (42 files: `pos-*`, `backoffice-*`) and `accepted.spec.ts`. Shared helpers are in `fixture.ts` |
| Registry | `tests/browser/required-scenarios.json` lists the required test ids. The gate rejects missing, duplicate and unregistered ids, skipped tests, expected failures and any failure. Retries are zero and the first failure stops the run |
| Evidence | JSON and JUnit output and a short record of commands and network. A failed run may keep synthetic traces and screenshots. Output goes to a new folder per run |
| Limits | Time-boxed: 45 s startup per app, 120 s per test, 15 minutes for the suite |

What the browser gate cannot show: the Android journal and its durability, Bluetooth printing, real provider behaviour, real database concurrency, and the real tablet's screen. Backend and database behaviour have their own gates.

Helpers for Backoffice scenarios (`tests/browser/fixture.ts`): `openBackoffice(page)` opens the app after you install the scenario's API routes; `navTo(page, navId)` and `openTab(page, navId, tabKey)` move through the menu using `data-nav-id` and `data-tab-key`, so renaming a label never breaks a scenario.

For screenshots use `captureShot` from `tests/browser/shots.ts`. It writes PNGs to the run's evidence folder. It is a capture helper, not a visual-regression baseline: the repository has no screenshot-diff tooling, so fidelity checks are manual (section 12.4). The shared viewports are:

| Name | Size | Meaning |
|---|---|---|
| `pos` | 1280 by 800 | POS tablet, landscape |
| `pos-a9` | 1006 by 601 | The real fleet tablet class in landscape (large breakpoints do not apply) |
| `pos-short` | 1280 by 667 | Short height, where the Bayar sheet was once clipped |
| `pos-a9-portrait` | 602 by 1006 | The tablet rotated |
| `bo-1024`, `bo-desktop` (1440), `bo-tablet` (768), `bo-phone` (375) | | Backoffice sizes |

Note on widths: the automatic scenarios cover several widths from 320 to 1440 px, including 1024 and 1366 px for some Backoffice screens. 1920 px is not automated. Check all four Backoffice widths (1024, 1366, 1440 and 1920 px) by hand in the side-by-side comparison below.

## 12.4 Design fidelity: compare with the mock-up

The rule (owner, 2026-11): a visual change is not done until the build has been rendered and compared side by side with its mock-up. This exists because an earlier restyle was built slice by slice without ever being compared with its mock-ups, and the owner found large differences afterwards.

Procedure for any change that has a mock-up (a Figma frame, a rendered HTML mock-up, or an approved image):

1. **Render the mock-up** at the target size. If the mock-up is HTML that depends on a bundled helper script, make sure it renders correctly first; a mock-up that renders blank is not a reference.
2. **Render the build** with realistic data (a staging account, or the browser gate's synthetic data), in the same viewport. For the Backoffice use 1024, 1366, 1440 and 1920 px. For the POS use 1280 by 800 and 1006 by 601, and for a phone layout 390 px.
3. **Put them side by side** and list every difference: spacing, type size and weight, colour, alignment, states (hover, focus, disabled, empty, loading, error), long text, and the copy.
4. **Decide each difference.** Fix it, or write it down as an accepted difference with the reason. Never leave one unexplained.
5. **Check the states the mock-up does not show:** empty, error, 200 percent text, keyboard focus.
6. **Keep the comparison outside the repository** (the team Drive folder, or the pull request description with blurred data). Screenshots may hold customer names and phone numbers: blur them ([Part 0, house rules](../0-start-here/01-start-here.md)).
7. **Say in the pull request** which sizes you compared and what you accepted.

For changes without a mock-up, compare with the nearest existing screen of the same page type. The goal is consistency.

Earlier fidelity work is recorded in `docs/plans/2026-11-06-kaca-fidelity-gaps.md` and `docs/plans/2026-11-12-receipt-designer-fidelity/`. Use them as examples of how gaps are listed.

## 12.5 Real-device and staging checks

Do these in addition for the matching change:

| Change | Also check |
|---|---|
| Anything touching the outbox, journal or sync | The staging Android app on a test tablet: offline sale, reconnect, restart with items queued (chapter 3, section 3.7) |
| Printing | A real printer and "Tes Cetak", both paper widths (chapter 4) |
| POS layout and touch | The real tablet class (1006 by 601 landscape and portrait) |
| OTA behaviour | Two staging OTA versions in a row, with a cart open (chapter 5) |
| Backoffice | The staging preview site, signed in with a least-role staging account, at the four widths |

Staging holds a copy of production test data with phone numbers unmasked. Never export customer lists off staging. Blur names and phone numbers in screenshots. Use made-up customers for new data. Anything with a security angle is reported privately to the SA, never in a public issue. Part 1 explains the rules.

## 12.6 react-doctor

`react-doctor` scans React code for correctness, accessibility, performance and architecture issues. Run it before you finish a feature:

```bash
corepack pnpm doctor
```

Key points from the cleanup history (`docs/audits/react-doctor-handoff.md`, which still names the old branch `prod-hardening`):

- The count went from 587 down to about 105 (the handoff's latest figure). The rest are judged false positives or deliberately deferred.
- Several rules over-fire on valid patterns: `prefer-useReducer` counts state hooks without judging whether they relate, the "you might not need an effect" family flags data-fetch and subscription effects that are correct, and `prefer-tag-over-role` flags rows that contain nested buttons (a native `button` is illegal there). Check each finding's own validation prompt before you "fix" it.
- Five Capacitor packages and one asset script look unused to the tool but are needed by the Android build. Do not remove them.
- A data-hook extraction can satisfy one rule while adding more findings of another rule. Compare the total count, not one rule.
- `async-await-in-loop` findings in bulk create and import code are deferred on purpose: parallel writes risk the database connection limit. Parallelise only independent reads.
- The tool is a pointer, not a verdict. New findings in your own diff deserve a look. Old ones are not your job unless the SA asks.

## 12.7 Before you ask for review

| Check | Done |
|---|---|
| `corepack pnpm quality` passes | |
| `corepack pnpm browser:ci` passes (if you touched a screen or a flow) | |
| `package.json` change has an updated `pnpm-lock.yaml` | |
| Generated types regenerated and `gen:check` passes (if the contract changed) | |
| Mock-up comparison done at the listed sizes (if visual) | |
| Reviewed against the Backoffice design review checklist (private supplement) | |
| Mandatory review requested if you touched a listed surface (chapter 3, section 3.9) | |
| No customer data, credentials or security detail in the pull request text, screenshots or commits | |
