#!/usr/bin/env bash
# Move the counters of a restored database forward, before any server uses it (docs/runbooks/recovery.md).
#
#   TARGET_DATABASE_URL=postgres://... ./scripts/db-after-restore.sh [--apply]
#
# Without --apply it shows the old and the new numbers and changes nothing. The changes: db-after-restore.sql.
# The login role must be a normal one, as for db-restore.sh: the triggers of the restored tables run in this step too.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/pg-archive.sh
. "$HERE/lib/pg-archive.sh"

END="ROLLBACK"
case "$#:${1:-}" in
  0:) ;;
  1:--apply) END="COMMIT" ;;
  *) echo "usage: db-after-restore.sh [--apply]" >&2; exit 1 ;;
esac
: "${TARGET_DATABASE_URL:?set TARGET_DATABASE_URL (the restored database)}"
need psql
check_url "$TARGET_DATABASE_URL"
TARGET_DATABASE_URL="$(with_line_check "$TARGET_DATABASE_URL")"

echo "counters of $(db_label "$TARGET_DATABASE_URL")"
# (search_path: a restored database may bring a setting that puts names of its own before those of the server.)
POWERFUL="$(psql -X -q -At -v ON_ERROR_STOP=1 -c "SET search_path = pg_catalog" -c "$POWERFUL_ROLES" "$TARGET_DATABASE_URL" | tr -d '\r')" ||
  { echo "FAILED. Nothing was changed." >&2; exit 1; }
[ "$POWERFUL" -eq 0 ] || { printf 'REFUSED: %s\nNothing was changed.\n' "$TOO_POWERFUL" >&2; exit 1; }
# psql reads the changes by their name alone: a Windows program does not understand every path that Git Bash uses.
cd "$HERE"
psql -X -q -v ON_ERROR_STOP=1 -P footer=off "$TARGET_DATABASE_URL" <<SQL || { echo "FAILED. Nothing was changed." >&2; exit 1; }
SET client_min_messages = warning;
BEGIN;
CREATE TEMP VIEW counters AS
  SELECT 'outlet_stock_seq ' || o.name AS counter, s.seq::text AS value
    FROM outlets o LEFT JOIN outlet_stock_seq s ON s.outlet_id = o.id
  UNION ALL SELECT 'content_versions ' || o.name, v.version::text
    FROM outlets o LEFT JOIN content_versions v ON v.outlet_id = o.id
  UNION ALL SELECT 'doc_sequences ' || kind || ' ' || year || ' (last used)', next_seq::text FROM doc_sequences
  UNION ALL SELECT 'order_no_seq (next)', (last_value + is_called::int)::text FROM order_no_seq
  UNION ALL SELECT 'transfer_no_seq (next)', (last_value + is_called::int)::text FROM transfer_no_seq
  UNION ALL SELECT 'ingredient_transfer_no_seq (next)', (last_value + is_called::int)::text FROM ingredient_transfer_no_seq
  UNION ALL SELECT 'highest tablet code', max(code) FILTER (WHERE length(code) = (SELECT max(length(code)) FROM pos_devices))
    FROM pos_devices;
CREATE TEMP TABLE before ON COMMIT DROP AS SELECT * FROM counters;
\i db-after-restore.sql
SELECT c.counter, b.value AS old, c.value AS new FROM counters c LEFT JOIN before b USING (counter) ORDER BY c.counter;
DROP VIEW counters;
$END;
SQL
if [ "$END" = COMMIT ]; then
  echo "The counters were moved."
else
  echo "Nothing was changed. To move the counters, run it again with --apply."
fi
