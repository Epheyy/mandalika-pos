# Sourced by db-backup.test.sh and db-restore.test.sh: a real PostgreSQL that the test makes itself, a source
# database with the app's real migrations, and small check functions.
#
# Needs initdb, pg_ctl, psql, pg_dump and pg_restore (version 17 or newer, for a restore 17.6 or newer) on PATH, or their folder in PG_BIN.
# No Docker, no network, no real database: the server lives in a temp folder, listens on 127.0.0.1 with a
# random password, and is stopped and removed when the test ends.
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGOPTIONS PGSERVICE PGSSLMODE DATABASE_URL TARGET_DATABASE_URL
SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FAILS=0
OUT=""

ok() { echo "PASS: $1"; }
bad() { echo "FAIL: $1"; [ -z "$OUT" ] || printf '%s\n' "$OUT" | tail -n 12 | sed 's/^/    | /'; FAILS=$((FAILS + 1)); }
check() { local name="$1"; shift; if "$@"; then ok "$name"; else bad "$name"; fi; }   # check <name> <command...>
is() { [ "$1" = "$2" ] || { echo "    got '$1', want '$2'"; return 1; }; }              # is <got> <want>
refused() { [ "$RC" -ne 0 ]; }
worked() { [ "$RC" -eq 0 ]; }
said() { grep -q -- "$1" <<<"$OUT"; }                        # said <pattern>: the last run printed it
refused_saying() { refused && said "$1"; }                   # a failure counts only with the right reason
finish() {
  [ "$FAILS" -eq 0 ] || { echo "$FAILS failure(s)"; exit 1; }
  echo "all passed"
}

# ── A throwaway server ────────────────────────────────────────────────────────────────────────────────
find_pg_bin() {
  if [ -n "${PG_BIN:-}" ]; then printf '%s\n' "$PG_BIN"; return; fi
  if command -v initdb >/dev/null 2>&1; then dirname "$(command -v initdb)"; return; fi
  ls -d /usr/lib/postgresql/*/bin "/c/Program Files/PostgreSQL"/*/bin 2>/dev/null | sort -V | tail -n 1
}
PG_BIN="$(find_pg_bin)"
[ -n "$PG_BIN" ] && [ -d "$PG_BIN" ] || { echo "FAIL: PostgreSQL programs not found; set PG_BIN" >&2; exit 1; }
export PATH="$PG_BIN:$PATH"
REAL_PG_DUMP="$(command -v pg_dump)"; REAL_PG_RESTORE="$(command -v pg_restore)"; REAL_PSQL="$(command -v psql)"
export REAL_PG_DUMP REAL_PG_RESTORE REAL_PSQL

WORK="$(mktemp -d)"
stop_all() {
  pg_ctl -D "$WORK/data" -m immediate -w stop >/dev/null 2>&1 </dev/null
  rm -rf "$WORK"
}
trap stop_all EXIT
trap 'exit 130' INT TERM

PW="pw$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
printf '%s' "$PW" >"$WORK/pw"
initdb -D "$WORK/data" -U super -A scram-sha-256 --pwfile="$WORK/pw" -E UTF8 --locale=C --no-sync >"$WORK/initdb.log" 2>&1 ||
  { echo "FAIL: initdb did not work (it refuses to run as root)" >&2; tail -n 5 "$WORK/initdb.log" >&2; exit 1; }
STARTED=""
for _ in 1 2 3 4 5; do
  PORT=$((20000 + RANDOM % 5000))
  # Output to files, not to a pipe: on Windows the server keeps the pipe open and the caller would wait forever.
  if pg_ctl -D "$WORK/data" -l "$WORK/server.log" -w -t 30 -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off -c synchronous_commit=off -c full_page_writes=off" \
    start >/dev/null 2>&1 </dev/null; then STARTED=1; break; fi
done
[ -n "$STARTED" ] || { echo "FAIL: the test server did not start" >&2; tail -n 5 "$WORK/server.log" >&2; exit 1; }

url() { printf 'postgresql://%s:%s@127.0.0.1:%s/%s' "${2:-super}" "$PW" "$PORT" "$1"; }   # url <database> [login role]
sql() { psql -X -q -At -v ON_ERROR_STOP=1 "$(url "$1")" -c "$2" | tr -d '\r'; }            # sql <database> <query>
# A restore refuses a superuser, so what it fills belongs to a normal login role.
sql postgres "CREATE ROLE restorer LOGIN PASSWORD '$PW'"
new_db() { sql postgres "CREATE DATABASE $1${2:+ TEMPLATE $2} OWNER restorer"; }   # new_db <name> [template]
tables_in() { sql "$1" "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'"; }
# The whole content as text: structure, rows and counters. Two databases with the same text are the same.
text_of() { pg_dump --no-owner --no-acl --schema=public "$(url "$1")" | tr -d '\r' | grep -v -E '^\\(un)?restrict ' >"$2"; }
same_as_source() { text_of "$1" "$WORK/now.txt"; cmp -s "$WORK/source.txt" "$WORK/now.txt" || { diff "$WORK/source.txt" "$WORK/now.txt" | head -n 6; return 1; }; }
dumps_in() { find "$1" -maxdepth 1 -name 'mandalika_*.dump' 2>/dev/null | sed 's|.*/||' | sort; }
newest_dump() { printf '%s/%s\n' "$1" "$(dumps_in "$1" | tail -n 1)"; }

# run <command...>: OUT = everything it printed, RC = how it ended. A password in the output always fails.
run() {
  OUT="$("$@" 2>&1)"; RC=$?
  case "$OUT" in *"$PW"*) OUT=""; bad "a password was printed by: ${*: -2:1}" ;; esac
}
backup() { run env DATABASE_URL="$1" bash "$SCRIPTS/db-backup.sh" "$2"; }            # backup <url> <folder>
restore() { run env TARGET_DATABASE_URL="$1" bash "$SCRIPTS/db-restore.sh" "$2"; }   # restore <url> <file>

# ── The source: like production (Supabase), pgcrypto sits in its own schema and the provider has a schema too ──
sql postgres "CREATE DATABASE src"
sql src "CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions;
         CREATE SCHEMA auth; CREATE TABLE auth.provider_table (id int); INSERT INTO auth.provider_table VALUES (1);
         CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());"
awk 'function done_with(n) { print "\nINSERT INTO schema_migrations (name) VALUES (\047" n "\047); COMMIT;" }
     FNR == 1 { if (name) done_with(name); n = split(FILENAME, part, "/"); name = part[n]; print "BEGIN;" } { print }
     END { done_with(name) }' "$SCRIPTS"/../backend/internal/db/migrations/*.sql >"$WORK/migrations.sql"
psql -X -q -v ON_ERROR_STOP=1 "$(url src)" -f "$WORK/migrations.sql" >"$WORK/migrations.log" 2>&1 ||
  { echo "FAIL: the app's migrations did not run on the test server" >&2; grep -v NOTICE "$WORK/migrations.log" | head -n 5 >&2; exit 1; }
# Rows that are easy to miscount or to damage: line breaks, tabs, an odd table name, and, in a table of one column, lines
# that look exactly like a part of the backup file.
sql src "CREATE TABLE \"Odd name (x)\" (id int, t text);
         INSERT INTO \"Odd name (x)\" VALUES (1, E'two\nlines'), (2, E'tab\there'), (3, NULL), (4, ''), (5, E'\nCOPY public.fake (id) FROM stdin;\n\\\\.\n');
         CREATE TABLE odd_lines (line text);
         INSERT INTO odd_lines VALUES (''), (E'\\\\.'), ('COPY public.fake (id) FROM stdin;'), ('ALTER TABLE ONLY public.customers ALTER COLUMN name SET (pg_attver=1);'), ('COPY of \"it');
         INSERT INTO customers (name, phone) SELECT 'Test ' || i, '0800' || i FROM generate_series(1, 500) i;
         CREATE TABLE bulk AS SELECT i, md5(i::text) || md5((i * 7)::text) AS filler FROM generate_series(1, 20000) i;"
text_of src "$WORK/source.txt"
grep -q 'COPY public.customers ' "$WORK/source.txt" || { echo "FAIL: the test could not read its own source database" >&2; exit 1; }
