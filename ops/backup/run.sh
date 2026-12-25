#!/usr/bin/env bash
# The daily backup job: dump the database (scripts/db-backup.sh), encrypt the file for the two keys in recipients.txt,
# and store it in Google Cloud Storage. On days 1 to 3 of a month (Jakarta time) the same file is stored in the monthly
# bucket too, so that one failed night loses nothing. Nothing of the database is printed.
#
#   DATABASE_URL=... DAILY_BUCKET=... MONTHLY_BUCKET=... bash ops/backup/run.sh
#
# BACKUP_MONTHLY=always also stores a monthly copy on any other day. Set-up and restore: docs/runbooks/backup.md
set -euo pipefail
umask 077

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source=../../scripts/lib/pg-archive.sh
. "$ROOT/scripts/lib/pg-archive.sh"
fail() { echo "BACKUP FAILED: $1" >&2; exit 1; }

# A secret may end with a line break, which the connection string check refuses.
DATABASE_URL="${DATABASE_URL:?set DATABASE_URL (the database to back up)}"
DATABASE_URL="${DATABASE_URL%$'\n'}"
DATABASE_URL="${DATABASE_URL%$'\r'}"
export DATABASE_URL
: "${DAILY_BUCKET:?set DAILY_BUCKET}"
: "${MONTHLY_BUCKET:?set MONTHLY_BUCKET}"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# The lines are never printed: a wrong line could be a secret key.
tr -d '\r' <"$HERE/recipients.txt" | { grep -v -E '^[[:space:]]*(#|$)' || true; } >"$WORK/recipients"
[ "$(wc -l <"$WORK/recipients" | tr -d ' ')" = 2 ] &&
  [ "$(grep -c -E '^age1pq1[0-9a-z]+$' "$WORK/recipients")" = 2 ] &&
  [ "$(sort -u "$WORK/recipients" | wc -l | tr -d ' ')" = 2 ] ||
  fail "recipients.txt must hold two different public keys that start with age1pq1"

bash "$ROOT/scripts/db-backup.sh" "$WORK/dump" | sed '/\.dump$/d'
DUMP="$(find "$WORK/dump" -maxdepth 1 -type f -name 'mandalika_*.dump')"
[ -f "$DUMP" ] || fail "there is no dump file"
age -R "$WORK/recipients" -o "$DUMP.age" "$DUMP" || fail "the file could not be encrypted"
# How much the run read from the database, as SQL text: it counts as outgoing traffic there.
echo "data read for ${DUMP##*/}.age: $(pg_restore -f - "$DUMP" | wc -c | tr -d ' ') bytes"
rm "$DUMP" # /tmp is memory on Cloud Run

# The full number of the file, to compare before a restore. Logged before the upload: a run that fails on the second
# bucket has still stored the first copy.
echo "sha256 $(file_sha256 "$DUMP.age")  ${DUMP##*/}.age"
store() { "${PYTHON:-python3}" "$HERE/upload.py" "$DUMP.age" "$1" || fail "the file was not stored"; }
store "$DAILY_BUCKET"
WHERE="daily"
DAY="$(TZ=WIB-7 date +%d)"
if [ "$((10#$DAY))" -le 3 ] || [ "${BACKUP_MONTHLY:-}" = always ]; then
  store "$MONTHLY_BUCKET"
  WHERE="daily and monthly"
fi
echo "backup stored: ${DUMP##*/}.age, $(wc -c <"$DUMP.age" | tr -d ' ') bytes, $WHERE"
