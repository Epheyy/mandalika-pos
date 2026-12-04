# Store-to-warehouse returns (Retur ke Gudang, slice 3 of the post-Stock-In/Out order): design spec

Status: **APPROVED** by the owner 2026-12-04 ("Approve the spec", typed in the slice session). Slices 1 and 2 are live (inventory reports; min/max).
Tags: **[OWNER]** = the owner decided; **[CLAUDE]** = my call, open to correction.

## 1. Why

Outlets send goods back to the warehouse (damaged, wrong item, overstock, near expiry), but the POS has
no document for it. Today it is done as a hand-made transfer or a Stok Keluar write-off, which loses the
reason, skips approval, and lets the same item leave stock twice (written off at the store AND received at
the warehouse). Slice 3 adds one Retur document, store side, that moves stock out of the outlet once, holds
it as "returns pending", and lets the warehouse check each line in as good, damaged or missing.

## 2. Decisions

- **[OWNER 2026-12-04] "Holding place first":** returned stock does not go straight into warehouse stock. It
  leaves the outlet into a returns-pending state; the warehouse checks it in; good items become warehouse
  stock, damaged ones are written off.
- **[OWNER 2026-12-04] Option A:** a Retur document wraps an outlet -> warehouse transfer. Reasons per line;
  approval with no PIN by an approver who covers the outlet; the outlet's stock drops once on send;
  warehouse check-in splits each line into Baik / Rusak / Hilang that must sum to the quantity sent; a
  Retur vs write-off guard; the outlet's stock-out goes to the ERP, the warehouse check-in stays in the POS.
- **[OWNER, task]** Reasons: Barang rusak, Salah kirim, Salah varian, Overstock, Barang tidak sesuai, Produk
  tidak layak jual, Produk cacat, Mendekati kedaluwarsa, Alasan lainnya. No PIN anywhere. Store side only.

## 3. Goals, non-goals, anti-goals

Goals
- A **Retur ke Gudang** document per outlet: lines (product, size, qty, reason, note), submit, approve or
  reject, send, warehouse check-in, with a full event trail.
- Returns pending visible at the warehouse (list of sent, not yet checked-in Retur) and as Dalam perjalanan.
- Each item leaves stock exactly once.

Non-goals
- No tablet (POS app) screen: Backoffice only, like Stok Masuk/Keluar. No OTA.
- No new stock location type and no change to the stock ledger kinds (option B dropped).
- No supplier return, no customer return (A18 covers those), no cost or value.
- No ERP warehouse documents (the ERP contract rejects warehouse locations today).
- The logistics app will later own deliveries; this slice does not try to plan pickups or vehicles.

Anti-goals
- An item counted twice: written off at the outlet and also returned; or received as good and also written off.
- Units that silently disappear (today a transfer shortfall is only flagged; a Retur must account for every unit).
- A PIN prompt.

## 4. Approaches considered

- **A. Retur document wrapping a transfer (chosen [OWNER]).** Reuses transfer send/receive, the ledger kinds
  transfer_out / transfer_in / transfer_cancel / write_off, the in-transit figures from slice 1 and the
  Permintaan Barang document pattern.
- **B. A new "returns" location type** in the ledger and ERP outbox. Exact, but changes the core stock model the
  logistics app will replace. Dropped.
- **C. Stok Keluar write-off at the outlet + Barang Masuk at the warehouse.** No link, no pending state,
  double-count risk. Dropped.

## 5. Behaviour

### 5.1 Status flow [CLAUDE]

`draft -> submitted -> approved -> sent -> checked_in`, plus `rejected` (from submitted, note required) and
`cancelled` (by the requester from draft/submitted/approved; by an approver from sent, before check-in).

- **Draft / submit:** an outlet user with the Permintaan Barang permission (`request_stock`) creates a Retur for
  one of their outlets and one warehouse, adds lines, submits. Numbering `RT-…` from `doc_sequences`.
- **Approve / reject:** an admin or a `receive_approver_roles` user who covers the outlet; never the submitter
  (four-eyes); reject needs a note. Always required, whatever `inventory_approval_required` says [CLAUDE] —
  a Retur can end in a write-off, like the Stok Keluar lines that need approval.
- **Send:** an approver or the requester sends the approved Retur. This creates the outlet -> warehouse transfer
  and sends it in one step: outlet stock drops by the line quantities (guarded: refused with a clear message if
  the outlet no longer has enough, nothing half-applied). The Retur is now **returns pending**; the warehouse
  sees the quantities as Dalam perjalanan.
- **Cancel after send:** an approver may cancel a sent Retur before check-in (for a mistaken send); the existing
  transfer cancel restores the outlet's stock.
- **Check-in (warehouse) [OWNER 2026-12-04]:** only an **admin or a Manajer with "Semua Outlet"**, and **never the
  person who created, approved or sent that Retur** (four-eyes), enters, per line, **Baik**,
  **Rusak** and **Hilang** (whole numbers >= 0) that must sum to the quantity sent; Rusak and Hilang need a note
  line on the document. Check-in is once; no partial check-in [CLAUDE].
- **The Retur owns its transfer [CLAUDE, after the builder check]:** the generic transfer Terima and Batal
  (`/transfers/{id}/receive`, `/cancel`, and their buttons on the transfer detail) refuse a transfer that belongs
  to a Retur with "Transfer ini bagian dari Retur RT-…; pakai Retur ke Gudang." Otherwise a plain Terima would
  count every unit as good and skip the write-off, and a plain cancel would leave the Retur stuck as sent.

### 5.2 Ledger, so each unit leaves once [CLAUDE]

| Step | Outlet | Warehouse |
|---|---|---|
| Send | `transfer_out` -qty (on hand drops once) | - (in transit, on nobody's hand) |
| Check-in | - | `transfer_in` +(Baik + Rusak); then `write_off` -Rusak, in one transaction, in that order |
| Hilang | - | transfer shortfall (received < sent, discrepancy reason "Hilang (retur)"), never credited |
| Cancel after send | `transfer_cancel` +qty | - |

So Baik ends as warehouse stock; Rusak arrives and is written off at the warehouse with its own movement;
Hilang never enters the warehouse and is visible as the transfer's variance. Nothing is written off at the
outlet for a Retur.

Builder notes [CLAUDE, after the builder check]: today's transfer receive opens its own transaction and is also
used by the tablets' sync, so check-in needs a transaction-scoped receive split out of it (a stock-guarded
refactor, reviewed as such, tablet behaviour unchanged). The warehouse has no write-off path today (warehouse
adjustments record `adjust`), so a small guarded warehouse write-off step is added for the Rusak quantity with
ledger kind `write_off`; it runs only inside check-in.

### 5.3 Retur vs Stok Keluar write-off (the guard)

- **Retur** = the item physically travels back to the warehouse. Use it for every listed reason, including
  "Barang rusak" and "Mendekati kedaluwarsa", when the goods are sent back.
- **Stok Keluar write-off** = the item is destroyed, used up, given away or lost **at the store** and never
  travels.
- Guards [CLAUDE]: (1) send re-checks outlet stock, so a write-off of the same units in between makes the send
  fail instead of double-deducting; (2) the Stok Keluar form shows a one-line hint on the out reasons
  `damaged` and `expired`: "Barang dikirim balik ke gudang? Pakai Retur ke Gudang."; (3) a Retur line can only
  be written off by the warehouse check-in (Rusak), never at the outlet.

### 5.4 ERP

- The outlet leg goes to the ERP exactly as today [CLAUDE, after the builder check]: `transfer_out` from the outlet
  (an OUT movement) with `ref.type` transfer and the transfer's SJ number. The contract has no note field and
  the SJ number is stamped by the shared send path, so the RT number and the return reasons are not sent now
  (the reasons could later go out as `reason:<code>` flags once the ERP team answers). The Retur stores its
  transfer, so the Backoffice links SJ <-> RT both ways.
- The warehouse leg (transfer_in, write_off at the warehouse) stays in the POS: every movement still gets an ERP
  outbox row, but warehouse rows are held because the contract rejects warehouse locations; they flush only if
  the ERP later accepts warehouse documents (part of the open question below).
- **Open question for the ERP team (does not block the build):** the owner wants check-in to match the ERP's
  hold status. Our ERP client only says outlet stock counts GOOD condition and excludes reject; we found no
  "hold" status in the contract or docs. Ask: (a) does the ERP have a hold/quarantine status for returned goods,
  (b) should POS send the check-in result (Baik / Rusak / Hilang) once the contract accepts warehouse documents,
  and under which kinds. Until answered, the mapping is Baik = GOOD (warehouse stock), Rusak = reject
  (written off), Hilang = loss (variance).

### 5.5 What the user sees

- **Produk & Stok > Retur ke Gudang** (new, next to Permintaan Barang): list with status chips (Draf, Diajukan,
  Disetujui, Dikirim, Diterima gudang, Ditolak, Dibatalkan), outlet filter (same scope rules as the other lists),
  search by number. Form: warehouse select, lines (product search, size, qty, reason select with the nine
  reasons, note; "Alasan lainnya" requires a note), actions per status. Detail shows the event trail and, after
  check-in, Baik / Rusak / Hilang per line.
- **Persetujuan Stok** lists submitted Retur with the other pending documents.
- **Warehouse:** a "Retur masuk" view, visible only to admins and "Semua Outlet" Manajer, lists sent Retur
  (returns pending) for every warehouse with a check-in form (Baik / Rusak / Hilang per line, live sum check
  "harus sama dengan jumlah dikirim"). A restricted Manajer sees only Retur of their covered outlets, in the
  outlet list, and cannot check in.
- Kartu Stok and Pergerakan show the movements under the transfer's SJ number, with a link to its Retur.
- "Kertas & Emas", light theme, matching Permintaan Barang and Stok Masuk/Keluar side by side at 1366 and 1440.

## 6. Constraints

- Migration: next free number at merge time (0114 today): Retur tables, `doc_sequences` kind `RT`, widen the
  `inventory_doc_events` doc_type CHECK; additive only.
- Reuse the transfer write path for send / receive / cancel (the only new deduct is the guarded warehouse
  write-off inside check-in); every file that touches
  `outlet_variant_stock` classified in `stockSeqAllowlist`; full `go test ./...`.
- Outlet scope via `scope()` / coverage; warehouse check-in permission as today's transfer receive at a warehouse.
- No PIN; no cost/value; light theme; Backoffice only; release backend first, then Backoffice.

## 7. Left to the builder

- Table shapes, whether the Retur stores its transfer id (like Permintaan Barang) and exact endpoint names.
- Tests must pin: every unit leaves once across send -> check-in (Baik/Rusak/Hilang) and send -> cancel; send
  refused without half-applying when outlet stock fell after approval; four-eyes; reject note; Baik + Rusak +
  Hilang = sent enforced server-side; a restricted Manajer cannot see or act on an uncovered outlet's Retur; the
  ERP outbox sends the outlet `transfer_out` and holds the warehouse `transfer_in` / `write_off` rows; the generic
  transfer receive/cancel refuse a Retur's transfer; check-in refused for the Retur's creator/approver/sender and
  for a restricted Manajer; the tablet transfer receive behaves exactly as before the refactor.

## 8. Release shape

Backend first (migration; the old Backoffice ignores the new endpoints), then Backoffice. No OTA.
Rollback: previous backend revision (additive migration). Retur sent but not checked in before a rollback stay
as ordinary in-transit transfers on the old backend. If the backend is rolled back and the OLD backend receives or cancels a Retur's transfer (the old code does not know the lock; a receive counts Rusak as good stock), then after restoring the new backend that Retur stays `sent` and is listed in Retur masuk, and its check-in and cancel answer 409. Closure: the owner decides what physically happened, then Claude corrects it with a reviewed one-off SQL (mark the Retur cancelled or checked-in to match, plus any write-off via the normal Stok Masuk/Keluar at the warehouse if Rusak needs removing). Avoid this by not receiving Retur transfers on the old backend during a rollback.

### What was chosen (built 2026-12-04)

- **Names:** tables `store_returns` / `store_return_lines`, doc_type `store_return`, numbers `RT-<year>-<5 digits>` (`doc_sequences` kind `RT`), screen `#/retur-gudang` (second tab "Retur masuk", `?tab=masuk`), gate `SR` (port 26493), migration `0114_store_returns.sql`.
- **Endpoints** (all under `/api/v1/inventory/store-returns`; every write needs `Idempotency-Key`): `GET` list, `POST` create, `GET/PUT /{id}`, `POST /{id}/submit`, `/approve`, `/reject`, `/send`, `/check-in`, `/cancel`. `Transfer.storeReturn {id, number, status}` is an optional read-only field; Persetujuan Stok lists submitted Returs.
- **Statuses:** `draft`, `submitted`, `approved`, `sent`, `checked_in`, `rejected`, `cancelled`. Approval is always required.
- **Ledger:** send = outlet `transfer_out`; check-in = warehouse `transfer_in +(Baik+Rusak)` then `write_off -Rusak`; Hilang is never credited and shows as the transfer shortfall (`Hilang (retur)`); cancel after send = outlet `transfer_cancel`. R6: the warehouse rows carry the TT number (the SJ number is on the outlet `transfer_out`).
- **Rulings:** R1 one line per SKU per Retur; R2 English reason codes in a CHECK; R4 the `inventory_doc_events` action CHECK is also widened (`sent`, `checked_in`), each DROP/ADD pair with its own guard allowance; R5 unconditional `-Rusak` write-off with a single pinned caller; R7 send pre-checks each line (nothing moves when short); R8 visibility and route groups; R9 copy; R10 cancel before send by the creator, after send by an approver; R11 one document-level check-in note, required when any Rusak or Hilang; R12 FK from line to product; R13 optional `storeReturn` on `Transfer`, plain Terima/Batalkan hidden and refused (409); R14 Retur masuk tab only for admin / "Semua Outlet" Manajer. Review rulings T5-G (send and cancel need `manage_inventory` on the approver path) and T5-H (half-apply rollback test).
- **Owner decisions:** "Holding place first"; option A; check-in = admin or "Semua Outlet" Manajer, never the Retur's creator, approver or sender.
- **ERP (§5.4):** only the outlet `transfer_out` (SJ number) reaches the ERP; the warehouse rows are inserted `pending` and held by the relay (`ERP belum menerima dokumen gudang`). The open question to the ERP team (a hold on warehouse documents) is still to be sent.
- **Local check:** `docs/qa/2026-12-04-store-returns-local.md`.
