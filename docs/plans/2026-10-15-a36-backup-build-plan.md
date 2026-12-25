# A36 backups: build plan (2026-10-15), replaced

The plan of 15 October 2026 was written for the old Neon database. Production has been on Supabase since 2026-11-20.

- **What stayed:** an own daily `pg_dump`, encrypted with `age`, in Google Cloud Storage in Jakarta; daily copies 35 days,
  monthly copies 24 months under a retention lock.
- **What replaced the rest** (no Neon point-in-time recovery or snapshots): the job in `ops/backup/`, its runbook
  [`docs/runbooks/backup.md`](../runbooks/backup.md), and the steps after a restore in
  [`docs/runbooks/recovery.md`](../runbooks/recovery.md).

The old text is in the git history of this file.
