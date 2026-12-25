#!/usr/bin/env bash
# Tests for db-backup.sh against a real, throwaway PostgreSQL. Run: bash scripts/db-backup.test.sh
# (needs the PostgreSQL programs on PATH or in PG_BIN, see lib/pg-test-server.sh)
set -uo pipefail
# shellcheck source=lib/pg-test-server.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/pg-test-server.sh"

ID="127-0-0-1-$PORT-src"; SUM=0123456789abcdef     # parts of a file name

# A pg_dump that does not finish: it makes the real file, cuts it, and ends the way STUB says.
mkdir "$WORK/stub"
cat >"$WORK/stub/pg_dump" <<'STUB_END'
#!/usr/bin/env bash
"$REAL_PG_DUMP" "$@" || exit 99
prev=""; for a in "$@"; do [ "$prev" = "-f" ] && out="$a"; prev="$a"; done
size=$(wc -c <"$out"); keep=$((size * 6 / 10))
case "$STUB" in one-byte-short*) keep=$((size - 1)) ;; esac
head -c "$keep" "$out" >"$STUB_TMP" && cat "$STUB_TMP" >"$out"
case "$STUB" in
  dies | one-byte-short-dies) exit 1 ;;
  script-killed) kill -9 "$PPID"; sleep 1 ;;
esac
STUB_END
chmod +x "$WORK/stub/pg_dump"
backup_with_broken_dump() { STUB="$1" STUB_TMP="$WORK/stub.tmp" PATH="$WORK/stub:$PATH" backup "$(url src)" "$2"; }

# db-backup.sh names schema public and two extensions. A migration that brings another one must fail here, or its data
# would be missing from the backup without a word. (auth and extensions are made by this test, as on Supabase.)
check "the migrations use only the extensions that the backup holds" is \
  "$(sql src "SELECT string_agg(extname, ' ' ORDER BY extname) FROM pg_extension")" "pg_trgm pgcrypto plpgsql"
check "the migrations put everything into schema public" is \
  "$(sql src "SELECT string_agg(nspname, ' ' ORDER BY nspname) FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'")" "auth extensions public"

backup "$(url src)" "$WORK/good"
check "a normal backup works" worked
GOOD="$(newest_dump "$WORK/good")"
check "it leaves exactly one file" is "$(ls -A "$WORK/good" | wc -l | tr -d ' ')" 1
check "the file name says which database it is" is "$(basename "$GOOD" | cut -d_ -f2)" "127-0-0-1-$PORT-src"
check "the file name ends with the start of the file's own sha256" is "$(basename "$GOOD" .dump | sed 's/.*_//')" "$(sha256sum <"$GOOD" | cut -c1-16)"
check "it holds the app's tables" is "$(pg_restore -l "$GOOD" | grep -c ' TABLE public customers ')" 1
check "it leaves out the database provider's own tables" is "$(pg_restore -l "$GOOD" | grep -c 'provider_table')" 0
if [ "$(uname -s)" = Linux ]; then check "only the owner can read it" is "$(stat -c %a "$GOOD")" 600; fi

broken() { # <how pg_dump ends> <reason the backup must give>
  mkdir "$WORK/$1"; : >"$WORK/$1/mandalika_${ID}_20250101T020000Z_$SUM.dump"      # an older backup that must survive
  backup_with_broken_dump "$1" "$WORK/$1"
  check "pg_dump cut off ($1): the backup fails and says why" refused_saying "$2"
  check "pg_dump cut off ($1): no new finished backup, and the older one is still there" is \
    "$(dumps_in "$WORK/$1")" "mandalika_${ID}_20250101T020000Z_$SUM.dump"
}
broken dies "pg_dump did not finish"
broken one-byte-short-dies "pg_dump did not finish"
broken looks-fine "could not be read back in full"
broken one-byte-short "could not be read back in full"
broken script-killed ""
check "pg_dump cut off (dies): no unfinished file is left behind" is "$(ls -A "$WORK/dies" | wc -l | tr -d ' ')" 1

sql postgres "CREATE DATABASE empty_source"
sql empty_source "CREATE EXTENSION pgcrypto; CREATE EXTENSION pg_trgm; CREATE TABLE something_else (id int)"
backup "$(url empty_source)" "$WORK/empty"
check "a database without the app's tables is refused" refused_saying "does not hold the app's tables"
check "a database without the app's tables: no backup file" is "$(dumps_in "$WORK/empty")" ""

sql empty_source "CREATE TABLE schema_migrations (name text)"
backup "$(url empty_source)" "$WORK/empty"
check "a database where no migration ever ran is refused" refused_saying "does not hold the app's tables"

sql postgres "CREATE DATABASE lost_extension TEMPLATE src"
sql lost_extension "DROP EXTENSION pgcrypto CASCADE" 2>/dev/null
backup "$(url lost_extension)" "$WORK/lost_extension"
check "a database that lost one of the app's extensions is refused, not backed up without a word" refused

mkdir "$WORK/clock" "$WORK/busy"                    # a clock that stands still: two runs get the same name
printf '#!/usr/bin/env bash\necho 20260116T200000Z\n' >"$WORK/clock/date"; chmod +x "$WORK/clock/date"
echo "another run is writing here" >"$WORK/busy/mandalika_127-0-0-1-$PORT-src_20260116T200000Z.dump.partial"
PATH="$WORK/clock:$PATH" backup "$(url src)" "$WORK/busy"
check "a second run in the same second is refused" refused
check "a second run in the same second does not touch the file of the first" is "$(cat "$WORK/busy/"*)" "another run is writing here"
mkdir "$WORK/race"
for _ in 1 2; do PATH="$WORK/clock:$PATH" DATABASE_URL="$(url src)" bash "$SCRIPTS/db-backup.sh" "$WORK/race" >/dev/null 2>&1 & done
wait
check "two runs at the same moment: at least one backup" [ -n "$(dumps_in "$WORK/race")" ]
check "two runs at the same moment: every finished file matches its own checksum" is \
  "$(for f in $(dumps_in "$WORK/race"); do [ "$(sha256sum <"$WORK/race/$f" | cut -c1-16)" = "$(basename "$f" .dump | sed 's/.*_//')" ] || echo "$f"; done)" ""

mkdir "$WORK/old folder"
for d in 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16; do : >"$WORK/old folder/mandalika_${ID}_202601${d}T020000Z_$SUM.dump"; done
: >"$WORK/old folder/mandalika_${ID}_20260105T200000Z_$SUM.dump"             # a second one on the same day
: >"$WORK/old folder/mandalika_another-database_20250101T020000Z_$SUM.dump"  # far older, but not ours
leftover="$WORK/old folder/mandalika_${ID}_20260116T200000Z.dump.partial"; : >"$leftover"; touch -t 202601162000 "$leftover"
: >"$WORK/old folder/mandalika_${ID}_20990101T000000Z.dump.partial"          # another run, busy right now
: >"$WORK/old folder/notes.txt"
backup "$(url src)" "$WORK/old folder"
check "clean-up: the backup works in a folder with a space in its name" worked
check "clean-up: keeps every dump of the newest 14 days, removes older days" is \
  "$(dumps_in "$WORK/old folder" | grep -F "$ID" | cut -d_ -f3 | grep '^202601' | cut -c1-8 | tr '\n' ' ')" \
  "20260104 20260105 20260105 20260106 20260107 20260108 20260109 20260110 20260111 20260112 20260113 20260114 20260115 20260116 "
check "clean-up: an old unfinished file is removed, a fresh one and other files stay" is \
  "$(ls -A "$WORK/old folder" | grep -v '\.dump$' | tr '\n' ' ')" "mandalika_${ID}_20990101T000000Z.dump.partial notes.txt "
check "clean-up: the backup of another database in the same folder stays" is "$(dumps_in "$WORK/old folder" | grep -c another-database)" 1

mkdir "$WORK/shared"                                # another database has 14 newer days in the same folder
: >"$WORK/shared/mandalika_${ID}_20260101T020000Z_$SUM.dump"
for d in 01 02 03 04 05 06 07 08 09 10 11 12 13 14; do : >"$WORK/shared/mandalika_another-database_202602${d}T020000Z_$SUM.dump"; done
backup "$(url src)" "$WORK/shared"
check "clean-up: the days of another database in the same folder do not count" is "$(dumps_in "$WORK/shared" | grep -c "${ID}_20260101")" 1

mkdir "$WORK/future"                                # the clock was ahead before: 14 days that look newer
for d in 01 02 03 04 05 06 07 08 09 10 11 12 13 14; do : >"$WORK/future/mandalika_${ID}_209901${d}T020000Z_$SUM.dump"; done
backup "$(url src)" "$WORK/future"
check "clean-up: never removes the backup it just made" is "$(dumps_in "$WORK/future" | grep -c -v '_2099')" 1

for wrong in "secret/$PW" "secret%zz$PW" "secret@$PW" "secret $PW"; do       # PostgreSQL would print these in its error
  backup "postgresql://super:$wrong@127.0.0.1:$PORT/src" "$WORK/wrong"
  check "a connection string with a badly written password (${wrong%"$PW"}...) is refused, and nothing of it is shown" \
    eval 'refused_saying "connection string cannot be used" && ! said secret'
done

# A connection can die without a word (a phone's network, an address translator). pg_dump must then stop by itself.
# This pg_dump only writes down the settings behind the "?" of its connection string.
mkdir "$WORK/spy"
cat >"$WORK/spy/pg_dump" <<'SPY_END'
#!/usr/bin/env bash
printf '%s\n' "${@: -1}" | sed -n 's/^[^?]*?//p' | tr '&' '\n' >"$SPY_OUT"
exit 1
SPY_END
chmod +x "$WORK/spy/pg_dump"
settings_for() { SPY_OUT="$WORK/spy.txt" PATH="$WORK/spy:$PATH" backup "$1" "$WORK/spied"; tr '\n' ' ' <"$WORK/spy.txt"; }
check "a dead connection ends by itself, also when the connection string has no settings" is \
  "$(settings_for "$(url src)")" "connect_timeout=20 keepalives_idle=15 keepalives_interval=5 keepalives_count=6 tcp_user_timeout=60000 "
check "settings that the connection string already has stay as they are" is \
  "$(settings_for "$(url src)?sslmode=disable&connect_timeout=3")" \
  "sslmode=disable connect_timeout=3 keepalives_idle=15 keepalives_interval=5 keepalives_count=6 tcp_user_timeout=60000 "

finish
