# 3. Accounts, roles and outlets

**In short:** the server knows three roles (`admin`, `manager`, `cashier`). A manager's power comes from a
list of permissions and a set of outlets (coverage). The Backoffice offers four ready-made access profiles.
You ask the SA for staging accounts; the password is handed over privately and never written down.

## 3.1 Roles

| Role | Signs in to | What it is |
|---|---|---|
| `admin` | Backoffice, POS | Full access. Bypasses permission checks (`backend/internal/auth/permissions.go`). Only admins reach user management, custom roles, the error log and the ERP admin routes. |
| `manager` | Backoffice, POS | Has only the permissions ticked on the account, and only the outlets in its coverage. |
| `cashier` | POS only | Sells at exactly one outlet. The Backoffice refuses a cashier at sign-in. By default a cashier may void a sale in the shift that is open on the POS (`void_own_shift`). |

Custom roles in the Backoffice ("Manajemen Role" tab under "Pengguna") are **templates**. A user has no
link to a custom role, so editing a role later does not change users who were given it.

## 3.2 Access profiles (Backoffice, "Pengguna" > add user)

These shortcuts fill the existing role, permission and outlet fields. Source:
`apps/backoffice/src/screens/users/accessProfiles.ts`.

| Profile | Role | Permissions | Outlet scope | Use it to test |
|---|---|---|---|---|
| Sales | `cashier` | `void_own_shift` | one outlet | The cashier on the tablet |
| Manager Area (SPV) | `manager` | `view_dashboard`, `view_transactions`, `view_reports`, `manage_sales_staff`, `view_login_history`, `manage_customers`, `process_refund`, `void_any`, `manage_stock_count`, `request_stock` | one or several assigned outlets, with a main outlet | A supervisor: refunds, voids, counts, requests |
| Data Analyst | `manager` | `view_dashboard`, `view_transactions`, `view_reports` | assigned outlets | Read-only reporting; a manager who can still sign in on the POS |
| Admin | `admin` | none listed (full access) | all outlets | SA only |

## 3.3 Permissions

The permission picker offers 17 permissions (as of this commit). The server enforces them in route groups
(`backend/internal/server/server.go`) and in handlers.

| Permission | Backoffice label | What it opens |
|---|---|---|
| `view_dashboard` | Lihat Dashboard | "Ringkasan" screen. UI only: the summary data is readable by any signed-in user, scoped to the active outlet. |
| `view_transactions` | Lihat Transaksi | "Laporan" > "Transaksi" tab. UI only; `GET /orders` is open to any signed-in user, scoped to the outlet. |
| `view_reports` | Lihat Laporan | The report tabs and exports. |
| `manage_products` | Kelola Produk | Product, category and bundle writes. Also needs "all outlets" coverage (catalogue-wide). |
| `manage_customers` | Kelola Pelanggan | "Pelanggan" screen. The server also requires it (or admin) for the customer list, detail and edit routes; cashiers use the phone-only lookup on the POS. Deleting a customer is admin-only. |
| `manage_outlets` | Kelola Outlet | Create and edit outlets. A non-admin may edit only an outlet in its coverage. |
| `manage_promotions` | Kelola Promosi | "Promosi" screen and its writes. |
| `manage_settings` | Pengaturan | "Pengaturan" screen, OTA publish. |
| `process_refund` | Proses Refund | Refund and cross-outlet return routes. |
| `void_any` | Batalkan Transaksi | Void routes in the Backoffice (within the void window) and replacement on the POS. |
| `void_own_shift` | Batalkan Transaksi Shift Sendiri | Cashier voids a sale in the open shift (POS). |
| `manage_inventory` | Kelola Gudang | "Inventori" tabs, "Persetujuan Stok", warehouses, transfers, Stok Masuk/Keluar. |
| `manage_stock_count` | Stock Count | Stock count ("Opname") routes. |
| `request_stock` | Ajukan Permintaan Barang | "Permintaan Barang" and "Retur ke Gudang". |
| `resolve_sync_review` | Tinjauan Sinkron | "Tinjauan Sinkron" screen (all outlets). |
| `manage_sales_staff` | Kelola Sales | "Tim Sales" screen. |
| `view_login_history` | Lihat Riwayat Login | "Riwayat Login" screen (covered outlets). |

Two more Backoffice screens are admin only: "Integrasi ERP" and "Log Kesalahan" (error log).
"Log Pencarian Outlet Lain" (cross-outlet lookup log) and "Pengguna" (users) are admin only on the server.
A manager who has `manage_users` ticked in the UI sees "Pengguna" but the server still refuses; that was an
open UI finding (not re-verified).

**Design facts that are not bugs.**

- `GET /orders`, `GET /reports/dashboard`, shifts, stock counts, cash flows and discount codes are readable by
  any signed-in role, limited to its outlet. This is by design (`server.go` comments).
- There is no permission gate on manual discount, and no PINs. These are owner decisions.

## 3.4 Outlet coverage

Owner rules (`docs/plans/2026-11-23-multi-outlet-coverage-design.md`, HANDOFF decisions):

- A manager covers one outlet, a chosen set, or "Semua Outlet" (all outlets, including future ones).
- A cashier covers exactly one outlet.
- "Semua outlet" means every outlet for every admin, whether the admin has a home outlet or not. A save with
  no outlet chosen must ask the user to pick.
- A manager or cashier with no outlet is blocked.
- Catalogue-wide actions (shared product catalogue, bottle targets and bottle sizes) need an admin or a
  "Semua Outlet" manager (`RequireCatalogueWide` in `backend/internal/middleware/`).

How the server applies it (`backend/internal/middleware/middleware.go`, `RequireAuth`):

- The request header `X-Outlet-Id` names the active outlet.
- For an admin or an all-outlets manager the header must be a valid outlet UUID. Anything else, including
  the word `all`, gets 400. No header means the combined view.
- For a manager with limited coverage, the header must be in coverage, or the answer is 403 "outlet not
  permitted". The same applies to an `outletId` query parameter that names an uncovered outlet.
- A cashier's outlet comes from the token.

## 3.5 Rights changes take effect at once

Each access token carries a rights version (`pv`). The server compares it with the current version on every
request (`backend/internal/auth/permversion.go`, cached in Redis for 2 minutes, with Postgres as the
authority).

- A stale token gets **401 "token revoked"**. The client then refreshes and retries.
- If the lookup fails, the answer is **503** with `Retry-After`.
- Deleting a user who has an open shift is refused with 409 (`auth.ErrOpenShiftDelete`).

Older notes say a removed permission keeps working for up to 15 minutes. That is out of date. Test the
current behaviour (`QA-AUTH-04`).

## 3.6 Tablet binding and "Lepas terminal"

A POS install registers itself with the server (`POST /pos/devices/register`, table `pos_devices`). The
device gets a short code that becomes the prefix of its receipt numbers. The first sign-in binds the tablet
to an outlet.

- A bound tablet can sign out only through **"Lepas terminal"** (release terminal) in "Pengaturan" on the
  tablet.
- "Lepas terminal" is guarded: it stays disabled while items wait to be sent or a review item has no owner
  stamp (`apps/pos/src/lib/queueGuard.ts`).
- The Backoffice "Pengaturan" > "Tablet POS" tab lists tablets and their app version. A tablet on an old APK
  shows "Perlu APK baru" (needs a new APK).

## 3.7 Getting test accounts

The SA creates one staging Backoffice account per person, with the least role the tests need, and hands the
password over privately. The handbook never contains credentials.

Ask in a private message to the SA. For each account say:

1. Which profile (Sales, Manager Area (SPV), Data Analyst, or a custom permission list).
2. Which outlets (one, several, or all).
3. Which tests it is for.
4. When you will stop using it, so the SA can disable it.

Typical set for a full pass:

| Account | Profile | Needed for |
|---|---|---|
| QA cashier | Sales, one outlet (outlet A) | Sales, offline, refund request, void own shift |
| QA cashier 2 | Sales, a different outlet (outlet B) | Cross-outlet return, outlet isolation |
| QA supervisor | Manager Area (SPV) with `manage_inventory` added, outlets A and B | Refund, void, approvals, counts, stock documents |
| QA second approver | Manager Area (SPV) with `manage_inventory` added; approvals also need the `manager` role in the approver-roles setting (default: admins only; ask the SA) | Two-person rule on stock documents |
| QA analyst | Data Analyst | Report access limits |
| QA all-outlets manager | manager, "Semua Outlet" | Catalogue-wide limits |

The SA keeps admin. Admin steps in this handbook say "ask the SA".

Two-person rules need two different accounts. A user who touched a stock document cannot approve it, and
the submitter cannot reject their own document (use "batalkan", cancel).

## 3.8 Account hygiene

- One person, one account. Do not share logins.
- Never use an admin account for tests that can lock an account. Use your own test account.
- If a password is exposed, tell the SA at once so it is reset.
