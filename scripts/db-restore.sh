#!/usr/bin/env bash
# Restore a backup made by db-backup.sh into a new, EMPTY database.
#
#   TARGET_DATABASE_URL=postgres://... ./scripts/db-restore.sh path/to/mandalika_<database>_<UTC time>_<checksum>.dump
#
# It never overwrites: a target that already holds tables is refused. The file is checked as a whole before the
# target is touched, everything goes in as one transaction (all or nothing), and afterwards the number of rows in
# every table is compared with the file. The login role of the target must be a normal one: no superuser, and no right
# to start programs or to use files on the server. Needs the PostgreSQL programs 17.6 or newer. What a restore does not solve: RUNBOOK.md, "Backups and restore".
set -euo pipefail

# shellcheck source=lib/pg-archive.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/pg-archive.sh"

: "${TARGET_DATABASE_URL:?set TARGET_DATABASE_URL (the new, empty database to restore into)}"
BACKUP="${1:?usage: db-restore.sh <backup file>}"
case "$BACKUP" in -*) BACKUP="./$BACKUP" ;; esac
need pg_restore
need psql
check_url "$TARGET_DATABASE_URL"
TARGET_DATABASE_URL="$(with_line_check "$TARGET_DATABASE_URL")"
refuse() { printf 'REFUSED: %s\nNothing was changed.\n' "$1" >&2; exit 1; }
written() { printf 'RESTORE NOT GOOD: the data WAS written, but %s\nDo not use this database. Start again with a new, empty one.\n' "$1" >&2; exit 1; }

# psql's protected mode (\restrict <word>) refuses every command for psql itself until it reads \unrestrict with the same
# word. All text that goes to psql starts in it, with a random word of our own that no backup can know.
random_word() { od -An -N16 -tx1 /dev/urandom | tr -d ' \n'; }
NO_PROTECTED_MODE="the text to load does not start in psql's protected mode (\\restrict), so a command hidden in a backup could run on this computer."
NEWER_PROGRAMS="Use the PostgreSQL programs 17.6 or newer"
# Asked first: an older psql does not know \restrict, and the first query of the target would fail without saying why.
# A program that cannot tell its version shows its own error later.
for program in psql pg_restore; do
  read -r major minor <<<"$("$program" --version | sed -nE 's/^[^0-9]*([0-9]+)(\.([0-9]+))?.*/\1 \3/p' || true)"
  [ -z "$major" ] || [ "$major" -gt 17 ] || { [ "$major" -eq 17 ] && [ "${minor:-0}" -ge 6 ]; } ||
    refuse "$program is older than 17.6, so it does not know psql's protected mode (\\restrict). $NEWER_PROGRAMS"
done

# target <sql>: runs it on the target; one row per line, columns separated by a tab. (By file: Windows limits the
# length of a command.)
target() {
  # Sent as a line of the file, not in PGOPTIONS: a connection pooler may refuse unknown start options.
  printf '\\restrict %s\nSET standard_conforming_strings = on;\nSET statement_timeout = 0;\nSET client_min_messages = error;\n%s;\n' \
    "$(random_word)" "$1" >"$TMP/query.sql"
  psql -X -q -At -F $'\t' -v ON_ERROR_STOP=1 -f "$TMP/query.sql" "$TARGET_DATABASE_URL" | tr -d '\r'
}

# without_supabase_setting: Supabase's own server marks every column with a private setting (pg_attver) that no other
# PostgreSQL knows, and pg_dump copies it. Leave those lines out, but only between the data blocks, never inside them.
without_supabase_setting() {
  LC_ALL=C awk '
    copying { print; if ($0 == "\\.") copying = 0; next }
    /^ALTER TABLE ONLY .* SET \(pg_attver=[0-9]+\);$/ { next }
    /^COPY .* FROM stdin;$/ { copying = 1 }
    { print }'
}

# own_tables: how many tables, views and counters the target holds that do not belong to an extension.
own_tables() {
  target "SELECT count(*) FROM pg_class c
    WHERE c.relnamespace = to_regnamespace('public') AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')"
}

# The load ended without an answer that can be trusted. Look at the target before saying what happened.
LOADING=""
unfinished() {
  if [ "$(own_tables 2>/dev/null || true)" = 0 ]; then
    echo "RESTORE FAILED. All of it was undone, the target is still empty." >&2
  else
    echo "RESTORE FAILED, and the target may hold data that was not compared with the file." >&2
    echo "Do not use this database. Start again with a new, empty one." >&2
  fi
  exit 1
}
stopped() {
  trap '' INT TERM HUP
  if [ -n "$LOADING" ]; then echo "stopped while loading" >&2; unfinished; fi
  refuse "stopped"
}

# The folder holds a readable copy of the data for a moment. It is removed at the end; one that a crash left behind is
# removed by the next run after a day.
TMP="$(mktemp -d "${TMPDIR:-/tmp}/mandalika-restore.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
trap stopped INT TERM HUP
find "${TMPDIR:-/tmp}" -maxdepth 1 -type d -name 'mandalika-restore.*' -mtime +0 -exec rm -rf {} + 2>/dev/null || true

# ── The file ──────────────────────────────────────────────────────────────────────────────────────────
[ -f "$BACKUP" ] || refuse "there is no file $BACKUP"
case "$BACKUP" in *.partial) refuse "this backup never finished. Use a file that ends in .dump" ;; esac
INTACT=""
bad_file() {
  [ -z "$INTACT" ] || refuse "the file is intact (its checksum is right), but it could not be processed here, see the message above. Is the disk full, or are the PostgreSQL programs older than the backup?"
  refuse "this file is damaged or incomplete. Use an older backup"
}
echo "checking the whole file: $BACKUP"
if [[ "$BACKUP" =~ _([0-9a-f]{16})\.dump$ ]]; then
  [ "$(file_checksum "$BACKUP")" = "${BASH_REMATCH[1]}" ] || bad_file
  INTACT=1
else
  echo "note: there is no checksum in the file name, so damage to the table definitions would go unseen"
fi
{ archive_rows "$BACKUP" >"$TMP/rows" && pg_restore -l "$BACKUP" | tr -d '\r' >"$TMP/list" &&
  pg_restore --schema-only -f - "$BACKUP" | tr -d '\r' >"$TMP/schema.sql"; } || bad_file
sed -nE 's/^CREATE EXTENSION IF NOT EXISTS ([a-z0-9_]+) WITH SCHEMA ([a-z0-9_]+);$/\1 \2/p' "$TMP/schema.sql" >"$TMP/extensions"
[ -s "$TMP/rows" ] && [ -s "$TMP/extensions" ] || refuse "this file was not made by db-backup.sh: tables or extensions are missing in it"
# The names go into the query that counts the rows. A real backup writes each part plain or in double quotes, and a
# name of this app holds no backslash, single quote, tab or other control character.
PART='([a-z_][a-z0-9_]*|"([^"\'\''[:cntrl:]]|"")*")'
BAD_NAME="this file was not made by db-backup.sh, or was changed: it holds a table name that cannot be used safely"
if LC_ALL=C grep -q -v -E "^$PART\.$PART"$'\t''[0-9]+$' "$TMP/rows"; then refuse "$BAD_NAME"; fi
if grep -q ' TABLE public _staging_copy ' "$TMP/list"; then echo "NOTE: this is a backup of STAGING, not of production"; fi

# ── The target, only looked at ────────────────────────────────────────────────────────────────────────
echo "checking the target: $(db_label "$TARGET_DATABASE_URL")"
UNREADABLE="the target database cannot be read, see the message above"
FROM="$(sed -nE 's/^; +Dumped from database version: ([0-9]+).*/\1/p' "$TMP/list")"
INTO="$(target "SELECT current_setting('server_version_num')::int / 10000")" || refuse "$UNREADABLE"
[ "$INTO" -ge "$FROM" ] || refuse "the target runs PostgreSQL $INTO, the backup comes from $FROM. Use version $FROM or newer"

# What is in the file also runs as SQL on the server, and psql's protected mode does not reach that far. So the login
# role must have no right to start programs or to use files there, also not through a role that it can switch to.
# (Before PostgreSQL 16 a role with CREATEROLE can give itself those rights.)
POWERFUL="$(target "SELECT count(*) FROM pg_roles r WHERE pg_has_role(session_user, r.oid, 'MEMBER')
    AND (r.rolsuper OR r.rolname IN ('pg_execute_server_program', 'pg_read_server_files', 'pg_write_server_files')
      OR (r.rolcreaterole AND current_setting('server_version_num')::int < 160000))")" || refuse "$UNREADABLE"
[ "$POWERFUL" -eq 0 ] || refuse "the login role of the target may start programs or use files on the database server (it is a superuser, or a member of such a role). Restore as a normal login role that owns the new database: docs/runbooks/backup.md, \"Opening and restoring a copy\""

TABLES="$(own_tables)" || refuse "$UNREADABLE"
[ "$TABLES" -eq 0 ] || refuse "the target is not empty ($TABLES tables, views and counters). This script never overwrites: use a new, empty database. If this is the live database, stop here"

# An extension in another schema would make the restore fail at the very end. Default rights that open new tables to
# everyone or to Supabase's web roles would expose the restored customers. Both must be right before any data lands.
WANTED="$(awk '{ printf "%s(\047%s\047, \047%s\047)", (NR > 1 ? ", " : ""), $1, $2 }' "$TMP/extensions")"
FIXES="$(target "SELECT format('  DROP EXTENSION %I;', e.extname)
    FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    JOIN (VALUES $WANTED) AS wanted (name, schema) ON wanted.name = e.extname WHERE n.nspname <> wanted.schema
  UNION ALL
  SELECT DISTINCT format('  ALTER DEFAULT PRIVILEGES%s REVOKE ALL ON %s FROM %s;',
      CASE WHEN d.defaclnamespace = 0 THEN '' ELSE ' IN SCHEMA public' END,
      CASE d.defaclobjtype WHEN 'r' THEN 'TABLES' ELSE 'SEQUENCES' END,
      CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END)
    FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = current_user)
      AND d.defaclnamespace IN (0, to_regnamespace('public')) AND d.defaclobjtype IN ('r', 'S')
      AND (a.grantee = 0 OR pg_get_userbyid(a.grantee) IN ('anon', 'authenticated'))")" || refuse "$UNREADABLE"
[ -z "$FIXES" ] || refuse "the target is not ready. Run these lines on it, then start the restore again:
$FIXES
(DROP EXTENSION: it sits in another schema than in the backup; the restore puts it back in the right one.
 REVOKE: without it these roles could read every restored table, customers included.)"

# ── The restore ───────────────────────────────────────────────────────────────────────────────────────
# Schema public exists everywhere, and a normal login role may not set the comment of an extension.
grep -v -E ' SCHEMA - public | COMMENT - (SCHEMA public|EXTENSION) ' "$TMP/list" >"$TMP/to-restore"
case "$(pg_restore --help)" in *--restrict-key*) ;; *) refuse "$NO_PROTECTED_MODE $NEWER_PROGRAMS" ;; esac
WORD="$(random_word)"
[ "${#WORD}" -ge 20 ] || refuse "no random word could be made from /dev/urandom"
pg_restore --no-owner --no-acl --restrict-key="$WORD" -L "$TMP/to-restore" -f - "$BACKUP" |
  without_supabase_setting >"$TMP/restore.sql" || bad_file
# Before its first command the text may hold only comments and empty lines. psql also ends a line at a carriage return
# that stands alone and awk does not, so such a line is refused.
FIRST="$(LC_ALL=C awk '{ sub(/\r$/, "") } /\r/ { print "a lone carriage return"; exit }
  /^(--|[[:space:]]*$)/ { next } { print; exit }' "$TMP/restore.sql")"
[ "$FIRST" = "\\restrict $WORD" ] || refuse "$NO_PROTECTED_MODE Its first command is not the one asked from pg_restore"
# A table name with a line break is missing from the counted names. It shows as a COPY line on which a quoted name does
# not close: an odd number of double quotes.
LC_ALL=C awk '{ sub(/\r$/, "") } copying { if ($0 == "\\.") copying = 0; next }
  /^COPY / { line = $0; if (gsub(/"/, "", line) % 2) exit 1; if ($0 ~ / FROM stdin;$/) copying = 1 }' "$TMP/restore.sql" || refuse "$BAD_NAME"
echo "restoring"
LOADING=1
for schema in public $(cut -d ' ' -f 2 "$TMP/extensions" | sort -u); do
  target "CREATE SCHEMA IF NOT EXISTS $schema" || refuse "this login role may not create schemas in the target"
done
psql -X -q -v ON_ERROR_STOP=1 --single-transaction -f "$TMP/restore.sql" "$TARGET_DATABASE_URL" >/dev/null || unfinished

COUNTS="$(awk -F '\t' '{ name = $1; gsub(/\047/, "\047\047", name)
  printf "%sSELECT \047%s\047, count(*) FROM ONLY %s\n", (NR > 1 ? "UNION ALL " : ""), name, $1 }' "$TMP/rows")"
target "$COUNTS" | LC_ALL=C sort >"$TMP/in-target" || written "its tables could not be counted"
LC_ALL=C sort "$TMP/rows" >"$TMP/in-file"
cmp -s "$TMP/in-file" "$TMP/in-target" || written "these tables have another number of rows than the file (< file, > target):
$(diff "$TMP/in-file" "$TMP/in-target" | grep '^[<>]')"
target "ANALYZE" || echo "note: ANALYZE did not finish; the database answers slowly until it has run"
awk -F '\t' '{ rows += $2 } END { printf "restore ok: %d tables, %d rows, the same numbers as in the file\n", NR, rows }' "$TMP/rows"
echo "Do not let a server use it yet. What is still to do: RUNBOOK.md, \"Backups and restore\"."
