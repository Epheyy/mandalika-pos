# Sourced helpers for db-backup.sh, db-restore.sh and db-after-restore.sh. No side effects at source time.
# The caller must have set -o pipefail, or archive_rows cannot report a damaged file.

# shellcheck source=../dsn-label.sh
. "$(dirname "${BASH_SOURCE[0]}")/../dsn-label.sh"
# shellcheck source=../staging/guard.sh
. "$(dirname "${BASH_SOURCE[0]}")/../staging/guard.sh"

# need <tool>: stop with a clear message when a PostgreSQL client program is missing.
need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "missing tool: $1 (install the PostgreSQL client programs and put their bin folder on PATH)" >&2
    exit 1
  }
}

# check_url <url>: refuse a connection string that a PostgreSQL program would print back in its error, password included.
check_url() {
  local rest="${1//%[0-9A-Fa-f][0-9A-Fa-f]/}"
  if [ "$(dsn_label "$1")" != "$(dsn_label "")" ]; then
    case "$rest" in *%* | *[[:space:]]*) ;; *) return 0 ;; esac
  fi
  echo "REFUSED: this connection string cannot be used. It must look like postgres://user:password@host:port/database," >&2
  echo "with special characters in the password written as codes (for example %40 for @). Nothing was changed." >&2
  exit 1
}

# with_line_check <url>: the same connection string, plus settings that end a dead connection after about a minute. A
# phone's network or an address translator can drop a line without telling either side, and pg_dump and psql would then
# wait forever. A setting that the string already has stays as it is.
with_line_check() {
  local url="$1" setting
  for setting in connect_timeout=20 keepalives_idle=15 keepalives_interval=5 keepalives_count=6 tcp_user_timeout=60000; do
    case "$url" in *[?\&]"${setting%%=*}="*) continue ;; esac
    case "$url" in *\?*) url="$url&$setting" ;; *) url="$url?$setting" ;; esac
  done
  printf '%s\n' "$url"
}

# What is in a backup also runs as SQL on the database server, where psql's protected mode does not reach: while it is
# restored, and later through a trigger that came with it. So the login role must have no right to start programs or to
# use files there, also not through a role that it can switch to. (Before PostgreSQL 16 a role with CREATEROLE can give
# itself those rights.) The query counts the roles that bring such a right: it must answer 0.
POWERFUL_ROLES="SELECT count(*) FROM pg_roles r WHERE pg_has_role(session_user, r.oid, 'MEMBER')
    AND (r.rolsuper OR r.rolname IN ('pg_execute_server_program', 'pg_read_server_files', 'pg_write_server_files')
      OR (r.rolcreaterole AND current_setting('server_version_num')::int < 160000))"
TOO_POWERFUL="the login role of the target may start programs or use files on the database server (it is a superuser, or a member of such a role). Use a normal login role that owns the database: docs/runbooks/backup.md, \"Opening and restoring a copy\""

# db_id <url>: a name for the database that fits in a file name: its Supabase project, else host, port and database.
db_id() {
  local id
  id="$(staging_ref "$1")"
  printf '%s\n' "${id:-$(dsn_label "$1")}" | tr -c 'A-Za-z0-9\n' '-'
}

# db_label <url>: host:port/database plus the Supabase project (staging and production share one host).
# Never the password.
db_label() {
  local ref
  ref="$(staging_ref "$1")"
  printf '%s%s\n' "$(dsn_label "$1")" "${ref:+, Supabase project $ref}"
}

# file_sha256 <file>: its sha256, all 64 characters.
file_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum <"$1"; else shasum -a 256 <"$1"; fi | cut -c1-64
}

# file_checksum <file>: the first 16 characters of its sha256. db-backup.sh puts them in the file name.
file_checksum() { file_sha256 "$1" | cut -c1-16; }

# archive_rows <file>: reads all table data in a custom-format dump and prints "<table><TAB><rows>" per table.
# Fails when the data is cut off or damaged. "pg_restore -l" cannot tell that: it reads only the table of
# contents at the start. Damage in the structure part (table definitions) passes here; only the checksum sees it.
# A table name with a line break leaves a quoted name open on its COPY line (an odd number of double quotes). Such a
# line is printed as it is, with 0 rows, so that db-restore.sh sees a name it does not accept.
archive_rows() {
  pg_restore --data-only -f - "$1" | LC_ALL=C awk '
    !copying && /^COPY / {
      line = $0
      if (gsub(/"/, "", line) % 2) { print $0 "\t0"; next }
      if ($0 !~ / FROM stdin;$/) next
      name = substr($0, 6)                       # schema.table, each part plain or in double quotes
      match(name, /^("([^"]|"")*"|[^". ]+)\.("([^"]|"")*"|[^" ]+)/)
      name = substr(name, 1, RLENGTH); rows = 0; copying = 1; next
    }
    copying && $0 == "\\." { print name "\t" rows; copying = 0; next }
    copying { rows++ }
    END { if (copying) exit 1 }'
}
