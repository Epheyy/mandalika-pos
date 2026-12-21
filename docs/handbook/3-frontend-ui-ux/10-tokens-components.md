# 10. Tokens and components

In short: colours, radii and type sizes are tokens, defined once in CSS and used through Tailwind classes. Each app has its own small component kit (`apps/pos/src/components/ui/` and `apps/backoffice/src/ui/`). Use the kit before you write a new component. Never hard-code a colour, and use rem breakpoints.

## 10.1 How tokens work

Tailwind v4 is configured in CSS, not in a JavaScript file.

- `@theme static { ... }` declares tokens. `static` means every token is written to `:root` even when no class uses it, because surface rules and runtime brand skins read tokens through `var()`.
- `@utility name { ... }` declares a custom utility class (the POS has `touch` and `tnum`; `materials.css` has the `surface-*` and `press-*` family).
- Each app's `index.css` imports Tailwind, then `packages/ui-tokens/tokens.css`, then `materials.css`. The Backoffice then imports `erp.css`, which overrides the colour and font tokens with the blue look. The POS overrides only the font stack (system Roboto).
- A token name used in a class (`bg-paper-1`, `text-ink-700`, `bg-brand-strong`, `text-danger`) resolves through these files. The same class can therefore render a different colour in each app. That is how one component kit serves both looks.

Where each token lives:

| Token group | POS value from | Backoffice value from |
|---|---|---|
| Paper, ink, brand, semantic colours | `packages/ui-tokens/tokens.css` | `apps/backoffice/src/erp.css` (`@theme static` maps `paper-*`, `ink-*`, `brand`, `ok`, `warn`, `danger`, `info`, `promo`, `reward` onto the blue palette) |
| Radii | `tokens.css`: control 12, sheet 16, chip 22, panel 24, tag 6 | `erp.css`: derived from `--radius` 6 px (control 6, sheet 8) |
| Type scale | `tokens.css`: `--text-caption` 12, `--text-secondary` 13, `--text-button` 14, `--text-body` 15, `--text-price` 16, `--text-price-lg` 17, `--text-bar` 20, `--text-title` 22, `--text-amount` 26 (px) | Same scale available; most Backoffice text uses Tailwind sizes |
| Font | System Roboto (`apps/pos/src/index.css`) | Poppins with Roboto digits (`erp.css`) |
| Surfaces | `materials.css` | `materials.css` plus the surface variables set in `erp.css` |
| Brand colour at runtime | `apps/pos/src/brand/apply.ts` sets `--color-brand` and friends per brand | Not used. One palette for every brand |

Rules:

1. Never write a colour literal in a component or a screen CSS file. Use a token class (`text-danger`, `bg-ok-bg`) or a CSS variable (`var(--primary)`). Charts use `ui/chartColors.ts` (`CHART_PRIMARY`, `CHART_SERIES`, and others).
2. Semantic colours carry meaning. Do not use `danger` for decoration or `brand` for a state.
3. A new colour is a new token, added in `tokens.css` (POS) and mapped in `erp.css` (Backoffice), with a contrast check. The contrast test for token pairs is `apps/backoffice/src/lib/uiTokensContrast.test.ts`.
4. The older utility names `gray-*` and `gold-*` still exist in the Backoffice and are mapped onto the blue palette so older screens look right. Do not use them in new code. Use `paper-*` and `ink-*`.
5. Tailwind only emits classes it can see as whole strings. Do not build class names by joining strings (`bg-${tone}`). Use a lookup table, as `components/ui/tone.ts` does.

## 10.2 Breakpoints: use rem

Tailwind v4 sorts a breakpoint written in px before the built-in ones, which are written in rem. A px breakpoint can therefore land in the wrong place in the generated CSS and lose to a rule that should have been weaker. Write every custom breakpoint and every media query in rem (for example `@media (max-width: 48rem)` or `min-[37.5rem]:`). Older code does not follow this yet: px media queries remain in `erp.css` (1023px, 767px) and in several screen CSS files (639px, and 390px in `syncReview.css`), and some class variants still use px (for example `min-[440px]:` and `max-[1450px]:`). Do not copy them; convert one to rem when you touch it and check that the layout still holds.

## 10.3 The Backoffice component kit (`apps/backoffice/src/ui/`)

| Component | File | Use |
|---|---|---|
| `PageHeader` | `PageHeader.tsx` | Page title, subtitle, count, meta line, actions and tabs |
| `ListTitle` | `ListTitle.tsx` | Title row of a list card with the count "(1.250)", a description and actions |
| `FilterBar` | `FilterBar.tsx` | One bar of filters, with date presets, an "Atur ulang filter" reset and a right side for actions |
| `DataTable` | `DataTable.tsx` | The table: typed columns, right alignment, sticky and hideable columns, sortable headers, grouped headers, loading skeleton, caption for screen readers |
| `Pagination` | `Pagination.tsx` | "Menampilkan 1–25 dari 312", numbered pages, rows per page (25, 50, 100) |
| `Tabs` | `Tabs.tsx` | Variants `pill`, `underline` (level 1 under a page header) and `sub` (level 2). Arrow keys, Home and End move focus |
| `StatTiles` | `StatTiles.tsx` | A responsive grid of summary tiles as a description list |
| `Card` | `Card.tsx` | A surface container |
| `Button`, `IconButton` | `Button.tsx`, `IconButton.tsx` | Actions. `Button` has `primary`, secondary and other variants, sizes, and a `loading` state. Both are larger on narrow screens |
| `Field`, `Input`, `Textarea`, `Select`, `ListSearch` | `Field.tsx` | Form fields with label, hint and error wiring |
| `Switch` | `Switch.tsx` | On/off setting with a label |
| `Badge`, `StatusBadge` | `Badge.tsx`, `StatusBadge.tsx` | Status: colour plus icon plus word. `StatusBadge` maps a typed status key to a tone |
| `MessageStrip` | `MessageStrip.tsx` | Inline message in four tones with an icon. Roles `note`, `status` or `alert` by tone |
| `DisabledHint` | `DisabledHint.tsx` | The reason next to a disabled button (`aria-describedby`) |
| `EmptyState` | `EmptyState.tsx` | The "Belum ada ..." placeholder with an optional action |
| `Toast` (`useToast`) | `Toast.tsx` | Short success messages. Tones `ok`, `info`, `warn` only |
| `Modal`, `SlideOver` | `Modal.tsx`, `SlideOver.tsx` | Dialog and side panel. Escape closes the top layer. Focus is trapped |
| `ConfirmDialog` (`useConfirm`) | `ConfirmDialog.tsx` | Ask before something irreversible. Default focus goes to Cancel for a danger tone |
| `SaveBar` | `SaveBar.tsx` | Sticky bottom bar of a form: count of unsaved changes, list of what changed, save and discard, status |
| `ExportButton`, `ImportExportMenu` | `ExportButton.tsx`, `ImportExportMenu.tsx` | Export (CSV, XLSX) and import entry |
| `PrintSheet` | `PrintSheet.tsx` | Print layout in a hidden portal |
| `OutletChecklist` | `OutletChecklist.tsx` | Pick several outlets |
| `Avatar` | `Avatar.tsx` | Initials |
| Helpers | `cn.ts`, `focus.ts` (`focusableIn`, `useFocusTrap`), `overlayStack.ts`, `groupRuns.ts`, `pageList.ts`, `presetRange.ts`, `wrapMoney.ts`, `useHorizontalOverflow.ts`, `chartColors.ts` | Small shared helpers |

Overlay order: `OVERLAY_Z` in `ui/overlayStack.ts` sets one shared stack: modal 50, slide-over 55, confirm 60, toast 70. A slide-over opened over a modal knows it is on top without the two components knowing each other. Use these constants, not new z-index numbers.

Larger shared pieces outside the kit: `components/ImportDialog.tsx`, `components/ImportExportBar.tsx`, `components/Skeleton.tsx`.

## 10.4 The POS component kit (`apps/pos/src/components/ui/`)

| Component | Use |
|---|---|
| `Sheet` (`sheetLayers.ts`) | The container for every slide-over: variants `center`, `side`, `full`, with a z-order (`40`, `50`, `60`, `70`). Backdrop and soft-keyboard behaviour are covered by `Sheet.test.tsx` and `Sheet.keyboard.test.tsx` |
| `ConfirmDialog` | Confirm a destructive or irreversible step |
| `Toast` (`toastController.ts`) | One short confirmation at a time, for confirmations only. Never for something the cashier must act on |
| `Banner` | A persistent notice with at most one action. For things the cashier must act on |
| `Chip` | Category, size and amount chips (44 dp minimum) |
| `Money` | Money display in tabular figures |
| `Stepper` | Quantity control (48 dp buttons) |
| `StatusBadge`, `tone.ts` | Colour plus icon plus word, from the eight tones: neutral, brand, ok, warn, danger, info, promo, reward |
| `Button` | Buttons, including the solid danger variant that uses `bg-danger-solid` |
| `icons.tsx` | The icon set |

Other POS building blocks you will use: `components/SyncStatus.tsx` (the connection sheet), `components/QueueGuardLine.tsx` (the unsynced-count line shown before sign-out and similar steps), `components/Skeleton.tsx`.

## 10.5 Procedure: add a component

1. **Look first.** Search the kit and the screens (`grep -r "<ComponentName"`) for something that already does the job. Many "new" components are a prop on an existing one.
2. **Decide where it lives.** A component used by one screen stays in that screen's folder. A component used by two or more screens moves to the kit (`ui/` for the Backoffice, `components/ui/` for the POS). A component that both apps need is rare: it would have to live in a package, and the SA decides.
3. **Write it with tokens.** Token classes only. No colour literals. Tailwind classes as whole strings. rem for breakpoints. Use `cn(...)` to join class names.
4. **Make it accessible by default.** A real `<button>` for actions, a visible label for every control, icon plus text for state, a focus ring (use the existing `focus-visible` classes), a hit area of at least 24 px on the Backoffice and 48 dp on the POS. Dialogs use the overlay stack and the focus trap.
5. **Type the props** and document the one-line purpose above the component, as the existing kit does.
6. **Test it.** Backoffice component tests run in Vitest, and several render to a string (see `kit.test.tsx`, `sharedPieces.test.tsx`). Test the logic and the markup that matters (roles, labels). Add a browser scenario if the component changes a flow.
7. **Check both widths and states.** Empty, loading, error, long text, 200 percent text size, 320 px wide on the POS side.
8. **Compare with the mock-up** if there is one (chapter 12, section 12.4).
9. **Do not break the other app.** Code under `ui-tokens`, `types` or `printer` is imported by both apps (`sync` is POS only). Run the tests of both.

## 10.6 Motion and surfaces

- Animate `transform` and `opacity` only. A motion guard test (`apps/pos/src/motionGuard.test.ts` with `motionGuard.allowlist.json`) scans both apps and `packages/ui-tokens` (CSS and TypeScript class names) and fails on a new hit such as `transition-all`. The allowlist is a ratchet: it may only shrink. Do not add to it, and when you remove a hit, lower that file's count in the list (the test also fails if the count is too high).
- `prefers-reduced-motion` makes animation near-instant everywhere, except loaders (a frozen spinner would look like a hang).
- `prefers-reduced-transparency` makes the blurred bar solid.
- Blur: one layer per app, never inside a scroller, sheet, drawer, toast or dialog.
