# Pencapaian Mingguan (weekly bottle targets vs sales) - spec (2026-12-16)

Status: **approved by the owner with all 7 suggested answers** ("Approve, build it", 2026-12-16).
Mock-up (invented outlets and numbers): `2026-12-16-pencapaian-mingguan/mockup.png` (source `mockup.html`).

## What it is and why

A new Backoffice report under Laporan > Analisis penjualan. For one month it shows, per outlet and per
Monday-Sunday week, the bottle target, the bottles sold and the percentage, with a total over all outlets. The
data analysis users want this in the Backoffice, above all the day-group split: S-K (Senin-Kamis), J (Jumat),
S (Sabtu), M (Minggu). The sold bottles come from the sales themselves, so nobody types a number at closing.

## Questions for the owner (each has a suggested answer)

**1. Which sizes count as a bottle?** Today's catalogue has 375 variants but only 19 size labels, so you decide
per size, not per variant. Suggested:

| Counts as a bottle (90 variants) | Variants | Does not count (285 variants) | Variants |
|---|---|---|---|
| 100ml EXTRAIT DE PARFUM | 13 | 10ml ATOMIZER | 27 |
| 100ml PARFUM INTENSE | 12 | 15ml GLASS MAN | 7 |
| 110ml EXTRAIT DE PARFUM | 15 | 15ml GLASS WOMAN | 10 |
| 110ml PARFUM INTENSE | 15 | 15ml GLITTER | 4 |
| 120ml EXTRAIT DE PARFUM | 14 | 15ml LEATHER | 7 |
| 120ml PARFUM INTENSE | 12 | 2ml EXTRAIT DE PARFUM | 30 |
| 110ml HAMPERS EXT | 1 | 2ml PARFUM INTENSE | 26 |
| 110ml HAMPERS PERFUME | 1 | Satuan (not for sale) | 174 |
| 120ml HAMPERS EXT | 1 | | |
| 120ml HAMPERS PERFUME | 1 | | |
| 15ml GIFT SET BOX (one box = 1, also "ISI 5") | 5 | | |

A bundle counts as 1: its large bottle counts, its atomizer and vial do not.

**2. Do free bottles count?** A free item from a promotion (buy X get Y, spin wheel prize). Suggested: **no**,
the target is about bottles sold.

**3. Refunds.** Suggested: the bottle comes off on the **day of the refund**, from the outlet that sold it, so a
finished week never changes afterwards. This matches how Ringkasan treats refund *money*. Ringkasan's "Produk
terjual" works differently: it takes returned units off the original *sale* day. The two counts can therefore
differ slightly. Voided sales are never counted.

**4. Who edits targets?** Suggested: admins and managers set to "Semua Outlet". Other managers see only the
outlets they cover and cannot edit. Cashiers never see the report.

**5. How do this month's targets get in?** There is no file to import. Suggested: **type them once** in a grid
(one row per outlet, four numbers), then use "Salin dari bulan lalu" every month after. No CSV import is built.

**6. Outlets without sales on our POS yet.** Suggested: leave them out of the table and the total, with one line
under the table: "n outlet belum di POS" and a list. Their targets can already be filled in. An outlet that moves mid-month is counted **from its first sale on our POS**, both target
and sales, and shows "mulai 9 Des"; otherwise it would look far below target.

**7. An extra column view.** Suggested: besides the day-group filter, also offer "Kolom: Per kelompok hari",
which shows S-K, J, S and M side by side (second screen in the mock-up).

## How it works

**Target.** Per outlet and month: four daily targets (S-K, J, S, M) plus exact-date exceptions. A week or month
target is the sum over the real dates. An exception replaces that date only. Empty means "belum diatur"; 0 is a
real zero. Whole numbers of 0 or more.

**Weeks.** Monday-Sunday, clipped to the month (first and last week can be shorter).

**Actual.** Bottles sold per outlet and business day (the day its shift opened, as in the other reports), minus
bottles refunded that day. A day can go below zero when more comes back than is sold.

**Which days count.** Default view "S.d. hari ini": every day before today, plus today once the outlet has
closed its shift. Until then today's bottles are shown apart ("Hari ini berjalan: 11 botol, belum dihitung"), so
the percentage doesn't drop every morning. "Penuh" compares with the target of the whole period. "Today" follows
each outlet's own timezone. If an outlet runs two shifts a day, today also counts in the gap between them, and
stops counting while the second shift is open.

**Percentage.** Sum of actual / sum of target, never an average of percentages. Zero or missing target shows
"-", never 0%. If an outlet in the table has no target, the total shows "n outlet belum diatur" instead of a
percentage that silently leaves it out. The words stand once under the outlet name; its cells show a dash.

**Filters.** Bulan, Minggu, Kelompok hari, Target (S.d. hari ini / Penuh), Kolom. The outlet follows the choice
in the header, like the other reports. One difference: a manager who covers several outlets sees them all here.

**Target editor.** "Atur target" opens a grid with all active outlets (plus an inactive one that has
sales or a target that month, or its missing target would blank the total with no way to fix it), a live week and month sum, exceptions per
outlet, and "Salin dari bulan lalu", which copies the four daily numbers but not the exceptions and fills only
outlets that are still empty. If someone else saved in the meantime, the save is refused with a message and
nothing is overwritten. The last editor and time are kept.

**Size setting.** "Ukuran botol", next to the target editor, same people. New sizes from the ERP appear as "belum
diatur": not counted, with a warning on the report until someone chooses. A change also applies to past months.

**Export.** CSV and XLSX of the table as shown.

## Approaches considered

- **Bottle setting:** per size label (suggested) / per variant / a fixed millilitre rule. A sale line stores the
  product and the size text, not a variant id, so a size setting matches sales directly and needs 19 choices, not
  375. A millilitre rule would drop the 15ml gift sets. The setting is ours; the ERP pull never writes it.
- **Calculation:** the server returns target and bottles per outlet and day and the page adds them up (suggested)
  / the server calculates every view. At most about 40 outlets x 31 days, so filters answer instantly and the
  month / week / day-group rules stay in one tested place.
- **Getting targets in:** grid + copy from last month (suggested) / CSV import. See question 5.

## Technical outline

- Migration, next free number (0118 today): `outlet_bottle_targets` (outlet, month, four daily targets,
  exceptions as jsonb, version, updated by/at) and `bottle_sizes` (size label, counts or not, updated by/at),
  seeded with the list in question 1. Additive only, so rollback is a plain redeploy.
- Routes: read the month (`view_reports`, cashier role refused); read and save targets and sizes
  (`auth.CatalogueWide`, which is already exactly "admin or Semua Outlet manager"). No new permission key.
- The existing report scope holds one outlet or all. This report needs a set (a manager's covered outlets), so it
  gets its own scope step; the shared one stays unchanged.
- The day, week and target rules are a pure TypeScript module with tests. Reference case: daily 12/15/20/18 gives
  451 for October 2026 and 101 for a full week. No real outlet's targets or sales go into this repo.
- Not touched: POS app (no OTA), sync, stock, existing reports.

## Done when

- Seeded sales on the local stack (bundle, refund on another day, cross-outlet return, void, free item, open and
  closed shift, mid-month start) give the expected matrix.
- A month over all outlets is fast on the load-test copy.
- A manager with ticked outlets sees only those and cannot save; a cashier gets nothing, also by direct request.
- The page matches the mock-up at 1024, 1366, 1440 and 1920 px.

## Not included

Achievement history from before an outlet moved to our POS, targets in Rupiah or per cashier, and
notifications.
