# 9. Design direction

In short: there are two looks and two rule sets. The POS tablet uses "Kertas & Emas" (Paper & Gold): a warm, quiet, high-contrast counter tool where gold means "the next action". The Backoffice uses one blue look with the Poppins font for every brand, and follows a written set of rules, called here "the Backoffice design rules", for page structure, behaviour, writing and accessibility. Customer pages (rating page, digital receipt page) keep "Kertas & Emas". Nothing has a dark theme.

This chapter is the one to read before you plan, build, change or review a screen. The Backoffice design rules are in the private supplement (ask the SA).

## 9.1 Scope: which rules apply where

| Surface | Look | Rules |
|---|---|---|
| POS tablet (`apps/pos`) | "Kertas & Emas" with brand colour per brand | The POS UX direction (`docs/plans/2026-10-27-pos-ux-direction.md`) and the layouts set in "Tata Letak Kasir" |
| Backoffice (`apps/backoffice`) | The blue look, Poppins, one look for every brand (only the name and logo differ) | The Backoffice design rules (private supplement, ask the SA) |
| Customer pages (rating page, digital receipt page, rendered by the backend) | "Kertas & Emas" brand pages | Their own brand pages. The accessibility rules of the Backoffice design rules apply |

Owner decisions that hold everywhere:

| Decision | Detail |
|---|---|
| No dark theme | Light only. A dark theme can look premium in a mock-up and fail on a glossy tablet in a lit shop (D-12) |
| No PINs in new work | No PIN for deletes, approvals or any Backoffice action. One older POS flow (transfer receive approval) still has a PIN and must not be extended (chapter 2, section 2.8) |
| No permission gate on manual discount | Every cashier may use "Diskon manual" (D-11) |
| Visual changes are compared with their mock-up | Before release, render the mock-up and the build side by side (chapter 12, section 12.4). This is the design-fidelity rule |
| The look follows tokens | Never hard-code a colour |

## 9.2 The POS look: "Kertas & Emas"

The POS direction is documented in full in the plan file. These are the rules a developer needs daily.

**Idea.** A cashier repeats the same five-tap sale all day, standing, often one-handed, under shop lighting, sometimes offline. The screen must be scannable at arm's length. Dense and quiet beats expressive. The only gold on screen is the thing you tap next.

**Colour meaning.**

| Token group | Meaning | Value (Mandalika) |
|---|---|---|
| `paper-0/1/2` | Surfaces: background, cards, sheets | `#fbf9f5`, `#f3efe7`, `#e9e3d8` |
| `ink-900/700/500` | Text: body, secondary, hints | `#1a1008`, `#4a3f33`, `#7a6f62` |
| `brand` | The next action and the brand: Bayar bar, Konfirmasi, selected chip, logo. Nothing else | `#b07d18` |
| `ok` | Success, synced, online, healthy stock | `#1f7a4d` |
| `warn` | Attention, degraded but safe: offline (sales safe), low stock, queued | `#b45309` |
| `danger` | Blocked, lost, negative: out of stock, needs review, refund, destructive buttons | `#b42318` |
| `info` | Updating, informational | `#1d4ed8` |
| `promo` | Any discount line | `#6d28d9` |
| `reward` | Anything free: loyalty gift, BXGY gift, free bundle item | `#0f766e` |

Rules: gold never encodes a state, and a state never uses gold. A badge is colour plus icon plus word, never colour alone. `ink-500` is allowed only on `paper-0` or white; on `paper-1` use `ink-700`. When the cart is empty the pay bar reads "Pilih produk" in ink on paper, so gold always means "you can pay now".

**Touch and type** (Android tablet, 10 to 11 inch, landscape, about 1280 by 800 dp):

| Element | Rule |
|---|---|
| Any tappable control | At least 48 by 48 dp, at least 8 dp gap |
| Primary action (Bayar bar, Konfirmasi) | 64 dp tall, full width of its column |
| Chips, steppers, header controls | 44 to 48 dp |
| Remove on a cart line | Never a bare glyph: a 48 dp hit area |
| Body text | 16 sp. Nothing below 12 sp. Sizes in rem, never a fixed tiny size such as `text-[10px]` |
| Money | Tabular figures everywhere (`font-variant-numeric: tabular-nums`, the `tnum` utility) |
| Font | System Roboto on Android. No web font download on a tablet that may be offline |
| Radii | 12 for controls, 16 for sheets, 22 for chips, 24 for floating panels |
| Motion | Short sheet slides (150 to 200 ms), no decoration. Animate transform and opacity only. Reduced motion is honoured |

**Structure of the cashier screen.** Always visible: header strip, catalogue, cart column. One tap away: sheets (variant, line, promo, customer, checkout, connection). Keep them shallow: the code allows a stacked sheet (the customer profile opens over the customer picker), so add a second level only when the task needs it. Hidden in the menu: history, receipts on this tablet, recap, cash in and out, stock, printer, display, terminal, sign-out. Things that must never interrupt a sale (engine toasts, transfer prompts) become a badge on the menu button, a line in the connection sheet, or a dismissible banner shown only when the cart is empty.

**Offline status.** One chip shows the combined state of the connection and the queue. Every queued sale shows its own state: "Tersimpan di tablet" (saved on the tablet), "Terkirim" (sent), "Perlu ditinjau" (needs review). Controls that need the network are locked with a reason ("Butuh internet"), never only an error after the tap. The full matrix is in the plan, section 3.5.

**Materials.** Surfaces use the utilities in `packages/ui-tokens/materials.css`. Nothing the user reads over content is see-through: dialogs, sheets, drawers, toasts and the cart column are solid. Blur exists only on the one chrome layer that content scrolls under, and the budget is one blurred layer per app (on the POS, the header and category band over the product grid).

## 9.3 The Backoffice look: blue, Poppins, every brand

On 2026-12-17 the owner switched the Backoffice from "Kertas & Emas" to a blue look, with the redesign released as one change. It replaced the earlier look for the Backoffice only.

| Item | Value |
|---|---|
| Palette | `#19293B`, `#253E51`, `#416E8B`, `#6F9FBC`, `#CBDAE6` |
| Token block | `apps/backoffice/src/erp.css` (`:root` and `@theme static`) |
| Font | Poppins, self-hosted (weights 400, 500, 600, 700) from `apps/backoffice/public/fonts/` |
| Digits | The digits 0 to 9 are drawn with Roboto under the Poppins name, because Poppins has no tabular figures and money columns would not line up. Letters and symbols stay Poppins |
| Brands | One look for all three. Only the name, tagline and logo change (`apps/backoffice/src/lib/brand.ts`) |
| Theme | Light only |
| Radius | Small: 6 px base (`--radius: 0.375rem`) |

Key colours from `erp.css`:

| Token | Value | Use |
|---|---|---|
| `--background` | `#f5f8fa` | Page background |
| `--foreground` | `#19293b` | Body text |
| `--primary` | `#416e8b` | Primary buttons and active elements |
| `--sidebar` | `#19293b` | The menu |
| `--destructive` | `#c0392b` | Danger |
| `--success` | `#167249` | Success |
| `--warning` | `#8a5900` | Warning |
| `--ring` | `#6f9fbc` | Focus ring |

`erp.css` maps the shared component vocabulary onto this palette (`paper-*`, `ink-*`, `brand`, `ok`, `warn`, `danger`), so shared components such as buttons and badges look blue without changes. The Backoffice still imports `packages/ui-tokens`, and `erp.css` overrides it, so a token name from the POS may carry a different value in the Backoffice. When in doubt, read the value in `erp.css`.

## 9.4 to 9.13 Backoffice design rules

Private supplement (ask the SA): the Backoffice design rules (page types, header and context, filters, tables and numbers, actions, messages and states, entering data, writing, accessibility and tested widths).

## 9.14 Customer pages

The rating page and the digital receipt page are rendered by the backend and open from a link on a customer's phone. They keep the "Kertas & Emas" brand look (the page designer "Halaman Struk Digital" in the Backoffice shapes the receipt page). Follow the accessibility rules of the Backoffice design rules. Show customer data with the privacy rule: no more than the last four digits of a phone number. The page's Content Security Policy is `default-src 'none'` with inline styles only (`backend/internal/receiptlink/page.go`), so the page cannot run script. A switch such as the problem tags at one to three stars is therefore done in CSS.

## 9.15 Review checklist

Private supplement (ask the SA): the Backoffice design review checklist.
