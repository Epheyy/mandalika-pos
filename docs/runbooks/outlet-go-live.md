# Runbook: outlet go-live (opening stock)

Each real outlet goes live one at a time. Its opening stock is the shelf count from a
**go-live opname** (Backoffice, Stok Opname, Jenis opname `Go-live`). When that count
completes, the POS sends it to the company ERP as `opening`, once per outlet.

## The five steps

1. POS: the outlet has no test sales or stock movements that should not reach the ERP. If it has,
   clear them before step 3 (they are held in the outbox and would be sent once the ERP takes the
   outlet over). This holds whether real go-live runs on a fresh database or the current one; the
   go-live count's warning shows what is there.
2. ERP admin: zero the outlet's FG stock (QTY 0 import) and assign the outlet to the POS client
   ("Outlet stok").
3. Outlet staff: shelf count -> Stok Opname type Go-live -> submit -> supervisor approves.
4. Check the ERP outbox for that outlet (all delivered; a dead row needs a manual Retry in the ERP outbox
   screen before it counts as delivered), then compare `GET /outlets/{code}/stock` with
   POS stock per product.
5. Start selling.

| Step | Who |
|---|---|
| 1 | POS admin / supervisor |
| 2 | ERP admin |
| 3 | Outlet staff count and submit; supervisor approves |
| 4 | Supervisor, with the ERP admin |
| 5 | Outlet staff |

The create form shows a short Indonesian version of these steps as `Daftar go-live`.

## What the warning means

When you pick `Go-live` for an outlet, the form checks that outlet and may show a warning. It never
blocks; it is there so you look before you continue.

- `Outlet ini sudah punya opname go-live.` The outlet already has a go-live count that is not cancelled.
- `Outlet ini sudah punya {n} pergerakan stok.` (`1000+` when there are 1000 or more.) Test sales or
  other movements are already in the outlet's history.
- `{m} dokumen ERP belum terkirim.` ERP documents of the outlet are still waiting to be sent.

All of these are sent to the ERP once the ERP takes over the outlet. Documents for an outlet the
ERP has not taken over are held and retried every 5 minutes, then all sent once the ERP admin assigns
the outlet. The ERP refuses documents older than 6 months. If the warning lists things that should
not reach the ERP, clear them first (step 1).

## Cancel a go-live count

A go-live count that is `Direncanakan` or `Sedang Berjalan` can be cancelled with the red cancel button
on its row in Stok Opname. A cancelled go-live does not use up the outlet's one go-live, so you can
create a new one. A second go-live while the first is still planned, or already in progress, is
refused with the same 409 (the outlet already has a go-live count); cancel or finish the first one.

## A completed go-live cannot be repeated

An outlet gets one go-live. After one is completed (or waiting for approval), creating another is
refused with `Outlet ini sudah punya opname go-live.` Use a normal (Biasa) count for later
corrections.

Once the go-live count is completed, a Stok Masuk/Keluar document cannot be backdated to the go-live day or earlier (the server refuses it); the same applies to any later completed or still-open stock count.

A go-live count with no differences sends nothing to the ERP but still uses the outlet's one go-live.
That is correct: ERP stock already equals POS stock when nothing is undelivered.

## Backdating (phase 2, live)

A Stok Masuk/Keluar document may be dated up to 7 days back, in the outlet's own timezone. The date can
never be on or before the last completed count of the outlet, or the start day of a count that is still
open, and a backdated document always waits for approval. Nothing here is needed for go-live.
