#!/usr/bin/env bash
# Portable backup of the app's data: one pg_dump file in custom format, checked as a whole.
#
#   DATABASE_URL=postgres://... ./scripts/db-backup.sh [folder]        (default folder: ./backups)
#
# Makes mandalika_<database>_<UTC time>_<checksum>.dump. A file with that name is always a finished backup: it gets
# the name only after its data was read back in full. An interrupted run leaves at most a *.partial file, which
# db-restore.sh refuses. The checksum in the name lets db-restore.sh see any later damage: do not rename the file.
#
# The backup holds schema public and the two extensions the app uses, not the database provider's own schemas.
# It contains customer data: use a private folder outside the repo and keep a copy on another machine. (On Windows the
# folder's own permissions decide who can read the file.)
set -euo pipefail

# shellcheck source=lib/pg-archive.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/pg-archive.sh"

KEEP_DAYS=14
: "${DATABASE_URL:?set DATABASE_URL (the database to back up)}"
need pg_dump
need pg_restore
check_url "$DATABASE_URL"
DATABASE_URL="$(with_line_check "$DATABASE_URL")"
fail() { echo "BACKUP FAILED: $1. There is no new backup; older ones were not touched." >&2; exit 1; }

umask 077
FOLDER="${1:-backups}"
case "$FOLDER" in -*) FOLDER="./$FOLDER" ;; esac
mkdir -p "$FOLDER"
FOLDER="$(CDPATH='' cd "$FOLDER" && pwd)"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="mandalika_$(db_id "$DATABASE_URL")"
PARTIAL="$FOLDER/${NAME}_$STAMP.dump.partial"
# Claim the name first (set -C: never overwrite), so two runs can never write into one file.
(set -C; : >"$PARTIAL") 2>/dev/null || fail "another run is busy in $FOLDER, or the folder is not writable"
trap 'rm -f "$PARTIAL"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo "backing up $(db_label "$DATABASE_URL")"
pg_dump -Fc --no-owner --no-acl --strict-names --schema=public --extension=pg_trgm --extension=pgcrypto \
  --lock-wait-timeout=60s -f "$PARTIAL" "$DATABASE_URL" || fail "pg_dump did not finish"
ROWS="$(archive_rows "$PARTIAL")" || fail "the file could not be read back in full"
printf '%s\n' "$ROWS" | awk -F '\t' '$1 == "public.schema_migrations" && $2 > 0 { found = 1 } END { exit !found }' ||
  fail "this database does not hold the app's tables"
CHECKSUM="$(file_checksum "$PARTIAL")" || fail "the checksum could not be made"
FILE="$FOLDER/${NAME}_${STAMP}_$CHECKSUM.dump"
mv "$PARTIAL" "$FILE" || fail "the finished file could not be given its name"
trap - EXIT
printf '%s\n' "$ROWS" | awk -F '\t' -v size="$(wc -c <"$FILE" | tr -d ' ')" \
  '{ rows += $2 } END { printf "backup ok: %d tables, %d rows, %d bytes\n", NR, rows, size }'
echo "$FILE"

# Clean-up, only after a good new backup and only for this database: keep every backup of the newest KEEP_DAYS days
# that have one.
FINISHED="${NAME}_([0-9]{8})T[0-9]{6}Z_[0-9a-f]{16}\\.dump"
OLDEST="$(find "$FOLDER" -maxdepth 1 -type f | sed -nE "s|.*/$FINISHED\$|\\1|p" | sort -ru | sed -n "${KEEP_DAYS}p")"
for old in "$FOLDER/$NAME"_*.dump; do
  if [[ "$old" != "$FILE" && "${old##*/}" =~ ^$FINISHED$ && "${BASH_REMATCH[1]}" < "$OLDEST" ]]; then rm -f "$old"; fi
done
find "$FOLDER" -maxdepth 1 -type f -name "${NAME}_*.dump.partial" -mtime +0 -exec rm -f {} +
