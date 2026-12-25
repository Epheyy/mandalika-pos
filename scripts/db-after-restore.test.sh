#!/usr/bin/env bash
# Tests for db-after-restore.sh against a real, throwaway PostgreSQL. Run: bash scripts/db-after-restore.test.sh
# (needs the PostgreSQL programs on PATH or in PG_BIN, see lib/pg-test-server.sh)
set -uo pipefail
# shellcheck source=lib/pg-test-server.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/pg-test-server.sh"

after() { run env TARGET_DATABASE_URL="$(url "$1")" bash "$SCRIPTS/db-after-restore.sh" "${@:2}"; }   # after <database> [--apply]
KINDS="SJ TT ISJ ITT ADJ PB SMK RT"

# The numbers of a database at the moment of its backup.
sql src "INSERT INTO outlets (name, code) VALUES ('Satu', 'ONE'), ('Dua', 'TWO');
         INSERT INTO outlet_stock_seq (outlet_id, seq) SELECT id, 41 FROM outlets
           ON CONFLICT (outlet_id) DO UPDATE SET seq = 41;
         INSERT INTO content_versions (outlet_id, version) SELECT id, 7 FROM outlets ON CONFLICT (outlet_id) DO UPDATE SET version = 7;
         INSERT INTO doc_sequences (kind, year, next_seq) VALUES ('SJ', extract(year FROM now() AT TIME ZONE 'UTC')::int, 500), ('PB', 2020, 3);
         SELECT setval('order_no_seq', 1234), setval('transfer_no_seq', 55), setval('ingredient_transfer_no_seq', 66);
         INSERT INTO pos_devices (device_id, outlet_id, code) SELECT gen_random_uuid(), id, 'AK' FROM outlets WHERE code = 'ONE';" >/dev/null
sql postgres "CREATE DATABASE restored TEMPLATE src"
text_of restored "$WORK/restored.txt"
unchanged() { text_of restored "$WORK/now.txt"; cmp -s "$WORK/restored.txt" "$WORK/now.txt" || { diff "$WORK/restored.txt" "$WORK/now.txt" | head -n 6; return 1; }; }

after restored
check "without --apply it works" worked
check "without --apply it says that nothing was changed" said "Nothing was changed"
check "without --apply it shows the old and the new order number" said "order_no_seq.*1235.*1001234"
check "without --apply the whole content is as before, counters included" unchanged

high() { sql "$1" "$2"; }
year="extract(year FROM now() AT TIME ZONE 'UTC')::int"
higher_than_the_lost_one() { # <database> : every counter is past what a database that kept running could have reached
  is "$(high "$1" "SELECT count(*) FROM outlets o
      LEFT JOIN outlet_stock_seq s ON s.outlet_id = o.id LEFT JOIN content_versions v ON v.outlet_id = o.id
     WHERE s.seq IS NULL OR s.seq < extract(epoch FROM now()) - 3600 OR v.version IS NULL OR v.version < extract(epoch FROM now()) - 3600")" 0
}
after restored --apply
check "with --apply it works" worked
check "stock and content counters of every outlet move past any earlier value" higher_than_the_lost_one restored
check "order numbers move up by 1000000, transfer numbers by 10000 and stay within five digits" is "$(sql restored "SELECT nextval('order_no_seq') || ' ' || nextval('transfer_no_seq') || ' ' || nextval('ingredient_transfer_no_seq')")" "1001234 10055 10066"
check "a document counter that the backup has moves up by 10000" is "$(sql restored "SELECT next_seq FROM doc_sequences WHERE kind = 'SJ' AND year = $year")" 10500
check "an older year stays as it was" is "$(sql restored "SELECT next_seq FROM doc_sequences WHERE kind = 'PB' AND year = 2020")" 3
for kind in $KINDS; do
  [ "$kind" = SJ ] && continue
  check "a document counter that the backup does not have starts at 10000 ($kind)" is \
    "$(sql restored "SELECT next_seq FROM doc_sequences WHERE kind = '$kind' AND year = $year")" 10000
done
highest="SELECT code FROM pos_devices ORDER BY length(code) DESC, code DESC LIMIT 1"
check "the next tablet code lies far above the highest one in the backup" is "$(sql restored "$highest")" CZ

after restored --apply
check "a second run works" worked
check "a second run moves the counters up again" is "$(sql restored "SELECT next_seq FROM doc_sequences WHERE kind = 'SJ' AND year = $year") $(sql restored "$highest")" "20500 EZ"

sql postgres "CREATE DATABASE late TEMPLATE src"
sql late "UPDATE pos_devices SET code = 'ZC'; DELETE FROM doc_sequences"
after late --apply
check "with a high tablet code the next one gets longer" is "$(sql late "$highest")" AAZ
check "with no document counters at all, every kind starts at 10000" is \
  "$(sql late "SELECT count(*) || ' ' || min(next_seq) || ' ' || max(next_seq) FROM doc_sequences")" "8 10000 10000"

sql postgres "CREATE DATABASE bare"
sql bare "CREATE TABLE something_else (id int)"
after bare --apply
check "a database without the app's tables is refused" refused

run env TARGET_DATABASE_URL="postgresql://super:secret $PW@127.0.0.1:$PORT/src" bash "$SCRIPTS/db-after-restore.sh"
check "a badly written connection string is refused, and nothing of it is shown" \
  eval 'refused_saying "connection string cannot be used" && ! said secret'
after restored --force
check "an unknown option is refused" refused_saying "usage:"

# A new kind of document or a new number counter must be added to db-after-restore.sql.
in_code="$(grep -rhoE 'nextDocNo\([^)]*"[A-Z]+"' "$SCRIPTS/../backend/internal" | sed -E 's/.*"([A-Z]+)"/\1/' | sort -u | tr '\n' ' ')"
check "the document kinds of the server are the ones that are moved" is "$in_code" "$(tr ' ' '\n' <<<"$KINDS" | sort | tr '\n' ' ')"
check "the number counters of the database are the ones that are moved" is "$(sql src "SELECT string_agg(c.relname, ' ' ORDER BY c.relname)
   FROM pg_class c WHERE c.relkind = 'S' AND c.relnamespace = to_regnamespace('public')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
                    AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i'))")" \
  "ingredient_transfer_no_seq order_no_seq transfer_no_seq"

finish
