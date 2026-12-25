#!/usr/bin/env bash
# Tests for db-restore.sh against a real, throwaway PostgreSQL. Run: bash scripts/db-restore.test.sh
# (needs the PostgreSQL programs on PATH or in PG_BIN, see lib/pg-test-server.sh)
set -uo pipefail
# shellcheck source=lib/pg-test-server.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/pg-test-server.sh"

backup "$(url src)" "$WORK/good"
check "(a backup to restore from)" worked
GOOD="$(newest_dump "$WORK/good")"
sql postgres "CREATE DATABASE plain"
sql postgres "CREATE DATABASE in_use TEMPLATE src"
sql in_use "DELETE FROM bulk WHERE i > 100"       # so that an overwrite would show
text_of in_use "$WORK/in_use.txt"
in_use_unchanged() { text_of in_use "$WORK/now.txt"; cmp -s "$WORK/in_use.txt" "$WORK/now.txt"; }

SIZE=$(wc -c <"$GOOD")
SAME_NAME="$WORK/$(basename "$GOOD")"
for keep in $((SIZE * 3 / 10)) $((SIZE * 6 / 10)) $((SIZE - 1)); do
  head -c "$keep" "$GOOD" >"$SAME_NAME"
  restore "$(url in_use)" "$SAME_NAME"
  check "a file cut to $keep of $SIZE bytes is refused as damaged" refused_saying "REFUSED: .*damaged"
  mv "$SAME_NAME" "$WORK/renamed.dump"
  restore "$(url plain)" "$WORK/renamed.dump"
  check "a file cut to $keep of $SIZE bytes is refused as damaged, also without the checksum in its name" refused_saying "REFUSED: .*damaged"
done
LC_ALL=C sed 's/DEFAULT 0 NOT NULL/DEFAULT 1 NOT NULL/' "$GOOD" >"$SAME_NAME"   # still readable, but wrong
check "(the damaged file really differs)" is "$(cmp -s "$GOOD" "$SAME_NAME"; echo $?)" 1
restore "$(url plain)" "$SAME_NAME"
check "a file with one changed table definition is refused as damaged" refused_saying "REFUSED: .*damaged"
check "after the damaged files, a database in use still has all its data" in_use_unchanged
check "after the damaged files, the empty database is still empty" is "$(tables_in plain)" 0

restore "$(url in_use)" "$GOOD"
check "a database that already holds tables is refused" refused_saying "REFUSED: the target is not empty"
check "after that refusal the database still has all its data" in_use_unchanged
for thing in "TABLE other_app (id int)" "VIEW other_app AS SELECT 1 AS id" "SEQUENCE other_app" "MATERIALIZED VIEW other_app AS SELECT 1 AS id"; do
  sql postgres "DROP DATABASE IF EXISTS other_app"; sql postgres "CREATE DATABASE other_app"; sql other_app "CREATE $thing"
  restore "$(url other_app)" "$GOOD"
  check "a database with nothing but one ${thing%% other_app*} of something else is refused" refused_saying "REFUSED: the target is not empty"
done
sql postgres "CREATE DATABASE with_extension"
sql with_extension "CREATE EXTENSION pg_stat_statements"     # its views sit in schema public, but they are not ours

pg_dump -Fc --schema=public -f "$WORK/other_tool.dump" "$(url src)"
restore "$(url plain)" "$WORK/other_tool.dump"
check "a dump that db-backup.sh did not make is refused with a clear reason" refused_saying "REFUSED: .*not made by db-backup.sh"
echo "this is not a dump" >"$WORK/text.dump"
restore "$(url plain)" "$WORK/text.dump"
check "a file that is no dump at all is refused with a clear reason" refused_saying "REFUSED: .*damaged"
restore "$(url no_such_database)" "$GOOD"
check "a target that cannot be reached is refused with a clear reason" refused_saying "REFUSED: .*cannot be read"
sql postgres "CREATE ROLE reader LOGIN PASSWORD '$PW'"
restore "$(url plain reader)" "$GOOD"
check "a login role that may not create anything is refused with a clear reason" refused_saying "REFUSED: this login role may not create schemas"
check "after all of these, the empty database is still empty" is "$(tables_in plain)" 0

for wrong in "secret/$PW" "secret%zz$PW" "secret@$PW"; do
  restore "postgresql://super:$wrong@127.0.0.1:$PORT/plain" "$GOOD"
  check "a connection string with a badly written password (${wrong%"$PW"}...) is refused, and nothing of it is shown" \
    eval 'refused_saying "connection string cannot be used" && ! said secret'
done
mkdir "$WORK/-d"; cp "$GOOD" "$WORK/-d/"
OUT="$(cd "$WORK" && TARGET_DATABASE_URL="$(url in_use)" bash "$SCRIPTS/db-restore.sh" "-d/$(basename "$GOOD")" 2>&1)"
check "a path that starts with a dash is read as a path" said "not empty"

cp "$GOOD" "$WORK/mandalika_20260101T000000Z.dump.partial"
restore "$(url plain)" "$WORK/mandalika_20260101T000000Z.dump.partial"
check "the leftover of a killed backup is refused" refused_saying "REFUSED: this backup never finished"
check "the leftover of a killed backup: still empty" is "$(tables_in plain)" 0

# The real programs with one thing changed (CHANGE): the backup seems to come from a newer server; it holds the private
# column setting that Supabase's server adds and no other PostgreSQL knows; pg_restore cannot work (as with a full disk);
# the connection is lost just after the target has saved everything; an old pg_restore does not know the option that
# sets the word of psql's protected mode; the text to load has no protected mode, has a word of its own, or holds a
# command for psql behind a lone carriage return; or a table has a name that no real database gives to its backup, or
# one with a line break.
mkdir "$WORK/stub-restore"
cat >"$WORK/stub-restore/pg_restore" <<'STUB_END'
#!/usr/bin/env bash
set -o pipefail
for a in "$@"; do
  if [ "$CHANGE:$a" = "newer-server:-l" ]; then "$REAL_PG_RESTORE" "$@" | sed -E 's/(Dumped from database version: ).*/\199.1/'; exit; fi
done
if [ "$CHANGE" = cannot-work ]; then echo "pg_restore: error: could not write: No space left on device" >&2; exit 1; fi
if [ "$CHANGE" = supabase ]; then
  "$REAL_PG_RESTORE" "$@" | awk '{ print } /^CREATE TABLE public\.customers \(/ { inside = 1 }
    inside && /^\);$/ { print "ALTER TABLE ONLY public.customers ALTER COLUMN name SET (pg_attver=24855848);"; inside = 0 }'
  exit
fi
if [ "$CHANGE" = old-program ]; then
  for a in "$@"; do case "$a" in --restrict-key*) echo "pg_restore: error: unrecognized option '$a'" >&2; exit 1 ;; esac; done
  "$REAL_PG_RESTORE" "$@" | grep -v -e '--restrict-key'
  exit
fi
if [ "$CHANGE" = foreign-word ]; then
  case " $* " in *" -L "*)
    "$REAL_PG_RESTORE" "$@" | sed -E 's/^\\(un)?restrict .*/\\\1restrict SomebodyElsesWord0123456789/
      /^\\restrict /a\
\\! mkdir psql-ran-a-command'
    exit ;;
  esac
fi
if [ "$CHANGE" = lone-return ]; then
  case " $* " in *" -L "*) printf -- '-- made by hand\r\\! mkdir psql-ran-a-command\n' ;; esac
  "$REAL_PG_RESTORE" "$@"
  exit
fi
if [ "$CHANGE" = broken-name ]; then
  "$REAL_PG_RESTORE" "$@" || exit
  case " $* " in *" -L "*) printf '%s\n' 'COPY public."x' 'y" (i) FROM stdin;' '\.' ;; esac
  exit
fi
if [ "$CHANGE" = unprotected ]; then
  case " $* " in *" -L "*) printf '%s\n' '-- made by hand' '' '\! mkdir psql-ran-a-command' ;; esac
  "$REAL_PG_RESTORE" "$@" | grep -v -E '^\\(un)?restrict '
  exit
fi
if [ "$CHANGE" = odd-name ]; then
  "$REAL_PG_RESTORE" "$@" || exit
  case " $* " in *" --data-only "*) printf '%s\n' 'COPY public.x\!y FROM stdin;' '\.' ;; esac
  exit
fi
"$REAL_PG_RESTORE" "$@"
STUB_END
cat >"$WORK/stub-restore/psql" <<'STUB_END'
#!/usr/bin/env bash
"$REAL_PSQL" "$@" || exit
case "$CHANGE:$*" in answer-lost:*--single-transaction*) echo "psql: error: connection to server was lost" >&2; exit 2 ;; esac
STUB_END
chmod +x "$WORK/stub-restore/pg_restore" "$WORK/stub-restore/psql"
restore_with() { CHANGE="$1" PATH="$WORK/stub-restore:$PATH" restore "$2" "$GOOD"; }

# The protected mode is what keeps a command in a manipulated backup from running on this computer.
pushd "$WORK" >/dev/null
restore_with unprotected "$(url plain)"
popd >/dev/null
check "a text to load without psql's protected mode is refused" refused_saying 'REFUSED: .*protected mode'
check "without the protected mode nothing in the text ran" [ ! -e "$WORK/psql-ran-a-command" ]
check "without the protected mode the target is still empty" is "$(tables_in plain)" 0
# The same for a text that brings its own word, for a command behind a lone carriage return (psql ends a line there,
# other programs do not), and with a pg_restore that cannot set the word.
for case in "foreign-word:a text that brings its own word for the protected mode" \
  "lone-return:a lone carriage return before the first command" "old-program:a pg_restore without --restrict-key"; do
  sql postgres "DROP DATABASE IF EXISTS word"; sql postgres "CREATE DATABASE word"
  rm -rf "$WORK/psql-ran-a-command"
  pushd "$WORK" >/dev/null
  restore_with "${case%%:*}" "$(url word)"
  popd >/dev/null
  check "${case#*:} is refused" refused_saying 'REFUSED: .*protected mode'
  check "${case#*:}: nothing in the text ran" [ ! -e "$WORK/psql-ran-a-command" ]
  check "${case#*:}: the target is still empty" is "$(tables_in word)" 0
done
check "the refusal of an old pg_restore names the version that is needed" said "17.6 or newer"
restore_with odd-name "$(url plain)"
check "a table name that could be read as a command is refused" refused_saying "REFUSED: .*table name"
check "after that refusal the target is still empty" is "$(tables_in plain)" 0
restore_with broken-name "$(url plain)"
check "a table name with a line break is refused" refused_saying "REFUSED: .*table name"
check "a table name with a line break: the target is still empty" is "$(tables_in plain)" 0

# Table names that the query which counts the rows must never see: a tab cuts the first name in two there, and the
# second one would then be read as a command for this computer. Both are real tables of a real backup.
sql postgres "CREATE DATABASE tricky TEMPLATE src"
sql tricky "CREATE TABLE \"zz$(printf '\t')\" (i int); CREATE TABLE \"zz\\! mkdir tab-ran &#\" (i int)"
backup "$(url tricky)" "$WORK/tricky"
check "(a backup with these table names)" worked
sql postgres "CREATE DATABASE from_tricky"
pushd "$WORK" >/dev/null
restore "$(url from_tricky)" "$(newest_dump "$WORK/tricky")"
popd >/dev/null
check "a backup with a tab in a table name is refused" refused_saying "REFUSED: .*table name"
check "the command hidden in the other table name never ran" [ ! -e "$WORK/tab-ran" ]
check "a backup with such table names: the target is still empty" is "$(tables_in from_tricky)" 0

restore_with newer-server "$(url plain)"
check "a target older than the server the backup comes from is refused" refused_saying "REFUSED: the target runs PostgreSQL"
check "a target older than the server the backup comes from: still empty" is "$(tables_in plain)" 0

restore_with cannot-work "$(url plain)"
check "an intact file that cannot be processed here is not called damaged" eval 'refused_saying "REFUSED: the file is intact" && ! said "older backup"'

sql postgres "CREATE DATABASE answer_lost"
restore_with answer-lost "$(url answer_lost)"
check "(the data did arrive before the connection was lost)" is "$(tables_in answer_lost)" "$(tables_in src)"
check "a lost connection at the very end: a failure, and no word of 'undone'" eval 'refused_saying "Do not use" && ! said undone'

mkdir "$WORK/tmp" "$WORK/tmp/mandalika-restore.old"; touch -t 202601010000 "$WORK/tmp/mandalika-restore.old"
TMPDIR="$WORK/tmp" restore "$(url plain)" "$GOOD"
check "a good file goes into an empty database" worked
check "no readable copy of the data stays in the temp folder, also not from an earlier crash" is "$(ls -A "$WORK/tmp")" ""
check "the restored database is the same as the source, rows and structure" same_as_source plain
check "the restored database is ready for quick answers (statistics are there)" is "$(sql plain "SELECT count(*) FROM pg_stat_user_tables WHERE relname = 'customers' AND last_analyze IS NOT NULL")" 1
restore "$(url with_extension)" "$GOOD"
check "views that belong to an extension do not count as tables of somebody else" worked

sql postgres "CREATE DATABASE from_supabase"
restore_with supabase "$(url from_supabase)"
check "a backup made on Supabase goes into an ordinary PostgreSQL" worked
check "a backup made on Supabase: the restored database is the same as the source" same_as_source from_supabase

# A target that loses a row while it is filled.
sql postgres "CREATE DATABASE lossy"
sql lossy "CREATE FUNCTION drop_one() RETURNS event_trigger LANGUAGE plpgsql AS 'BEGIN
             DELETE FROM public.customers WHERE phone = ''08001''; END';
           CREATE EVENT TRIGGER lose_a_row ON ddl_command_end WHEN TAG IN ('CREATE INDEX') EXECUTE FUNCTION drop_one()"
restore "$(url lossy)" "$GOOD"
check "a table with fewer rows than the file is a failure, and it is named" refused_saying "public\.customers.*499"

# Stopped while loading (every new index takes a moment, so that the signal arrives in the middle).
sql postgres "CREATE DATABASE slow"
sql slow "CREATE FUNCTION wait_a_bit() RETURNS event_trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(0.03); END';
          CREATE EVENT TRIGGER slow_down ON ddl_command_end WHEN TAG IN ('CREATE INDEX') EXECUTE FUNCTION wait_a_bit()"
TARGET_DATABASE_URL="$(url slow)" bash "$SCRIPTS/db-restore.sh" "$GOOD" >"$WORK/slow.txt" 2>&1 & pid=$!
for _ in $(seq 1 300); do grep -q '^restoring' "$WORK/slow.txt" && break; sleep 0.1; done
sleep 0.5; kill -TERM "$pid"; wait "$pid"; RC=$?; OUT="$(cat "$WORK/slow.txt")"
check "a restore that is stopped reports a failure" refused
if [ "$(tables_in slow)" = 0 ]; then check "a stopped restore says truthfully that all was undone" said undone
else check "a stopped restore says truthfully that the target holds unchecked data" said "Do not use"; fi

sql postgres "CREATE DATABASE fails_late"         # fails after the tables and all rows are in
sql fails_late "CREATE FUNCTION no_index() RETURNS event_trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''no index today''; END';
                CREATE EVENT TRIGGER no_index ON ddl_command_start WHEN TAG IN ('CREATE INDEX') EXECUTE FUNCTION no_index()"
restore "$(url fails_late)" "$GOOD"
check "a restore that fails half-way reports a failure and says that all was undone" refused_saying "RESTORE FAILED.*undone"
check "a restore that fails half-way leaves no tables behind" is "$(tables_in fails_late)" 0

# A new Supabase project, seen by its login role: no superuser, pgcrypto belongs to the provider, and new tables are
# open to the web roles by default. The rule of another role must not count, it does not apply to our tables.
for q in "CREATE ROLE app LOGIN PASSWORD '$PW'" "CREATE ROLE anon" "CREATE ROLE authenticated" "CREATE ROLE provider_admin" \
  "CREATE DATABASE supa OWNER app"; do sql postgres "$q"; done
sql supa "CREATE SCHEMA extensions; GRANT ALL ON SCHEMA extensions TO app; CREATE EXTENSION pgcrypto SCHEMA extensions;
          ALTER DEFAULT PRIVILEGES FOR ROLE app IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
          ALTER DEFAULT PRIVILEGES FOR ROLE app IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;
          ALTER DEFAULT PRIVILEGES FOR ROLE app GRANT SELECT ON TABLES TO PUBLIC;
          ALTER DEFAULT PRIVILEGES FOR ROLE provider_admin IN SCHEMA public GRANT ALL ON TABLES TO anon;"
psql -X -q "$(url supa app)" -c "CREATE EXTENSION pg_trgm SCHEMA extensions"     # switched on by hand, in the wrong place
restore "$(url supa app)" "$GOOD"
check "Supabase-like target that would open the customers table to the web is refused" refused_saying "REFUSED: the target is not ready"
check "Supabase-like target that would open the customers table to the web: still empty" is "$(tables_in supa)" 0
printf '%s\n' "$OUT" | sed -nE 's/^ +((ALTER|DROP) .*;)$/\1/p' >"$WORK/advice.sql"
check "the refusal prints the lines that put it right" [ -s "$WORK/advice.sql" ]
check "the normal login role can run those lines" psql -X -q -v ON_ERROR_STOP=1 "$(url supa app)" -f "$WORK/advice.sql"
restore "$(url supa app)" "$GOOD"
check "after those lines the restore works as the normal login role" worked
check "Supabase-like target: the restored database is the same as the source" same_as_source supa
check "Supabase-like target: neither the web roles nor everybody have any right on any table or counter" is \
  "$(sql supa "SELECT count(*) FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a LEFT JOIN pg_roles r ON r.oid = a.grantee
               WHERE c.relnamespace = 'public'::regnamespace AND (a.grantee = 0 OR r.rolname IN ('anon', 'authenticated'))")" 0

sql postgres "CREATE DATABASE staging_copy TEMPLATE src"
sql staging_copy "CREATE TABLE _staging_copy (restored_at timestamptz)"     # the marker copy-prod-to-staging.sh leaves
backup "$(url staging_copy)" "$WORK/staging"
restore "$(url in_use)" "$(newest_dump "$WORK/staging")"
check "a backup of the staging copy is announced as such" is "$(printf '%s\n' "$OUT" | grep -c 'STAGING')" 1

# A connection that dies without a word must end the restore too (see db-backup.test.sh).
mkdir "$WORK/spy"
cat >"$WORK/spy/psql" <<'SPY_END'
#!/usr/bin/env bash
previous=""
for a in "$@"; do
  case "$a" in postgres*://*) printf '%s\n' "$a" | sed -n 's/^[^?]*?//p' >>"$SPY_OUT" ;; esac
  case "$previous:$a" in -f:*query.sql) sed -n '1,2p' "$a" | tr -d '\r' | paste -s -d '|' - >>"$SPY_OUT.queries" ;; esac
  previous="$a"
done
"$REAL_PSQL" "$@"
SPY_END
chmod +x "$WORK/spy/psql"
sql postgres "CREATE DATABASE line_check"
SPY_OUT="$WORK/spy.txt" PATH="$WORK/spy:$PATH" restore "$(url line_check)" "$GOOD"
check "a restore with the settings against a dead connection works" worked
check "every connection of a restore carries them" is "$(sort -u "$WORK/spy.txt")" \
  "connect_timeout=20&keepalives_idle=15&keepalives_interval=5&keepalives_count=6&tcp_user_timeout=60000"
# The queries are run in the protected mode too, each with a word of its own.
QUERY='^\\restrict [A-Za-z0-9]{20,}\|SET standard_conforming_strings = on;$'
check "every query of a restore starts in psql's protected mode" is \
  "$(grep -c -v -E "$QUERY" "$WORK/spy.txt.queries")" 0
check "no word of the protected mode is used twice" is "$(sort "$WORK/spy.txt.queries" | uniq -d)" ""

finish
