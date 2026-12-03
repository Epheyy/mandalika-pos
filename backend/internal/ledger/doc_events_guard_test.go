package ledger

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// inventory_doc_events (migration 0069) is the append-only history of counts, adjustment
// requests, requisitions and giveaway settings. Like stock_movements it is guarded here, not by a
// REVOKE (single DB role). The guard lives beside the ledger guard because it reuses its source
// walker, and it scans every non-test Go file under internal/ and cmd/ plus the migrations, so it
// does not matter which package (write/, read/, handlers/) ends up owning the writer.

var docEventMutation = regexp.MustCompile(
	`(?is)\b(UPDATE|DELETE\s+FROM|TRUNCATE(\s+TABLE)?|MERGE\s+INTO)\s+(ONLY\s+)?("?public"?\.)?"?inventory_doc_events\b`)

// An upsert that updates on conflict rewrites rows just like an UPDATE does. The statement is
// bounded by ';' or a closing backtick so it stays within one SQL string.
var docEventUpsert = regexp.MustCompile(
	`(?is)\bINSERT\s+INTO\s+("?public"?\.)?"?inventory_doc_events\b[^;` + "`" + `]*?\bON\s+CONFLICT\b[^;` + "`" + `]*?\bDO\s+UPDATE\b`)

// DROP TABLE and ALTER TABLE are structural changes to the history; only migration 0069 (which
// creates the table) may name it in DDL, so docEventViolation takes a flag for that file.
var docEventDDL = regexp.MustCompile(
	`(?is)\b(DROP\s+TABLE(\s+IF\s+EXISTS)?|ALTER\s+TABLE(\s+IF\s+EXISTS)?(\s+ONLY)?)\s+("?public"?\.)?"?inventory_doc_events\b`)

// SQL assembled at run time (`"UPDATE " + tbl`, `fmt.Sprintf("DELETE FROM %s", tbl)`) escapes the
// literal patterns above. Best effort: a mutating verb that is followed by a string join or a %s
// verb, with the table name literal within docEventNearby bytes of it.
var docEventDynamic = regexp.MustCompile(
	`(?is)\b(UPDATE|DELETE\s+FROM|TRUNCATE(\s+TABLE)?)\s*(%s|["` + "`" + `]\s*\+|\+\s*["` + "`" + `])`)

const docEventNearby = 300

// docEventViolation returns what in src would change or remove history rows, or "". isCreateMigration
// is true only for 0069, the one file allowed to run DDL on the table.
func docEventViolation(src string, isCreateMigration bool) string {
	if loc := docEventMutation.FindStringIndex(src); loc != nil {
		return src[loc[0]:loc[1]]
	}
	if !isCreateMigration {
		if loc := docEventDDL.FindStringIndex(src); loc != nil {
			return src[loc[0]:loc[1]]
		}
	}
	for _, loc := range docEventDynamic.FindAllStringIndex(src, -1) {
		lo, hi := max(0, loc[0]-docEventNearby), min(len(src), loc[1]+docEventNearby)
		if strings.Contains(src[lo:hi], "inventory_doc_events") {
			return "dynamically built " + strings.TrimSpace(src[loc[0]:loc[1]]) + " near inventory_doc_events"
		}
	}
	if loc := docEventUpsert.FindStringIndex(src); loc != nil {
		return "INSERT ... ON CONFLICT DO UPDATE on inventory_doc_events"
	}
	return ""
}

func TestInventoryDocEventsIsAppendOnly(t *testing.T) {
	root := backendRoot(t)
	srcs := goSources(t, root, "internal", "cmd")
	migs, err := filepath.Glob(filepath.Join(root, "internal", "db", "migrations", "*.sql"))
	if err != nil || len(migs) == 0 {
		t.Fatalf("no migrations found: %v", err)
	}
	for _, m := range migs {
		raw, err := os.ReadFile(m)
		if err != nil {
			t.Fatal(err)
		}
		srcs["internal/db/migrations/"+filepath.Base(m)] = string(raw)
	}
	for _, n := range sortedKeys(srcs) {
		if v := docEventFileViolation(n, srcs[n]); v != "" {
			t.Errorf("%s changes or removes inventory_doc_events rows (%q): the history is append-only, insert a new event instead", n, v)
		}
	}
}

func TestDocEventsAppendOnlyGuardRejectsBadShapes(t *testing.T) {
	cases := []struct {
		name, src string
		bad       bool
		create    bool // pretend the source is migration 0069
	}{
		{"update", "UPDATE inventory_doc_events SET note='x'", true, false},
		{"update lower case", "update   inventory_doc_events set note='x'", true, false},
		{"update newline", "UPDATE\n\tinventory_doc_events SET note='x'", true, false},
		{"update public qualified", "UPDATE public.inventory_doc_events SET note='x'", true, false},
		{"update quoted qualified", `UPDATE "public"."inventory_doc_events" SET note='x'`, true, false},
		{"delete", "DELETE FROM inventory_doc_events WHERE id=$1", true, false},
		{"delete spaced", "delete\n  from  inventory_doc_events", true, false},
		{"truncate", "TRUNCATE inventory_doc_events", true, false},
		{"truncate table public", "TRUNCATE TABLE public.inventory_doc_events", true, false},
		{"merge", "MERGE INTO inventory_doc_events e USING x ON e.id = x.id", true, false},
		{"upsert do update", "INSERT INTO inventory_doc_events (doc_id) VALUES ($1) ON CONFLICT (id) DO UPDATE SET note = 'x'", true, false},
		{"upsert do update multi-line", "INSERT INTO inventory_doc_events (doc_id)\nVALUES ($1)\nON CONFLICT (id)\n  DO\n  UPDATE SET note = 'x'", true, false},
		{"drop table", "DROP TABLE inventory_doc_events", true, false},
		{"drop table if exists public", "drop table if exists public.inventory_doc_events cascade", true, false},
		{"alter table", "ALTER TABLE inventory_doc_events ADD COLUMN x int", true, false},
		{"alter table only quoted", `ALTER TABLE ONLY "public"."inventory_doc_events" DROP COLUMN x`, true, false},
		{"alter table in 0069 is allowed", "ALTER TABLE inventory_doc_events ADD COLUMN x int", false, true},
		{"update built by concatenation", `q := "UPDATE " + "inventory_doc_events" + " SET note = $1"`, true, false},
		{"delete built with Sprintf", "q := fmt.Sprintf(`DELETE FROM %s WHERE id = $1`, \"inventory_doc_events\")", true, false},
		{"concatenated update of another table is fine", `q := "UPDATE " + tbl + " SET a = 1"`, false, false},
		{"insert is fine", "INSERT INTO inventory_doc_events (doc_type, doc_id, action) VALUES ($1, $2, $3)", false, false},
		{"insert do nothing is fine", "INSERT INTO inventory_doc_events (doc_id) VALUES ($1) ON CONFLICT DO NOTHING", false, false},
		{"select is fine", "SELECT action, at FROM inventory_doc_events WHERE doc_id = $1 ORDER BY id", false, false},
		{"other table is fine", "UPDATE inventory_doc_events_archive SET x=1", false, false},
		{"other table upsert in next statement is fine", "INSERT INTO inventory_doc_events (doc_id) VALUES ($1); INSERT INTO t (a) VALUES (1) ON CONFLICT (a) DO UPDATE SET a=2", false, false},
	}
	for _, c := range cases {
		if got := docEventViolation(c.src, c.create) != ""; got != c.bad {
			t.Errorf("%s: flagged=%v want %v", c.name, got, c.bad)
		}
	}
}

// Migration 0069 creates inventory_doc_events and may run any DDL on it. Migrations 0072, 0106
// and 0114 may each run exact DROP/ADD pairs of a CHECK on it: doc_type (0072 adds 'app_setting',
// 0106 adds 'stock_io', 0114 adds 'store_return') and, in 0114 only, action ('sent', 'checked_in'). Any other DDL on the table in those files, or anywhere
// else, is a violation.
const (
	docEventCreateMigration = "internal/db/migrations/0069_inventory_doc_events.sql"
	docEventWidenMigration  = "internal/db/migrations/0072_inventory_approvals.sql"
	docEventStockIOWiden    = "internal/db/migrations/0106_stock_io.sql"
	// Renumbering the migration means renaming this constant's file too.
	docEventStoreReturnWiden = "internal/db/migrations/0114_store_returns.sql"
)

// docEventCheckPattern builds one allowance: the DROP of the named CHECK immediately followed by
// the ADD of the same-named CHECK on that column with exactly this IN-list. A lone DROP, or a
// CHECK with any other body, does not match and so stays a violation.
func docEventCheckPattern(constraint, column, inList string) *regexp.Regexp {
	return regexp.MustCompile(
		`(?is)ALTER\s+TABLE\s+inventory_doc_events\s+DROP\s+CONSTRAINT\s+` + constraint + `\s*;\s*` +
			`ALTER\s+TABLE\s+inventory_doc_events\s+ADD\s+CONSTRAINT\s+` + constraint + `\s+` +
			`CHECK\s*\(\s*` + column + `\s+IN\s*\(\s*` + inList + `\s*\)\s*\)\s*;`)
}

func docTypeCheckPattern(inList string) *regexp.Regexp {
	return docEventCheckPattern("inventory_doc_events_doc_type_check", "doc_type", inList)
}

// docTypeWidenAllowance maps each widening migration to its own exact allowances. 0072 adds
// 'app_setting'; 0106 adds 'stock_io'; 0114 adds 'store_return' to doc_type and 'sent',
// 'checked_in' to the action CHECK. No file may use another file's patterns.
var docTypeWidenAllowance = map[string][]*regexp.Regexp{
	docEventWidenMigration: {docTypeCheckPattern(
		`'stock_count'\s*,\s*'adjustment_request'\s*,\s*'requisition'\s*,\s*'outlet_giveaway'\s*,\s*'app_setting'`)},
	docEventStockIOWiden: {docTypeCheckPattern(
		`'stock_count'\s*,\s*'adjustment_request'\s*,\s*'requisition'\s*,\s*'outlet_giveaway'\s*,\s*'app_setting'\s*,\s*'stock_io'`)},
	docEventStoreReturnWiden: {
		docTypeCheckPattern(
			`'stock_count'\s*,\s*'adjustment_request'\s*,\s*'requisition'\s*,\s*'outlet_giveaway'\s*,\s*'app_setting'\s*,\s*'stock_io'\s*,\s*'store_return'`),
		docEventCheckPattern("inventory_doc_events_action_check", "action",
			`'created'\s*,\s*'updated'\s*,\s*'submitted'\s*,\s*'approved'\s*,\s*'rejected'\s*,\s*'cancelled'\s*,\s*'applied'\s*,\s*'imported'\s*,\s*'fulfilled'\s*,\s*'refulfilled'\s*,\s*'sent'\s*,\s*'checked_in'`),
	},
}

// docEventFileViolation applies the per-file DDL allowance, then the append-only rules.
func docEventFileViolation(name, src string) string {
	if name == docEventCreateMigration {
		return docEventViolation(src, true)
	}
	if allowed, ok := docTypeWidenAllowance[name]; ok {
		for _, re := range allowed {
			src = re.ReplaceAllString(src, "")
		}
		return docEventViolation(src, false)
	}
	return docEventViolation(src, false)
}

func TestDocEventsDDLAllowanceOfMigration0072IsExact(t *testing.T) {
	widen := `ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;
ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check
  CHECK (doc_type IN ('stock_count','adjustment_request','requisition','outlet_giveaway','app_setting'));`
	cases := []struct {
		name, src string
		bad       bool
	}{
		{"the exact drop/add pair is allowed", widen, false},
		{"another column added", widen + "\nALTER TABLE inventory_doc_events ADD COLUMN x int;", true},
		{"another constraint dropped", "ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_action_check;", true},
		{"a lone drop of the doc_type check", "ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;", true},
		{"the add with a different CHECK body", "ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;\nALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check CHECK (doc_type IN ('stock_count','anything'));", true},
		{"the add alone, without the drop", "ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check CHECK (doc_type IN ('stock_count','adjustment_request','requisition','outlet_giveaway','app_setting'));", true},
		{"drop table", widen + "\nDROP TABLE inventory_doc_events;", true},
		{"delete rows", widen + "\nDELETE FROM inventory_doc_events;", true},
		{"update rows", widen + "\nUPDATE inventory_doc_events SET note='x';", true},
		{"alter that smuggles a second action", "ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check, ADD COLUMN x int;", true},
	}
	for _, c := range cases {
		if got := docEventFileViolation(docEventWidenMigration, c.src) != ""; got != c.bad {
			t.Errorf("%s: flagged=%v want %v", c.name, got, c.bad)
		}
	}
	// the same widening in any other file is not allowed
	if docEventFileViolation("internal/db/migrations/0099_other.sql", widen) == "" {
		t.Error("the doc_type widening is allowed outside 0072")
	}
}

func TestDocEventsDDLAllowanceOfMigration0106IsExact(t *testing.T) {
	widen := `ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;
ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check
  CHECK (doc_type IN ('stock_count','adjustment_request','requisition','outlet_giveaway','app_setting','stock_io'));`
	widen0072 := `ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;
ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check
  CHECK (doc_type IN ('stock_count','adjustment_request','requisition','outlet_giveaway','app_setting'));`
	cases := []struct {
		name, file, src string
		bad             bool
	}{
		{"the exact 0106 pair is allowed in 0106", docEventStockIOWiden, widen, false},
		{"the 0072 in-list without stock_io is a violation in 0106", docEventStockIOWiden, widen0072, true},
		{"the 0106 pair plus another column is a violation", docEventStockIOWiden, widen + "\nALTER TABLE inventory_doc_events ADD COLUMN x int;", true},
		{"the 0106 pair in 0072 is a violation", docEventWidenMigration, widen, true},
		{"the 0106 pair in another file is a violation", "internal/db/migrations/0107_other.sql", widen, true},
		{"the 0072 pair is still allowed in 0072", docEventWidenMigration, widen0072, false},
	}
	for _, c := range cases {
		if got := docEventFileViolation(c.file, c.src) != ""; got != c.bad {
			t.Errorf("%s: flagged=%v want %v", c.name, got, c.bad)
		}
	}
}

func TestDocEventsDDLAllowanceOfMigration0114IsExact(t *testing.T) {
	typePair := `ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;
ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check
  CHECK (doc_type IN ('stock_count','adjustment_request','requisition','outlet_giveaway','app_setting','stock_io','store_return'));
`
	actionPair := `ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_action_check;
ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_action_check
  CHECK (action IN ('created','updated','submitted','approved','rejected','cancelled','applied','imported',
                    'fulfilled','refulfilled','sent','checked_in'));
`
	typePair0106 := `ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;
ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check
  CHECK (doc_type IN ('stock_count','adjustment_request','requisition','outlet_giveaway','app_setting','stock_io'));
`
	actionNoCheckedIn := strings.Replace(actionPair, "'sent','checked_in'", "'sent'", 1)
	if actionNoCheckedIn == actionPair {
		t.Fatal("test setup: the action list was not shortened")
	}
	widen0072 := `ALTER TABLE inventory_doc_events DROP CONSTRAINT inventory_doc_events_doc_type_check;
ALTER TABLE inventory_doc_events ADD CONSTRAINT inventory_doc_events_doc_type_check
  CHECK (doc_type IN ('stock_count','adjustment_request','requisition','outlet_giveaway','app_setting'));`
	cases := []struct {
		name, file, src string
		bad             bool
	}{
		{"the exact two pairs are allowed in 0114", docEventStoreReturnWiden, typePair + actionPair, false},
		{"the 0106 doc_type list in 0114 is a violation", docEventStoreReturnWiden, typePair0106 + actionPair, true},
		{"the action pair without checked_in is a violation", docEventStoreReturnWiden, typePair + actionNoCheckedIn, true},
		{"the doc_type pair in another file", "internal/db/migrations/0115_other.sql", typePair, true},
		{"the action pair in another file", "internal/db/migrations/0115_other.sql", actionPair, true},
		{"the action pair in 0106", docEventStockIOWiden, actionPair, true},
		{"an extra ADD COLUMN in 0114", docEventStoreReturnWiden, typePair + actionPair + "ALTER TABLE inventory_doc_events ADD COLUMN x int;", true},
		{"the 0072 pair is still allowed in 0072", docEventWidenMigration, widen0072, false},
		{"the 0106 pair is still allowed in 0106", docEventStockIOWiden, typePair0106, false},
	}
	for _, c := range cases {
		if got := docEventFileViolation(c.file, c.src) != ""; got != c.bad {
			t.Errorf("%s: flagged=%v want %v", c.name, got, c.bad)
		}
	}
}
