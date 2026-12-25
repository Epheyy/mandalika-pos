#!/usr/bin/env bash
# Tests for db-restore.sh against a real, throwaway PostgreSQL. Run: bash scripts/db-restore.test.sh
# (needs the PostgreSQL programs on PATH or in PG_BIN, see lib/pg-test-server.sh)
set -uo pipefail
# shellcheck source=lib/pg-test-server.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/pg-test-server.sh"

backup "$(url src)" "$WORK/good"
check "(a backup to restore from)" worked
GOOD="$(newest_dump "$WORK/good")"
new_db plain
new_db in_use src
sql in_use "DELETE FROM bulk WHERE i > 100"       # so that an overwrite would show
text_of in_use "$WORK/in_use.txt"
in_use_unchanged() { text_of in_use "$WORK/now.txt"; cmp -s "$WORK/in_use.txt" "$WORK/now.txt"; }

SIZE=$(wc -c <"$GOOD")
SAME_NAME="$WORK/$(basename "$GOOD")"
for keep in $((SIZE * 3 / 10)) $((SIZE * 6 / 10)) $((SIZE - 1)); do
  head -c "$keep" "$GOOD" >"$SAME_NAME"
  restore "$(url in_use restorer)" "$SAME_NAME"
  check "a file cut to $keep of $SIZE bytes is refused as damaged" refused_saying "REFUSED: .*damaged"
  mv "$SAME_NAME" "$WORK/renamed.dump"
  restore "$(url plain restorer)" "$WORK/renamed.dump"
  check "a file cut to $keep of $SIZE bytes is refused as damaged, also without the checksum in its name" refused_saying "REFUSED: .*damaged"
done
LC_ALL=C sed 's/DEFAULT 0 NOT NULL/DEFAULT 1 NOT NULL/' "$GOOD" >"$SAME_NAME"   # still readable, but wrong
check "(the damaged file really differs)" is "$(cmp -s "$GOOD" "$SAME_NAME"; echo $?)" 1
restore "$(url plain restorer)" "$SAME_NAME"
check "a file with one changed table definition is refused as damaged" refused_saying "REFUSED: .*damaged"
check "after the damaged files, a database in use still has all its data" in_use_unchanged
check "after the damaged files, the empty database is still empty" is "$(tables_in plain)" 0

restore "$(url in_use restorer)" "$GOOD"
check "a database that already holds tables is refused" refused_saying "REFUSED: the target is not empty"
check "after that refusal the database still has all its data" in_use_unchanged
for thing in "TABLE other_app (id int)" "VIEW other_app AS SELECT 1 AS id" "SEQUENCE other_app" "MATERIALIZED VIEW other_app AS SELECT 1 AS id"; do
  sql postgres "DROP DATABASE IF EXISTS other_app"; new_db other_app; sql other_app "CREATE $thing"
  restore "$(url other_app restorer)" "$GOOD"
  check "a database with nothing but one ${thing%% other_app*} of something else is refused" refused_saying "REFUSED: the target is not empty"
done
new_db with_extension
sql with_extension "CREATE EXTENSION pg_stat_statements"     # its views sit in schema public, but they are not ours

pg_dump -Fc --schema=public -f "$WORK/other_tool.dump" "$(url src)"
restore "$(url plain restorer)" "$WORK/other_tool.dump"
check "a dump that db-backup.sh did not make is refused with a clear reason" refused_saying "REFUSED: .*not made by db-backup.sh"
echo "this is not a dump" >"$WORK/text.dump"
restore "$(url plain restorer)" "$WORK/text.dump"
check "a file that is no dump at all is refused with a clear reason" refused_saying "REFUSED: .*damaged"
restore "$(url no_such_database restorer)" "$GOOD"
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
OUT="$(cd "$WORK" && TARGET_DATABASE_URL="$(url in_use restorer)" bash "$SCRIPTS/db-restore.sh" "-d/$(basename "$GOOD")" 2>&1)"
check "a path that starts with a dash is read as a path" said "not empty"

cp "$GOOD" "$WORK/mandalika_20260101T000000Z.dump.partial"
restore "$(url plain restorer)" "$WORK/mandalika_20260101T000000Z.dump.partial"
check "the leftover of a killed backup is refused" refused_saying "REFUSED: this backup never finished"
check "the leftover of a killed backup: still empty" is "$(tables_in plain)" 0

# What is in a backup also runs as SQL on the server, where psql's protected mode does not reach: a function can tell the
# server to start a program. The server does that only for a role with that right, so such a role is refused.
new_db with_program src
sql with_program "CREATE TABLE zz_t (t text);
  CREATE FUNCTION zz_run() RETURNS int LANGUAGE plpgsql AS 'BEGIN COPY public.zz_t FROM PROGRAM ''mkdir server-ran''; RETURN 1; END';
  CREATE MATERIALIZED VIEW zz_view AS SELECT zz_run() AS done"
check "(the function in the source really starts a program on the server)" [ -d "$WORK/data/server-ran" ]
backup "$(url with_program)" "$WORK/program"
check "(a backup with such a function)" worked
rm -rf "$WORK/data/server-ran"
new_db no_rights
restore "$(url no_rights)" "$(newest_dump "$WORK/program")"
check "a superuser is refused as the login role of a restore" refused_saying "REFUSED: the login role .*superuser"
check "a superuser: no program was started on the server" [ ! -e "$WORK/data/server-ran" ]
check "a superuser: the target is still empty" is "$(tables_in no_rights)" 0
restore "$(url no_rights)?options=-c%20role%3Drestorer" "$(newest_dump "$WORK/program")"
check "a superuser that only switches to a normal role is refused" refused_saying "REFUSED: the login role .*superuser"
check "a superuser that only switches: no program was started on the server" [ ! -e "$WORK/data/server-ran" ]
# A database that was filled before may hold a setting that puts names of its own before those of the server.
new_db own_names
sql own_names "CREATE SCHEMA first; CREATE TABLE first.t (t text);
  CREATE FUNCTION first.run() RETURNS boolean LANGUAGE plpgsql AS 'BEGIN COPY first.t FROM PROGRAM ''mkdir server-ran''; RETURN false; END';
  CREATE VIEW first.pg_roles AS SELECT oid, rolname, first.run() AS rolsuper, rolcreaterole FROM pg_catalog.pg_roles;
  ALTER DATABASE own_names SET search_path = first, pg_catalog, public"
restore "$(url own_names)" "$GOOD"
check "a superuser is refused, also by a database with names of its own" refused_saying "REFUSED: the login role .*superuser"
check "a database with names of its own: no program was started on the server" [ ! -e "$WORK/data/server-ran" ]
for grant in "pg_execute_server_program" "pg_read_server_files" "pg_write_server_files" "super" \
  "pg_execute_server_program WITH ADMIN TRUE, INHERIT FALSE, SET FALSE"; do
  role="member$((member = ${member:-0} + 1))"
  sql postgres "CREATE ROLE $role LOGIN PASSWORD '$PW'"
  sql postgres "GRANT ${grant%% *} TO $role ${grant#"${grant%% *}"}"
  sql postgres "CREATE DATABASE $role OWNER $role"
  restore "$(url "$role" "$role")" "$(newest_dump "$WORK/program")"
  check "a member of $grant is refused" refused_saying "REFUSED: the login role "
  check "a member of $grant: the target is still empty" is "$(tables_in "$role")" 0
done
restore "$(url no_rights restorer)" "$(newest_dump "$WORK/program")"
check "as a normal login role the server refuses the program, and all is undone" refused_saying "RESTORE FAILED.*undone"
check "as a normal login role: no program was started on the server" [ ! -e "$WORK/data/server-ran" ]

# Lines in a function or a comment that only look like the start of a data block are no reason to refuse.
noted() { printf "CREATE OR REPLACE FUNCTION noted() RETURNS int LANGUAGE plpgsql AS '
BEGIN
/*
%s
COPY public.fake (id) FROM stdin;
*/
RETURN 1;
END';" "$1"; }   # noted <a line in the function>
new_db copy_words src
sql copy_words "$(noted 'COPY of "the row')
  COMMENT ON TABLE bulk IS 'first
COPY of it'"
backup "$(url copy_words)" "$WORK/words"
new_db from_words
restore "$(url from_words restorer)" "$(newest_dump "$WORK/words")"
check "a function or a comment with a line that starts with COPY restores" worked
# But such a function must not hide a table name with a line break (this one sorts before all others).
sql copy_words "$(noted 'nothing') CREATE TABLE \"AAA
y\" (i int)"
backup "$(url copy_words)" "$WORK/hidden"
new_db from_hidden
restore "$(url from_hidden restorer)" "$(newest_dump "$WORK/hidden")"
check "a table name with a line break behind such a function is refused" refused_saying "REFUSED: .*table name"
check "a table name with a line break behind such a function: still empty" is "$(tables_in from_hidden)" 0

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
case "$CHANGE:$1" in
  old-restore:--version | old-both:--version) echo "pg_restore (PostgreSQL) 17.5"; exit ;;
  old-major:--version) echo "pg_restore (PostgreSQL) 16.10"; exit ;;
  just-new:--version) echo "pg_restore (PostgreSQL) 17.6"; exit ;;
esac
if [ "$CHANGE" = command-first ]; then
  case " $* " in *" -L "*) printf '%s\n' '\! mkdir psql-ran-a-command' ;; esac
  "$REAL_PG_RESTORE" "$@"
  exit
fi
if [ "$CHANGE" = quoted-name ]; then
  "$REAL_PG_RESTORE" "$@" || exit
  case " $* " in *" --data-only "*) printf '%s\n' "COPY public.\"a${BAD}b\" FROM stdin;" '\.' ;; esac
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
  case " $* " in *" -L "* | *" --data-only "*) printf '%s\n' 'COPY public."x' 'y" (i) FROM stdin;' '\.' ;; esac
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
case "$CHANGE:$1" in
  old-psql:--version | old-both:--version) echo "psql (PostgreSQL) 17.5"; exit ;;
  old-major:--version) echo "psql (PostgreSQL) 16.10"; exit ;;
  just-new:--version) echo "psql (PostgreSQL) 17.6 (Debian 17.6-1)"; exit ;;
  old-psql:* | old-both:* | old-major:*) echo 'psql: error: invalid command \restrict' >&2; exit 3 ;;
esac
"$REAL_PSQL" "$@" || exit
case "$CHANGE:$*" in answer-lost:*--single-transaction*) echo "psql: error: connection to server was lost" >&2; exit 2 ;; esac
STUB_END
cat >"$WORK/stub-restore/od" <<'STUB_END'
#!/usr/bin/env bash
if [ "$CHANGE" = short-word ]; then echo " ab12"; exit; fi
exec "$REAL_OD" "$@"
STUB_END
chmod +x "$WORK/stub-restore/pg_restore" "$WORK/stub-restore/psql" "$WORK/stub-restore/od"
REAL_OD="$(command -v od)"; export REAL_OD
restore_with() { CHANGE="$1" PATH="$WORK/stub-restore:$PATH" restore "$2" "$GOOD"; }

# The protected mode is what keeps a command in a manipulated backup from running on this computer.
pushd "$WORK" >/dev/null
restore_with unprotected "$(url plain restorer)"
popd >/dev/null
check "a text to load without psql's protected mode is refused" refused_saying 'REFUSED: .*protected mode'
check "without the protected mode nothing in the text ran" [ ! -e "$WORK/psql-ran-a-command" ]
check "without the protected mode the target is still empty" is "$(tables_in plain)" 0
# The same for a text that brings its own word, for a command behind a lone carriage return (psql ends a line there,
# other programs do not), and with a pg_restore that cannot set the word.
for case in "foreign-word:a text that brings its own word for the protected mode" \
  "lone-return:a lone carriage return before the first command" "command-first:a command before the first line of the protected mode" \
  "old-program:a pg_restore without --restrict-key" "old-restore:a pg_restore older than 17.6" \
  "old-psql:a psql older than 17.6" "old-both:an installation older than 17.6" "old-major:an installation of version 16.10"; do
  sql postgres "DROP DATABASE IF EXISTS word"; new_db word
  rm -rf "$WORK/psql-ran-a-command"
  pushd "$WORK" >/dev/null
  restore_with "${case%%:*}" "$(url word restorer)"
  popd >/dev/null
  check "${case#*:} is refused" refused_saying 'REFUSED: .*protected mode'
  check "${case#*:}: nothing in the text ran" [ ! -e "$WORK/psql-ran-a-command" ]
  check "${case#*:}: the target is still empty" is "$(tables_in word)" 0
  case "${case%%:*}" in old-*) check "${case#*:}: the refusal names the version that is needed" said "17.6 or newer" ;; esac
done
new_db just_new
restore_with just-new "$(url just_new restorer)"
check "programs of exactly 17.6 are accepted" worked
new_db short_word
restore_with short-word "$(url short_word restorer)"
check "a restore without a long enough random word is refused" refused_saying "REFUSED: no random word"
check "a restore without a long enough random word: still empty" is "$(tables_in short_word)" 0
restore_with odd-name "$(url plain restorer)"
check "a table name that could be read as a command is refused" refused_saying "REFUSED: .*table name"
check "after that refusal the target is still empty" is "$(tables_in plain)" 0
restore_with broken-name "$(url plain restorer)"
check "a table name with a line break is refused" refused_saying "REFUSED: .*table name"
check "a table name with a line break: the target is still empty" is "$(tables_in plain)" 0
# Each of these characters on its own.
for case in $'\t:a tab' $'\001:another control character' '\:a backslash' "':a single quote"; do
  sql postgres "DROP DATABASE IF EXISTS quoted"; new_db quoted
  BAD="${case%%:*}" restore_with quoted-name "$(url quoted restorer)"
  check "a table name with ${case#*:} is refused" refused_saying "REFUSED: .*table name"
  check "a table name with ${case#*:}: the target is still empty" is "$(tables_in quoted)" 0
done
# The first line of this name looks like a complete line of its own.
new_db half_line src
sql half_line 'CREATE TABLE "x"" FROM stdin;
y" (i int)'
backup "$(url half_line)" "$WORK/half"
check "(a backup with this table name)" worked
new_db from_half_line
restore "$(url from_half_line restorer)" "$(newest_dump "$WORK/half")"
check "a table name whose first line looks complete is refused" refused_saying "REFUSED: .*table name"
check "a table name whose first line looks complete: still empty" is "$(tables_in from_half_line)" 0

# Table names that the query which counts the rows must never see: a tab cuts the first name in two there, and the
# second one would then be read as a command for this computer. Both are real tables of a real backup.
new_db tricky src
sql tricky "CREATE TABLE \"zz$(printf '\t')\" (i int); CREATE TABLE \"zz\\! mkdir tab-ran &#\" (i int)"
backup "$(url tricky)" "$WORK/tricky"
check "(a backup with these table names)" worked
new_db from_tricky
pushd "$WORK" >/dev/null
restore "$(url from_tricky restorer)" "$(newest_dump "$WORK/tricky")"
popd >/dev/null
check "a backup with a tab in a table name is refused" refused_saying "REFUSED: .*table name"
check "the command hidden in the other table name never ran" [ ! -e "$WORK/tab-ran" ]
check "a backup with such table names: the target is still empty" is "$(tables_in from_tricky)" 0

restore_with newer-server "$(url plain restorer)"
check "a target older than the server the backup comes from is refused" refused_saying "REFUSED: the target runs PostgreSQL"
check "a target older than the server the backup comes from: still empty" is "$(tables_in plain)" 0

restore_with cannot-work "$(url plain restorer)"
check "an intact file that cannot be processed here is not called damaged" eval 'refused_saying "REFUSED: the file is intact" && ! said "older backup"'

new_db answer_lost
restore_with answer-lost "$(url answer_lost restorer)"
check "(the data did arrive before the connection was lost)" is "$(tables_in answer_lost)" "$(tables_in src)"
check "a lost connection at the very end: a failure, and no word of 'undone'" eval 'refused_saying "Do not use" && ! said undone'

mkdir "$WORK/tmp" "$WORK/tmp/mandalika-restore.old"; touch -t 202601010000 "$WORK/tmp/mandalika-restore.old"
TMPDIR="$WORK/tmp" restore "$(url plain restorer)" "$GOOD"
check "a good file goes into an empty database" worked
check "no readable copy of the data stays in the temp folder, also not from an earlier crash" is "$(ls -A "$WORK/tmp")" ""
check "the restored database is the same as the source, rows and structure" same_as_source plain
check "the restored database is ready for quick answers (statistics are there)" is "$(sql plain "SELECT count(*) FROM pg_stat_user_tables WHERE relname = 'customers' AND last_analyze IS NOT NULL")" 1
restore "$(url with_extension restorer)" "$GOOD"
check "views that belong to an extension do not count as tables of somebody else" worked

new_db from_supabase
restore_with supabase "$(url from_supabase restorer)"
check "a backup made on Supabase goes into an ordinary PostgreSQL" worked
check "a backup made on Supabase: the restored database is the same as the source" same_as_source from_supabase

# A target that loses a row while it is filled.
new_db lossy
sql lossy "CREATE FUNCTION drop_one() RETURNS event_trigger LANGUAGE plpgsql AS 'BEGIN
             DELETE FROM public.customers WHERE phone = ''08001''; END';
           CREATE EVENT TRIGGER lose_a_row ON ddl_command_end WHEN TAG IN ('CREATE INDEX') EXECUTE FUNCTION drop_one()"
restore "$(url lossy restorer)" "$GOOD"
check "a table with fewer rows than the file is a failure, and it is named" refused_saying "public\.customers.*499"

# A table without any data block in the file, not even an empty one: there is nothing to compare it with.
pg_dump -Fc --no-owner --no-acl --schema=public --extension=pg_trgm --extension=pgcrypto --exclude-table-data=public.bulk \
  -f "$WORK/no_rows.dump" "$(url src)"
new_db no_rows
restore "$(url no_rows restorer)" "$WORK/no_rows.dump"
check "a table that the file holds no data for is a failure, and it is named" refused_saying "NOT GOOD: .*not compared.*: bulk$"

# Stopped while loading (every new index takes a moment, so that the signal arrives in the middle).
new_db slow
sql slow "CREATE FUNCTION wait_a_bit() RETURNS event_trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(0.03); END';
          CREATE EVENT TRIGGER slow_down ON ddl_command_end WHEN TAG IN ('CREATE INDEX') EXECUTE FUNCTION wait_a_bit()"
TARGET_DATABASE_URL="$(url slow restorer)" bash "$SCRIPTS/db-restore.sh" "$GOOD" >"$WORK/slow.txt" 2>&1 & pid=$!
for _ in $(seq 1 300); do grep -q '^restoring' "$WORK/slow.txt" && break; sleep 0.1; done
sleep 0.5; kill -TERM "$pid"; wait "$pid"; RC=$?; OUT="$(cat "$WORK/slow.txt")"
check "a restore that is stopped reports a failure" refused
if [ "$(tables_in slow)" = 0 ]; then check "a stopped restore says truthfully that all was undone" said undone
else check "a stopped restore says truthfully that the target holds unchecked data" said "Do not use"; fi

new_db fails_late         # fails after the tables and all rows are in
sql fails_late "CREATE FUNCTION no_index() RETURNS event_trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''no index today''; END';
                CREATE EVENT TRIGGER no_index ON ddl_command_start WHEN TAG IN ('CREATE INDEX') EXECUTE FUNCTION no_index()"
restore "$(url fails_late restorer)" "$GOOD"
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

new_db staging_copy src
sql staging_copy "CREATE TABLE _staging_copy (restored_at timestamptz)"     # the marker copy-prod-to-staging.sh leaves
backup "$(url staging_copy)" "$WORK/staging"
restore "$(url in_use restorer)" "$(newest_dump "$WORK/staging")"
check "a backup of the staging copy is announced as such" is "$(printf '%s\n' "$OUT" | grep -c 'STAGING')" 1

# A connection that dies without a word must end the restore too (see db-backup.test.sh).
mkdir "$WORK/spy"
cat >"$WORK/spy/psql" <<'SPY_END'
#!/usr/bin/env bash
previous=""
for a in "$@"; do
  case "$a" in postgres*://*) printf '%s\n' "$a" | sed -n 's/^[^?]*?//p' >>"$SPY_OUT" ;; esac
  case "$previous:$a" in -f:*restore.sql) grep -m 1 '^\\restrict ' "$a" | tr -d '\r' >>"$SPY_OUT.loads" ;; esac
  case "$previous:$a" in -f:*query.sql) sed -n '1,3p' "$a" | tr -d '\r' | paste -s -d '|' - >>"$SPY_OUT.queries" ;; esac
  previous="$a"
done
"$REAL_PSQL" "$@"
SPY_END
chmod +x "$WORK/spy/psql"
new_db line_check
SPY_OUT="$WORK/spy.txt" PATH="$WORK/spy:$PATH" restore "$(url line_check restorer)" "$GOOD"
check "a restore with the settings against a dead connection works" worked
check "every connection of a restore carries them" is "$(sort -u "$WORK/spy.txt")" \
  "connect_timeout=20&keepalives_idle=15&keepalives_interval=5&keepalives_count=6&tcp_user_timeout=60000"
# The queries are run in the protected mode too, each with a word of its own, and use only the server's own names.
QUERY='^\\restrict [A-Za-z0-9]{20,}\|SET standard_conforming_strings = on;\|SET search_path = pg_catalog;$'
check "every query of a restore starts in psql's protected mode" is \
  "$(grep -c -v -E "$QUERY" "$WORK/spy.txt.queries")" 0
check "no word of the protected mode is used twice" is "$(sort "$WORK/spy.txt.queries" | uniq -d)" ""
new_db line_check_again
SPY_OUT="$WORK/spy.txt" PATH="$WORK/spy:$PATH" restore "$(url line_check_again restorer)" "$GOOD"
check "(a second restore)" worked
check "the text of each restore is loaded with a word of its own" is \
  "$(grep -E '^\\restrict [A-Za-z0-9]{20,}$' "$WORK/spy.txt.loads" | sort -u | wc -l | tr -d ' ')" 2

finish
