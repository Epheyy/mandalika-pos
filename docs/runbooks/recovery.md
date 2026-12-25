# Recovery: the database is lost or damaged

Steps from "the database is gone" to "every tablet sells and sends again". Follow the order: several steps protect the
next one. The backup itself: [`backup.md`](backup.md). Commands are for Git Bash in the repository.

Keep the damaged database until everything here is done.

## Steps

**1. Tablets off the network.** Turn Wi-Fi and mobile data off on every tablet. They keep selling and keep their sales.
Never clear the app's data and never uninstall it. Nobody uses the Backoffice, and nobody presses "Kirim sekarang".

**2. Pause the ERP jobs.** Leave the backup schedule on.

```bash
for job in erp-relay erp-catalog-pull-incremental erp-catalog-pull-full; do  # the full one may not exist
  gcloud scheduler jobs pause $job --location asia-southeast2 --project mandalika-pos
done
```

**3. If the old database still answers, back it up into its own folder.** It may hold rows that the daily copy does not
(see steps 10 and 12): `RUNBOOK.md`, "Backups and restore".

**4. Choose a copy from before the damage** and check it (the time in the name is UTC):

```bash
export PATH="/c/Program Files/PostgreSQL/18/bin:$PATH"
gcloud storage ls -l "gs://mandalika-pos-backup-daily/**" --project mandalika-pos
mkdir -p ~/recovery
gcloud storage cp "gs://mandalika-pos-backup-daily/<name>" ~/recovery/ --project mandalika-pos
ops/backup/restore.sh --check <key file> ~/recovery/<name>
```

Compare the `sha256` line that it prints with the job's log or your monthly note
([`backup.md`](backup.md), "Compare the number before a restore"). Restore only when they are the same.

**5. Make a new, empty Supabase project**, with its Data API switched off. If the plan has no room, pause the staging
project, not the damaged one. No server may use the new database yet.

**6. Restore, then move the counters.** Use the session pooler address (port 5432) of the new project. `read -rs` keeps
the address out of the shell history: paste it and press Enter.

```bash
read -rs TARGET_DATABASE_URL; export TARGET_DATABASE_URL
ops/backup/restore.sh <key file> ~/recovery/<name>
scripts/db-after-restore.sh            # shows the old and new numbers, changes nothing
scripts/db-after-restore.sh --apply
unset TARGET_DATABASE_URL
```

The restore may stop once and print `ALTER DEFAULT PRIVILEGES` lines: run them on the new database and start it again.
Both scripts check the rights of the login role, not its name: use the new project's own login from that address. If one
refuses the role for its rights, stop and ask. The `createuser` steps in `backup.md` are only for a trial on your own
computer.
Without the counter step, order numbers, document numbers and tablet codes of the lost days would be given out a second
time. It moves order numbers up by 1,000,000, and document and transfer numbers by 10,000: enough unless more than that
were given out since the copy. It adds one placeholder tablet with a high code to the list in Pengaturan > Tablet POS;
leave it there.
**Do all of this before step 7:** a running server reads the newest version of the secret whenever an instance
starts.

**7. Put the new address into the same secret.** The backup job follows by itself.

```bash
read -rs U; printf '%s' "$U" | gcloud secrets versions add DATABASE_URL_SUPABASE --data-file=- --project mandalika-pos; unset U
```

**8. Start the server on the new database, with the ERP relay off.** First check that the newest revision is the one that
serves (otherwise this would also release code that was never promoted; stop and ask):

```bash
gcloud run services describe mandalika-pos --region asia-southeast2 --project mandalika-pos \
  --format 'value(status.latestCreatedRevisionName,status.traffic)'
T=recovery-1
gcloud run services update mandalika-pos --region asia-southeast2 --project mandalika-pos --no-traffic --tag $T \
  --update-labels deploy-tag=$T --update-secrets DATABASE_URL=DATABASE_URL_SUPABASE:latest \
  --update-env-vars ERP_RELAY_ENABLED=false
```

Check `/livez` and `/readyz` of the tag address and sign in once, then `scripts/promote-backend.sh $T`. Moving traffic
back to an older revision does not bring the old database back.

`ERP_RELAY_ENABLED=false` stays through later deploys. Do not pass `--env ERP_RELAY_ENABLED=true` to
`scripts/deploy-backend.sh` before step 13 is settled.

**9. Redis: delete only the keys `idem:*`, `rd:*` and `authpv:*`** (secret `REDIS_URL`). They describe the lost database.
Never empty Redis: the `refresh:` keys keep the tablets signed in.

**10. An admin repeats what happened after the copy was made:** password resets, removed accounts, changed rights,
deleted customers. Close shifts that are wrongly open.

**11. Connect one tablet.** Its waiting sales must arrive. Make one test sale. Then connect the others, and resume the
catalogue job (`gcloud scheduler jobs resume erp-catalog-pull-incremental`, same location and project; also
`erp-catalog-pull-full` if it exists).

**12. A sale that keeps waiting** names a customer or a cashier that is newer than the copy. Put that row back with the
same id, from the old database or the copy of step 3. Without either there is no tested way; ask the System Analyst before
anything is done on the tablet. A tablet that was registered after the copy keeps its receipt code and can
sell; it is missing from Pengaturan > Tablet POS until its row is put back.

**13. ERP.** Compare its documents since the copy with the POS. Sales and documents made after the copy, and already sent,
are in the ERP and not in the POS. **Nobody types them in again.** Agree with the ERP team how they are treated **before**
the relay is switched on.

**14. Count the stock in every outlet.** A count is sent to the ERP as a difference. The ERP already holds the lost
sales, so a count sent without the agreement of step 13 can take the same stock out twice. Switch the relay on only
after step 13 is settled:

```bash
T=recovery-2
gcloud run services update mandalika-pos --region asia-southeast2 --project mandalika-pos --no-traffic --tag $T \
  --update-labels deploy-tag=$T --update-env-vars ERP_RELAY_ENABLED=true
scripts/promote-backend.sh $T
gcloud scheduler jobs resume erp-relay --location asia-southeast2 --project mandalika-pos
```

**15. Make a new backup**, run `python ops/backup/check.py`, and write down what happened, with times.

```bash
gcloud run jobs execute mandalika-backup --region=asia-southeast2 --project=mandalika-pos --wait
```

## What is rehearsed, and what is not

`bash ops/backup/rehearse-recovery.sh` plays the core of this page on one computer: a real server, the ERP stand-in,
throwaway PostgreSQL databases and keys, and a stand-in for Cloud Storage. It needs what `ops/backup/backup.test.sh`
needs, and Go. **Last passed: 25 December 2026** (Windows, PostgreSQL 18).

| Rehearsed there | |
|---|---|
| The backup job makes an encrypted copy; the spare key alone restores it into an empty database | Steps 4 and 6 |
| `db-after-restore.sh` moves the counters: the next order number and tablet code are not ones already given out | Step 6 |
| With the relay off nothing reaches the ERP; a sale that waited on a tablet is accepted; a sale sent again is not booked twice | Steps 8 and 11 |
| With the relay on again, a document the ERP already has is answered as received, not stored twice; the lost sale is only in the ERP | Steps 13 and 14 |

The tests `ops/backup/backup.test.sh` and `scripts/db-after-restore.test.sh` cover each key alone, damaged files and
the counters.

**Not rehearsed:**

- a hosted Supabase project as the target of the restore;
- the real secret change, and every `gcloud` command on this page;
- cleaning Redis;
- a real tablet, and putting a missing row back (step 12);
- the real ERP (the rehearsal uses `backend/cmd/erpstub`);
- the rights and alerts in Google Cloud.
