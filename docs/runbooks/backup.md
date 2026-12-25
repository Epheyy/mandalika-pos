# Daily database backup

A Cloud Run job copies the production database every day, encrypts the file and stores it in Google Cloud Storage in
Jakarta. This page covers the set-up, the monthly check, the alerts, the keys and the cost. What to do when the database
is lost or damaged: [`recovery.md`](recovery.md).

The job exists in Google Cloud only after the steps under "Set-up" have been run.

## What is stored where

| Item | Value |
|---|---|
| Job | Cloud Run job `mandalika-backup`, region `asia-southeast2`; code in `ops/backup/` |
| When | Every day at 02:30 Jakarta time (Cloud Scheduler `mandalika-backup-daily`) |
| Source | The database in secret `DATABASE_URL_SUPABASE`, schema `public` (`scripts/db-backup.sh`) |
| File | `mandalika_<database>_<UTC time>_<checksum>.dump.age`, encrypted with [age](https://age-encryption.org) for two keys |
| Daily copies | `gs://mandalika-pos-backup-daily`, Nearline, cannot be deleted for 35 days, removed after 36 |
| Monthly copies | `gs://mandalika-pos-backup-monthly`, Archive, 731 days (24 months), removed after 732. Stored on days 1, 2 and 3 of each month |
| Rights | `mandalika-backup-run` may only create objects in the two buckets and read that one secret. `mandalika-backup-start` may only start the job |

Both buckets are private (uniform access, public access prevention) and keep a removed object for 7 more days (soft
delete). The job never replaces an object. Nobody can read a copy without one of the two secret keys.

The copies hold customer data. Never put one in a GitHub run, a chat, an e-mail or the repository, and never print its
content.

Up to 24 hours of server data can be lost. Sales that a tablet has not sent yet stay on the tablet.

## The two keys (owner)

The copies are locked with a program called **age**. It works with a pair: a **public half**, which can only lock, and a
**secret key file**, which opens. There are two such pairs, a primary and a spare, and each secret key file can open
every copy on its own.

| What | Where it goes |
|---|---|
| Primary secret key file | With the **owner** |
| Spare secret key file | With a **developer the owner trusts**, handed over in person |
| The two public halves | Into the project (`ops/backup/recipients.txt`). Nothing else goes there |

**If both secret key files are lost, every copy is unreadable, for good.** Nobody can make them again.

You need a Windows computer and two empty USB sticks. Plug them in, open File Explorer, click "This PC" and read the
letter of each stick. Below they are `E:` (primary) and `F:` (spare); type your own letters.

**Get the program.** Open **Windows PowerShell** (Start menu, type `powershell`) and run the lines one by one:

| Run | What you should see |
|---|---|
| `winget install --id FiloSottile.age --version 1.4.0 --exact` | "Successfully installed". Then **close PowerShell and open a new window** |
| `age --version` | `v1.4.0` |

Without `winget`: download `age-v1.4.0-windows-amd64.zip` from <https://github.com/FiloSottile/age/releases/tag/v1.4.0>,
unpack it (right-click, "Extract All"), then in PowerShell go into the unpacked folder that holds `age.exe` with `cd`
and run `$env:PATH = "$PWD;$env:PATH"`. Then `age --version` works in that window.

**Make the two key files.**

| Run | What you should see |
|---|---|
| `age-keygen -o E:\mandalika-backup-primary.key` | A warning about a "world-readable file" (normal here), then `Public key: age1pq1` and about 1,900 more characters, over many lines of the screen |
| `age-keygen -o F:\mandalika-backup-spare.key` | The same, with another key |
| `age-keygen -y -o "$HOME\Downloads\public-primary.txt" E:\mandalika-backup-primary.key` | Nothing |
| `age-keygen -y -o "$HOME\Downloads\public-spare.txt" F:\mandalika-backup-spare.key` | Nothing |

**Try both keys** on a test file:

```powershell
Set-Content "$HOME\Downloads\trial.txt" "tes"
age -R "$HOME\Downloads\public-primary.txt" -R "$HOME\Downloads\public-spare.txt" -o "$HOME\Downloads\trial.age" "$HOME\Downloads\trial.txt"
age -d -i E:\mandalika-backup-primary.key "$HOME\Downloads\trial.age"
age -d -i F:\mandalika-backup-spare.key "$HOME\Downloads\trial.age"
Remove-Item "$HOME\Downloads\trial.txt", "$HOME\Downloads\trial.age"
```

The two `age -d` lines must each print `tes`. If one does not, stop and make that key again.

**Put everything in its place.**

- Send only the two files `public-primary.txt` and `public-spare.txt` to whoever sets up the job. Each holds one long
  line that starts `age1pq1`.
- A file or line with `AGE-SECRET-KEY` goes to nobody by message: no chat, no e-mail, no OneDrive, no Google Drive.
  Do not copy the key files to the computer.
- Always write key files with `-o`, never with `>`.
- Each key holder opens their key file in Notepad and writes the last line (it starts `AGE-SECRET-KEY-`, 77
  characters) on paper, or prints it, then closes without saving. That one line is enough to make the key file again.
- The owner keeps the primary stick and paper. Give the spare stick to the developer you trust; they make the paper for
  it. The two must not be kept in the same building.
- If one key is lost or seen by somebody else: make a new one, replace its line in `recipients.txt`, deploy the job
  again. Copies made before still open with the other key.
- Once a year, the holder of the spare checks a recent copy with it (`restore.sh --check`, below).

## Set-up

Needs the owner's approval. Run from the repository in Git Bash, signed in to `gcloud` as an owner of the project, with
Python on PATH (`PYTHON=<program>` names another one).

1. Put the two public keys into `ops/backup/recipients.txt`, primary first, one line each. Commit, and release the
   commit to `main`.
2. Look at what would happen. This changes nothing:
   `ops/backup/setup.sh --alert-email <address>`
3. Do it: `ops/backup/setup.sh --apply --alert-email <address>`. It deploys only a clean commit of `main` whose checks
   passed, `backup.yml` included. Compare the last characters of the two keys that it prints with your two files.
4. The alert "no good run for 26 hours" must now send an e-mail, because there is no run yet. If it does not, or if Google
   refuses its query, change `26h` to `25h` in `ops/backup/setup.py`, release that to `main`, run step 3 again (it updates
   the alert) and tell the System Analyst.
5. First run, with a monthly copy too:
   `gcloud run jobs execute mandalika-backup --region=asia-southeast2 --project=mandalika-pos --update-env-vars=BACKUP_MONTHLY=always --wait`
6. `python ops/backup/check.py` ends with `OK`. The alert of step 4 closes.
7. Restore that copy once, with real data, into a throwaway database on your own computer (below). Delete the database
   and the downloaded file afterwards.
8. Lock the monthly retention when step 7 worked and the job has run well for 14 days: `ops/backup/setup.sh --apply --lock-monthly`.
   **This can never be undone.** No monthly copy can then be deleted before it is 731 days old, and the Google project
   cannot be deleted while one exists. The daily bucket is not locked. Without `--apply` this only shows what it would do.

The script can be run again at any time. New rights can take some minutes; if a step fails, wait and run it again. It
never shortens a retention, and it reports (but does not remove) a member of a bucket that it does not know.

## Once a month

`python ops/backup/check.py` reads only. `OK` means: a daily copy younger than 26 hours, of a plausible size, both
buckets as above, this month's monthly copy (from day 4), the schedule on and the job on its own account. Otherwise it
prints one `NOT RIGHT: ...` line per problem. It does not open a copy.

Note down the name and the `sha256` line of this month's monthly copy (next section) somewhere private, outside Google
Cloud. Google keeps the job's log for 30 days only, unless that was changed: an older copy without such a note cannot be
compared before a restore.

Also look at how much data a run reads: all of it counts as outgoing traffic of Supabase (the free plan has 5 GB a
month for all projects of the organization). Each run logs a line `data read for <name>: <bytes> bytes`; the command
under "Compare the number before a restore" shows it. Above 50 MB (about 1.5 GB a month), tell the owner, who decides
between a paid plan and a rarer copy. Look at the usage page of Supabase too: it shows the total with the server's own
traffic.

## Compare the number before a restore

The job writes the full SHA-256 of each encrypted file into its log, as a line `sha256 <64 characters>  <name>`:

```bash
gcloud logging read 'resource.type="cloud_run_job" AND resource.labels.job_name="mandalika-backup" AND textPayload:"<name>"' \
  --project mandalika-pos --freshness=30d --format="value(textPayload)"
```

`restore.sh` prints the same line for the file that you have (before it opens it). The 64 characters must be the same in
both. If they differ, do not restore that file. For a copy older than the log, compare with the note of the monthly check.

## Opening and restoring a copy

Needs age and the PostgreSQL programs (17.6 or newer) on PATH, in Git Bash. Use a private folder outside the repository.

```bash
export PATH="/c/Program Files/PostgreSQL/18/bin:$PATH"
gcloud storage ls -l "gs://mandalika-pos-backup-daily/**" --project mandalika-pos
mkdir -p ~/restore-trial
gcloud storage cp "gs://mandalika-pos-backup-daily/<name>" ~/restore-trial/ --project mandalika-pos
ops/backup/restore.sh --check /e/mandalika-backup-primary.key ~/restore-trial/<name>
```

`--check` prints the `sha256` line, reads the whole file and prints tables and row counts; it touches no database.
Compare the number first (above). To restore into a **new, empty**
database (never one that is in use), first make a normal login role and a database that belongs to it (`createuser` asks
twice for the new role's password, then for the one of `postgres`):

```bash
createuser -h 127.0.0.1 -U postgres -P restore_trial
createdb -h 127.0.0.1 -U postgres -O restore_trial restore_trial
TARGET_DATABASE_URL=postgresql://restore_trial:<password>@127.0.0.1:5432/restore_trial \
  ops/backup/restore.sh /e/mandalika-backup-primary.key ~/restore-trial/<name>
```

The content of a copy also runs as SQL on the database server, which here is your own computer. So the restore refuses a
login role that is a superuser (such as `postgres`) or a member of a role that may start programs or use files on the
server. Look into the restored database with the same login role, never as `postgres`. Afterwards:
`dropdb -h 127.0.0.1 -U postgres restore_trial` and `dropuser -h 127.0.0.1 -U postgres restore_trial`.

Do not rename a copy: the checksum in its name shows damage. The readable copy exists only in a private temporary folder
while the script runs.

## When an alert comes

| Alert | Look at | Usual action |
|---|---|---|
| "a run failed" | `gcloud run jobs executions list --job=mandalika-backup --region=asia-southeast2 --project=mandalika-pos`, then the logs of that run in the console. Look for `BACKUP FAILED` or `UPLOAD FAILED` | Fix the cause, then run `gcloud run jobs execute mandalika-backup --region=asia-southeast2 --project=mandalika-pos --wait` |
| "no good run for 26 hours" | The same, and whether the schedule is paused (`check.py`) | Resume the schedule or run the job by hand |

Causes that need a change:

- The password or address in `DATABASE_URL_SUPABASE` is wrong: add a correct version of the secret. The server reads it
  only when an instance starts, so give the server a new revision too.
- The database server is newer than PostgreSQL 18: update the image in `ops/backup/Dockerfile`.
- The run ran out of memory: the dump and the encrypted file live in memory. Raise `--memory` in `ops/backup/setup.py`
  (and the same value in its `job_fits`) and apply again.

## Customer data in old copies

A customer deleted in the app stays in the copies that already exist until they expire, up to 24 months. After a restore,
repeat the deletions made since the copy.

## Cost per month

An estimate with the Jakarta list prices of 25 December 2026 (per GiB and month: Nearline USD 0.016, Archive USD 0.0025),
for 0.1 GiB per copy. Prices and free amounts can change.

| Part | Calculation | USD |
|---|---|---|
| Daily copies | 43 copies (36 days + 7 days soft delete) x 0.1 GiB x 0.016 | 0.07 |
| Monthly copies | 73 copies (3 a month x 24, rounded up) x 0.1 GiB x 0.0025 | 0.02 |
| Schedule | 3 schedules per billing account are free; this is one more than that | 0.10 |
| Image storage | about 0.2 GiB x 0.10 (estimate) | 0.02 |
| Job | 30 runs x 5 minutes = 9,000 vCPU-seconds and 18,000 GiB-seconds, inside the free amount | 0 |
| Supabase outgoing traffic | 31 runs x the data read in one run, out of 5 GB a month. At about 160 MB a run the backup alone uses all of it; the server's traffic comes on top | 0 inside the free plan |
| **Total** | | **about 0.21 (about Rp 4,000)** |

At 1 GiB per copy the total is about USD 1.00 (Rp 18,000). Google has announced a charge for alerts from 1 September 2027,
at least USD 0.70 more. One restore of a 1 GiB copy adds a few cents for retrieval, plus internet transfer.
