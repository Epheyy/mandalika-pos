#!/usr/bin/env bash
# Tests for the backup job (run.sh, upload.py) and restore.sh, against a real, throwaway PostgreSQL, throwaway keys and
# a stand-in for Cloud Storage. Run: bash ops/backup/backup.test.sh
# Needs the PostgreSQL programs (PG_BIN), age and age-keygen (on PATH or in AGE_BIN) and Python (PYTHON, default python3).
# BACKUP_APP names the folder that holds the job to test, the repository by default (the image holds it in /app).
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../../scripts/lib/pg-test-server.sh
. "$ROOT/scripts/lib/pg-test-server.sh"

export PYTHON="${PYTHON:-python3}"
[ -z "${AGE_BIN:-}" ] || export PATH="$PATH:$(cd "$AGE_BIN" && pwd)"
command -v age >/dev/null 2>&1 && command -v age-keygen >/dev/null 2>&1 ||
  { echo "FAIL: age and age-keygen not found; set AGE_BIN" >&2; exit 1; }

# The job as it is deployed, copied so that the test can give it its own keys.
APP="$WORK/app"
for file in ops/backup/run.sh ops/backup/upload.py ops/backup/recipients.txt scripts/db-backup.sh scripts/dsn-label.sh \
  scripts/lib/pg-archive.sh scripts/staging/guard.sh; do
  mkdir -p "$APP/$(dirname "$file")"
  cp "${BACKUP_APP:-$ROOT}/$file" "$APP/$file"
done
KEYS="$APP/ops/backup/recipients.txt"
check "the shipped key file holds no key yet, or two public keys" is \
  "$(grep -v -E '^\s*(#|$)' "$KEYS" | tr -d '\r' | awk '/^age1pq1[0-9a-z]+$/ { good++ } END { print (NR == 0 || (NR == 2 && good == 2)) ? "yes" : "no" }')" yes

for key in primary spare other; do age-keygen -o "$WORK/$key.key" 2>/dev/null; age-keygen -y "$WORK/$key.key" >"$WORK/$key.pub"; done
printf '# a comment\r\n\r\n%s\r\n%s\r\n' "$(cat "$WORK/primary.pub")" "$(cat "$WORK/spare.pub")" >"$KEYS"
cp "$KEYS" "$WORK/keys.good"

# ── The stand-in for Cloud Storage ────────────────────────────────────────────────────────────────────
GCS="$WORK/gcs"; mkdir "$GCS"
FAKE_PID=""
trap '[ -z "$FAKE_PID" ] || kill "$FAKE_PID" 2>/dev/null; stop_all' EXIT
for _ in 1 2 3 4 5; do
  FAKE_PORT=$((25000 + RANDOM % 1000))
  "$PYTHON" "$ROOT/ops/backup/fake_gcs.py" "$FAKE_PORT" "$GCS" >"$WORK/fake.log" 2>&1 &
  FAKE_PID=$!
  for _ in $(seq 1 50); do
    [ -f "$GCS/ready" ] && break
    kill -0 "$FAKE_PID" 2>/dev/null || break
    sleep 0.2
  done
  [ -f "$GCS/ready" ] && break
done
[ -f "$GCS/ready" ] || { echo "FAIL: the storage stand-in did not start" >&2; cat "$WORK/fake.log" >&2; exit 1; }
export GCS_ENDPOINT="http://127.0.0.1:$FAKE_PORT" METADATA_ENDPOINT="http://127.0.0.1:$FAKE_PORT"

mkdir "$WORK/jobtmp" "$WORK/clock"
REAL_DATE="$(command -v date)"
printf '#!/usr/bin/env bash\nexec "%s" -d "$FAKE_NOW" "$@"\n' "$REAL_DATE" >"$WORK/clock/date"
chmod +x "$WORK/clock/date"
# job <time in UTC> [connection string]: one run of the job, with an empty storage.
SOURCE_URL="$(url src)"
job() {
  rm -rf "$GCS/objects"
  run env PATH="$WORK/clock:$PATH" FAKE_NOW="$1" TMPDIR="$WORK/jobtmp" DATABASE_URL="${2-$SOURCE_URL}" \
    DAILY_BUCKET=daily MONTHLY_BUCKET=monthly bash "$APP/ops/backup/run.sh"
}
stored_in() { find "$GCS/objects/$1" -type f 2>/dev/null | sed 's|.*/||' | LC_ALL=C sort; }   # stored_in <bucket>
stored_count() { find "$GCS/objects" -type f 2>/dev/null | wc -l | tr -d ' '; }
nothing_left() { is "$(ls -A "$WORK/jobtmp")" ""; }
no_secrets() { ! said "test-token-not-a-secret" && ! said "Test 42" && ! said "AGE-SECRET-KEY"; }
NOON="2026-05-20 05:00:00 UTC"

job "$NOON"
check "a run works" worked
check "it says what it stored" said "^backup stored: mandalika_.*\.dump\.age, [0-9]* bytes, daily$"
check "one file in the daily bucket, none in the monthly one" is "$(stored_in daily | wc -l | tr -d ' ') $(stored_in monthly | wc -l | tr -d ' ')" "1 0"
full_sum() { "$PYTHON" -c 'import hashlib, sys; print(hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest())' "$1" | tr -d '\r'; }
SUM="$(full_sum "$GCS/objects/daily/$(stored_in daily)")"
check "the log holds the full SHA-256 of the encrypted file" said "^sha256 $SUM  mandalika_.*\.dump\.age$"
check "no password, token or row is printed" no_secrets
age -d -i "$WORK/primary.key" "$GCS/objects/daily/$(stored_in daily)" >"$WORK/plain.dump"
READ="$(pg_restore -f - "$WORK/plain.dump" | wc -c | tr -d ' ')"
rm "$WORK/plain.dump"
check "the log says how much data the run read from the database" said "^data read for mandalika_.*\.dump\.age: $READ bytes$"
check "the work folder is gone after success" nothing_left
NAME="$(stored_in daily)"
COPY="$WORK/$NAME"
cp "$GCS/objects/daily/$NAME" "$COPY"
check "the stored file is encrypted, no customer can be read in it" is \
  "$(head -n 1 "$COPY" | tr -d '\r') $(grep -a -c -E 'Test 42|COPY public.customers' "$COPY")" "age-encryption.org/v1 0"

# ── Restore ───────────────────────────────────────────────────────────────────────────────────────────
open_copy() { run env TMPDIR="$WORK/jobtmp" bash "$ROOT/ops/backup/restore.sh" "$@"; }
into() { run env TMPDIR="$WORK/jobtmp" TARGET_DATABASE_URL="$(url "$1")" bash "$ROOT/ops/backup/restore.sh" "$2" "$3"; }  # <database> <key> <file>
for key in primary spare; do
  sql postgres "CREATE DATABASE from_$key"
  into "from_$key" "$WORK/$key.key" "$COPY"
  check "the $key key alone restores the copy" worked
  check "restored with the $key key, the content is the same as the source" same_as_source "from_$key"
done
check "no readable copy stays after a restore" nothing_left

open_copy --check "$WORK/spare.key" "$COPY"
check "restore.sh prints the same SHA-256 as the job" said "^sha256 $SUM  $NAME$"
check "--check reads the whole copy without a database" said "^copy ok: [0-9]* tables, [0-9]* rows$"
check "--check shows rows per table, not their content" eval 'said "public.customers" && no_secrets'

mkdir "$WORK/other-sum"
cp "$COPY" "$WORK/other-sum/${NAME%_*}_0000000000000000.dump.age"
open_copy --check "$WORK/spare.key" "$WORK/other-sum/${NAME%_*}_0000000000000000.dump.age"
check "--check refuses content that does not match the checksum in the name" refused_saying "REFUSED: the content does not match the checksum"

sql postgres "CREATE DATABASE empty"
into empty "$WORK/other.key" "$COPY"
check "another key is refused" refused_saying "REFUSED: this key does not open this file"
check "the SHA-256 is printed before the file is opened" said "^sha256 $SUM  $NAME$"
SIZE=$(wc -c <"$COPY")
mkdir "$WORK/cut"
for keep in $((SIZE - 1)) $((SIZE * 6 / 10)); do
  head -c "$keep" "$COPY" >"$WORK/cut/$NAME"
  into empty "$WORK/primary.key" "$WORK/cut/$NAME"
  check "a file cut to $keep of $SIZE bytes is refused" refused_saying "REFUSED: .*damaged"
  check "a file cut to $keep of $SIZE bytes leaves no readable copy behind" nothing_left
done
cp "$COPY" "$WORK/renamed.age"
into empty "$WORK/primary.key" "$WORK/renamed.age"
check "a renamed file is refused" refused_saying "REFUSED: the name must end in"
check "after the refusals the empty database is still empty" is "$(tables_in empty)" 0
into from_primary "$WORK/primary.key" "$COPY"
check "a database that already holds tables is refused" refused_saying "REFUSED: the target is not empty"

# ── The key file ──────────────────────────────────────────────────────────────────────────────────────
classic="$(age-keygen -pq=false 2>/dev/null | age-keygen -y)"
primary="$(cat "$WORK/primary.pub")"; spare="$(cat "$WORK/spare.pub")"
refused_keys() { # <what> <lines of the key file...>
  local what="$1"; shift
  { echo "# keys"; [ "$#" -eq 0 ] || printf '%s\n' "$@"; } >"$KEYS"
  job "$NOON"
  check "$what: refused" refused_saying "two different public keys that start with age1pq1"
  check "$what: nothing is stored, and no line of the file is printed" \
    eval '[ "$(stored_count)" = 0 ] && ! said "AGE-SECRET-KEY" && ! said "age1"[a-oq-z0-9]'
}
refused_keys "no key"
refused_keys "one key" "$primary"
refused_keys "the same key twice" "$primary" "$primary"
refused_keys "three keys" "$primary" "$spare" "$(cat "$WORK/other.pub")"
refused_keys "a key of the old kind" "$primary" "$classic"
refused_keys "a secret key" "$primary" "$(grep AGE-SECRET-KEY "$WORK/spare.key")"
cp "$WORK/keys.good" "$KEYS"

# ── Connection string, monthly copies ─────────────────────────────────────────────────────────────────
job "$NOON" "$SOURCE_URL"$'\r\n'
check "a connection string that ends in a line break works" worked

monthly() { # <time in UTC> <number of monthly copies> <what>
  job "$1"
  check "$3" is "$RC $(stored_in daily | wc -l | tr -d ' ') $(stored_in monthly | wc -l | tr -d ' ')" "0 1 $2"
}
monthly "2026-12-31 19:30:00 UTC" 1 "1 January in Jakarta (31 December in UTC) makes a monthly copy"
check "it says that both were stored" said "daily and monthly$"
check "the monthly copy is the same file" eval 'cmp -s "$GCS/objects/daily/$(stored_in daily)" "$GCS/objects/monthly/$(stored_in monthly)"'
monthly "2027-01-03 05:00:00 UTC" 1 "day 3 makes a monthly copy"
monthly "2027-01-03 17:30:00 UTC" 0 "day 4 in Jakarta makes none"
export BACKUP_MONTHLY=always
monthly "$NOON" 1 "BACKUP_MONTHLY=always makes a monthly copy on any day"
unset BACKUP_MONTHLY

# ── Failures ──────────────────────────────────────────────────────────────────────────────────────────
for mode in 503 cut other-md5; do
  echo "$mode" >"$GCS/mode"
  job "$NOON"
  check "storage answers badly ($mode): the run fails" refused_saying "BACKUP FAILED: the file was not stored"
  check "storage answers badly ($mode): it does not say that a backup is stored" eval '! said "backup stored"'
  check "storage answers badly ($mode): no token and no row is printed, the work folder is gone" eval 'no_secrets && nothing_left'
done
echo 503-monthly >"$GCS/mode"
export BACKUP_MONTHLY=always
job "$NOON"
unset BACKUP_MONTHLY
check "only the monthly upload fails: the run fails" refused_saying "BACKUP FAILED: the file was not stored"
check "only the monthly upload fails: the daily copy stays" is "$(stored_in daily | wc -l | tr -d ' ') $(stored_in monthly | wc -l | tr -d ' ')" "1 0"
check "only the monthly upload fails: the log holds the SHA-256 of the daily copy" said "^sha256 $(full_sum "$GCS/objects/daily/$(stored_in daily)")  "
check "only the monthly upload fails: it does not say that a backup is stored" eval '! said "backup stored"'
rm "$GCS/mode"

printf 'first' >"$WORK/twice.dump.age"
rm -rf "$GCS/objects"
run "$PYTHON" "$APP/ops/backup/upload.py" "$WORK/twice.dump.age" daily
check "(a first file under a name)" worked
printf 'second' >"$WORK/twice.dump.age"
run "$PYTHON" "$APP/ops/backup/upload.py" "$WORK/twice.dump.age" daily
check "an object that exists is not replaced, and the run fails" refused_saying "status 412 PreconditionFailed"
check "the object still has its first content" is "$(cat "$GCS/objects/daily/twice.dump.age")" first

mkdir "$WORK/stub"
printf '#!/usr/bin/env bash\n"%s" "$@"; exit 1\n' "$REAL_PG_DUMP" >"$WORK/stub/pg_dump"
chmod +x "$WORK/stub/pg_dump"
OLD_PATH="$PATH"; PATH="$WORK/stub:$PATH"
job "$NOON"
PATH="$OLD_PATH"
check "pg_dump dies: the run fails and nothing is stored" eval 'refused_saying "BACKUP FAILED: pg_dump did not finish" && [ "$(stored_count)" = 0 ]'
check "the work folder is gone after a failure" nothing_left

finish
