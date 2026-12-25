#!/usr/bin/env bash
# Open an encrypted copy made by the backup job, and check it or restore it.
#
#   ops/backup/restore.sh --check <key file> <file.dump.age>          read the whole file; touches no database
#   TARGET_DATABASE_URL=... ops/backup/restore.sh <key file> <file.dump.age>
#                                                                     restore into a new, EMPTY database (db-restore.sh)
#
# <key file> is one of the two secret key files of age. The readable copy exists only in a private temporary folder and
# is removed at the end. Steps around a restore: docs/runbooks/recovery.md
set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../../scripts/lib/pg-archive.sh
. "$ROOT/scripts/lib/pg-archive.sh"
refuse() { printf 'REFUSED: %s\nNothing was changed.\n' "$1" >&2; exit 1; }
usage() { echo "usage: restore.sh [--check] <key file> <file.dump.age>" >&2; exit 1; }

CHECK=""
if [ "${1:-}" = --check ]; then CHECK=1; shift; fi
[ "$#" = 2 ] || usage
KEY="$1"; FILE="$2"
case "$KEY" in -*) KEY="./$KEY" ;; esac
case "$FILE" in -*) FILE="./$FILE" ;; esac
need age
need pg_restore
[ -n "$CHECK" ] || : "${TARGET_DATABASE_URL:?set TARGET_DATABASE_URL (the new, empty database to restore into)}"
[ -f "$KEY" ] || refuse "there is no key file $KEY"
[ -f "$FILE" ] || refuse "there is no file $FILE"
[[ "$FILE" =~ _([0-9a-f]{16})\.dump\.age$ ]] || refuse "the name must end in _<checksum>.dump.age, as the backup job made it. Do not rename the file"
SUM="${BASH_REMATCH[1]}"
# The job wrote the same line into its log: compare the two before the copy is used (docs/runbooks/backup.md).
echo "sha256 $(file_sha256 "$FILE")  ${FILE##*/}"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/mandalika-open.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
DUMP="$TMP/$(basename "$FILE" .age)"
age -d -i "$KEY" -o "$DUMP" "$FILE" || refuse "this key does not open this file, or the file is damaged"

if [ -z "$CHECK" ]; then
  bash "$ROOT/scripts/db-restore.sh" "$DUMP"
  exit
fi
[ "$(file_checksum "$DUMP")" = "$SUM" ] || refuse "the content does not match the checksum in the name"
ROWS="$(archive_rows "$DUMP")" || refuse "the data could not be read back in full"
printf '%s\n' "$ROWS" | LC_ALL=C sort
printf '%s\n' "$ROWS" | awk -F '\t' '{ rows += $2 } END { printf "copy ok: %d tables, %d rows\n", NR, rows }'
