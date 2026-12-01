package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/service"
	syncpkg "github.com/mandalika/pos-backend/internal/sync"
	"github.com/mandalika/pos-backend/internal/write"
)

// Stok Masuk/Keluar (stock in/out documents). Driven through the real handlers, checked with plain
// SQL. Opt-in fresh synthetic cluster (port 26490). Later tasks add routes and subtests here.
func TestStockIOPostgres(t *testing.T) {
	pool, ctx := gatePool(t, "SIO", 26490)
	const (
		outA   = "00000000-0000-4000-8d00-000000000001"
		outB   = "00000000-0000-4000-8d00-000000000002"
		adminU = "00000000-0000-4000-8d00-000000000011"
		admin2 = "00000000-0000-4000-8d00-000000000012"
		mgrA   = "00000000-0000-4000-8d00-000000000013"
		mgrA2  = "00000000-0000-4000-8d00-000000000014"
		mgrB   = "00000000-0000-4000-8d00-000000000015"
		clerkA = "00000000-0000-4000-8d00-000000000016"
		p1     = "00000000-0000-4000-8d02-000000000001"
		p2     = "00000000-0000-4000-8d02-000000000002"
		p3     = "00000000-0000-4000-8d02-000000000003"
	)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("exec %q: %v", sql, err)
		}
	}
	for _, o := range []struct{ id, name string }{{outA, "SIO A"}, {outB, "SIO B"}} {
		exec(`INSERT INTO outlets(id,name) VALUES($1,$2)`, o.id, o.name)
	}
	for _, u := range []struct{ id, role, outlet string }{
		{adminU, "admin", ""}, {admin2, "admin", ""}, {mgrA, "manager", outA}, {mgrA2, "manager", outA},
		{mgrB, "manager", outB}, {clerkA, "cashier", outA},
	} {
		exec(`INSERT INTO users(id,email,password_hash,display_name,role,outlet_id) VALUES($1,$2,'x',$3,$4,NULLIF($5,'')::uuid)`,
			u.id, u.id+"@example.invalid", "SIO "+u.role+" "+u.id[len(u.id)-2:], u.role, u.outlet)
	}
	exec(`UPDATE app_settings SET receive_approver_roles='{manager}' WHERE id=1`)
	for i, p := range []string{p1, p2, p3} {
		exec(`INSERT INTO products(id,name) VALUES($1,$2)`, p, "SIO product "+string(rune('1'+i)))
		for _, sz := range []string{"M", "L"} {
			exec(`INSERT INTO product_variants(product_id,size,price,sku) VALUES($1,$2,1000,$3)`, p, sz, "SIO-"+string(rune('1'+i))+sz)
			exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,$3,10)`, outA, p, sz)
		}
	}

	rd, wr, svc := read.New(pool), write.New(pool), service.NewOrderService(pool)
	h := New(rd, nil, auth.NewStore(pool), wr, svc, syncpkg.New(pool, rd, svc, wr), nil)
	secret := []byte("SIO-SYNTHETIC-TEST-KEY")
	issue := func(user, role, outlet string, perms ...string) string {
		tok, err := auth.IssueAccess(secret, time.Hour, user, role, outlet, perms)
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}
	// Tokens and the router are shared by the subtests later tasks add.
	inv := []string{"manage_inventory"}
	tokAdmin, tokAdmin2 := issue(adminU, "admin", ""), issue(admin2, "admin", "")
	tokMgrA, tokMgrA2 := issue(mgrA, "manager", outA, inv...), issue(mgrA2, "manager", outA, inv...)
	tokMgrB, tokClerk := issue(mgrB, "manager", outB, inv...), issue(clerkA, "cashier", outA, inv...)
	_, _, _, _, _, _ = tokAdmin, tokAdmin2, tokMgrA, tokMgrA2, tokMgrB, tokClerk
	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}))
	_ = h

	num := func(sql string, args ...any) int {
		t.Helper()
		var n int
		if err := pool.QueryRow(ctx, sql, args...).Scan(&n); err != nil {
			t.Fatalf("query %q: %v", sql, err)
		}
		return n
	}
	str := func(sql string, args ...any) string {
		t.Helper()
		var s string
		if err := pool.QueryRow(ctx, sql, args...).Scan(&s); err != nil {
			t.Fatalf("query %q: %v", sql, err)
		}
		return s
	}
	call := func(method, path, token, key string, body any) (int, http.Header, string) {
		t.Helper()
		var rdr *strings.Reader
		if body == nil {
			rdr = strings.NewReader("")
		} else {
			b, _ := json.Marshal(body)
			rdr = strings.NewReader(string(b))
		}
		r := httptest.NewRequest(method, path, rdr)
		r.Header.Set("Authorization", "Bearer "+token)
		if key != "" {
			r.Header.Set("Idempotency-Key", key)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		return w.Code, w.Header(), w.Body.String()
	}
	_ = call

	// sqlState runs stmt in a transaction that is always rolled back and returns the SQLSTATE ("" = ok).
	sqlState := func(stmt string, args ...any) string {
		t.Helper()
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		_, err = tx.Exec(ctx, stmt, args...)
		var pe *pgconn.PgError
		if errors.As(err, &pe) {
			return pe.Code
		}
		if err != nil {
			t.Fatalf("exec %q: %v", stmt, err)
		}
		return ""
	}

	t.Run("schema", func(t *testing.T) {
		const doc = "00000000-0000-4000-8d03-000000000001"
		// seed a draft document (rolled back with each probe by repeating it in the same statement)
		withDoc := `WITH d AS (INSERT INTO stock_io_documents(id,number,outlet_id,created_by) VALUES('` + doc + `','SMK-T-1',$1,$2) RETURNING id) `
		line := func(qty int, dir, reason, note string) string {
			return sqlState(withDoc+`INSERT INTO stock_io_lines(document_id,position,product_id,variant_size,direction,qty,reason_code,note)
				SELECT id,1,$3,'M',$4,$5,$6,NULLIF($7,'') FROM d`, outA, adminU, p1, dir, qty, reason, note)
		}
		if got := line(1, "in", "found", ""); got != "" {
			t.Fatalf("valid line rejected: %s", got)
		}
		if got := line(0, "in", "found", ""); got != "23514" {
			t.Errorf("qty 0: %q want 23514", got)
		}
		if got := line(1, "in", "damaged", ""); got != "23514" {
			t.Errorf("in+damaged: %q want 23514", got)
		}
		if got := line(1, "out", "factory_delivery", ""); got != "23514" {
			t.Errorf("out+factory_delivery: %q want 23514", got)
		}
		if got := line(1, "in", "other", ""); got != "23514" {
			t.Errorf("other without note: %q want 23514", got)
		}
		if got := line(1, "in", "other", "alasan"); got != "" {
			t.Errorf("other with note: %q want ok", got)
		}
		if got := sqlState(`INSERT INTO stock_io_documents(number,outlet_id,created_by,status) VALUES('SMK-T-2',$1,$2,'posted')`, outA, adminU); got != "23514" {
			t.Errorf("posted without posted_at: %q want 23514", got)
		}
		if got := sqlState(`INSERT INTO stock_io_documents(number,outlet_id,created_by,status) VALUES('SMK-T-3',$1,$2,'rejected')`, outA, adminU); got != "23514" {
			t.Errorf("rejected without note: %q want 23514", got)
		}
		dup := withDoc + `INSERT INTO stock_io_lines(document_id,position,product_id,variant_size,direction,qty,reason_code)
			SELECT id,pos,$3,'M','in',1,'found' FROM d, (VALUES (1),(2)) v(pos)`
		if got := sqlState(dup, outA, adminU, p1); got != "23505" {
			t.Errorf("duplicate line: %q want 23505", got)
		}
		if got := sqlState(`INSERT INTO inventory_doc_events(doc_type,doc_id,action) VALUES('stock_io',$1,'created')`, doc); got != "" {
			t.Errorf("doc_type stock_io: %q want ok", got)
		}
		if got := sqlState(`INSERT INTO inventory_doc_events(doc_type,doc_id,action) VALUES('bogus',$1,'created')`, doc); got != "23514" {
			t.Errorf("doc_type bogus: %q want 23514", got)
		}
		for _, c := range []struct{ dir, reason string }{{"out", "damaged"}, {"out", "data_entry"}, {"in", "data_entry"}} {
			if got := line(1, c.dir, c.reason, ""); got != "" {
				t.Errorf("%s/%s rejected: %s", c.dir, c.reason, got)
			}
		}
	})
	// Draft lifecycle, driven through the repo inside a transaction.
	tx := func(fn func(tx pgx.Tx) error) error { return wr.WithTx(ctx, fn) }
	ln := func(p, size, dir, reason string, qty int) write.StockIOLineInput {
		return write.StockIOLineInput{ProductID: p, VariantSize: size, Direction: dir, ReasonCode: reason, Qty: qty}
	}
	createDraft := func(outlet, actor string, lines ...write.StockIOLineInput) string {
		t.Helper()
		var id string
		err := tx(func(x pgx.Tx) error {
			var e error
			id, e = wr.CreateStockIOTx(ctx, x, outlet, actor, write.StockIOInput{Note: " catatan ", Lines: lines})
			return e
		})
		if err != nil {
			t.Fatalf("create draft: %v", err)
		}
		return id
	}
	numberRe := regexp.MustCompile(`^SMK-\d{4}-\d{5}$`)

	t.Run("draft_create_numbered", func(t *testing.T) {
		id := createDraft(outA, mgrA, ln(p1, " M ", "in", "found", 3), ln(p2, "L", "out", "damaged", 2), ln(p3, "M", "out", "lost", 1))
		if n := str(`SELECT number FROM stock_io_documents WHERE id=$1`, id); !numberRe.MatchString(n) {
			t.Errorf("number %q", n)
		}
		if st := str(`SELECT status FROM stock_io_documents WHERE id=$1`, id); st != "draft" {
			t.Errorf("status %q", st)
		}
		if got := str(`SELECT string_agg(position::text||':'||product_id::text||':'||variant_size, ',' ORDER BY position) FROM stock_io_lines WHERE document_id=$1`, id); got != "1:"+p1+":M,2:"+p2+":L,3:"+p3+":M" {
			t.Errorf("lines %q (size must be stored trimmed, in input order)", got)
		}
		if n := num(`SELECT count(*) FROM inventory_doc_events WHERE doc_type='stock_io' AND doc_id=$1 AND action='created' AND actor_id=$2`, id, mgrA); n != 1 {
			t.Errorf("created events %d", n)
		}
		if n := num(`SELECT count(*) FROM inventory_doc_events WHERE doc_type='stock_io' AND doc_id=$1 AND data->>'number'=(SELECT number FROM stock_io_documents WHERE id=$1)`, id); n != 1 {
			t.Errorf("created event lacks the number")
		}
		if n := num(`SELECT count(*) FROM stock_movements WHERE ref_type='stock_io'`); n != 0 {
			t.Errorf("draft wrote %d movements", n)
		}
		id2 := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		if str(`SELECT number FROM stock_io_documents WHERE id=$1`, id) == str(`SELECT number FROM stock_io_documents WHERE id=$1`, id2) {
			t.Error("two drafts share a number")
		}
	})

	t.Run("draft_update_replaces_lines", func(t *testing.T) {
		id := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 3), ln(p2, "L", "out", "damaged", 2))
		err := tx(func(x pgx.Tx) error {
			return wr.UpdateStockIOTx(ctx, x, id, outA, mgrA2, write.StockIOInput{Note: "baru", Lines: []write.StockIOLineInput{
				ln(p3, "L", "out", "expired", 5), ln(p1, "M", "in", "warranty", 4), ln(p2, "M", "in", "found", 1)}})
		})
		if err != nil {
			t.Fatalf("update: %v", err)
		}
		if got := str(`SELECT string_agg(position::text||':'||product_id::text||':'||reason_code, ',' ORDER BY position) FROM stock_io_lines WHERE document_id=$1`, id); got != "1:"+p3+":expired,2:"+p1+":warranty,3:"+p2+":found" {
			t.Errorf("lines %q", got)
		}
		if got := str(`SELECT note FROM stock_io_documents WHERE id=$1`, id); got != "baru" {
			t.Errorf("note %q", got)
		}
		if n := num(`SELECT count(*) FROM inventory_doc_events WHERE doc_type='stock_io' AND doc_id=$1 AND action='updated' AND actor_id=$2`, id, mgrA2); n != 1 {
			t.Errorf("updated events by editor: %d", n)
		}
		if n := num(`SELECT count(*) FROM stock_io_documents WHERE id=$1 AND updated_at > created_at`, id); n != 1 {
			t.Error("updated_at not moved")
		}
	})

	t.Run("draft_scope", func(t *testing.T) {
		id := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		if err := tx(func(x pgx.Tx) error {
			return wr.UpdateStockIOTx(ctx, x, id, outB, mgrB, write.StockIOInput{Lines: []write.StockIOLineInput{ln(p1, "M", "in", "found", 1)}})
		}); !errors.Is(err, write.ErrNotFound) {
			t.Errorf("update other outlet: %v", err)
		}
		if err := tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, id, outB, mgrB, "") }); !errors.Is(err, write.ErrNotFound) {
			t.Errorf("cancel other outlet: %v", err)
		}
		if err := tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, "not-a-uuid", outA, mgrA, "") }); !errors.Is(err, write.ErrNotFound) {
			t.Errorf("cancel bad id: %v", err)
		}
	})

	t.Run("draft_cancel_and_state", func(t *testing.T) {
		id := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		// any user of the outlet may cancel a draft
		if err := tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, id, outA, mgrA2, "salah") }); err != nil {
			t.Fatalf("cancel: %v", err)
		}
		if got := str(`SELECT status||':'||cancelled_by::text FROM stock_io_documents WHERE id=$1`, id); got != "cancelled:"+mgrA2 {
			t.Errorf("cancelled row %q", got)
		}
		if n := num(`SELECT count(*) FROM inventory_doc_events WHERE doc_type='stock_io' AND doc_id=$1 AND action='cancelled' AND note='salah' AND actor_id=$2`, id, mgrA2); n != 1 {
			t.Errorf("cancelled event: %d", n)
		}
		if err := tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, id, outA, mgrA, "") }); !errors.Is(err, write.ErrStockIOState) {
			t.Errorf("cancel twice: %v", err)
		}
		// pending: only the submitter may cancel (submit lands in a later task, so set it directly)
		pend := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		exec(`UPDATE stock_io_documents SET status='pending_approval', submitted_by=$2, submitted_at=now() WHERE id=$1`, pend, mgrA)
		err := tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, pend, outA, mgrA2, "") })
		if err == nil || !strings.Contains(err.Error(), "hanya pengaju yang dapat membatalkan dokumen ini") {
			t.Errorf("cancel pending by other: %v", err)
		}
		if err := tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, pend, outA, mgrA, "") }); err != nil {
			t.Errorf("cancel pending by submitter: %v", err)
		}
		posted := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		exec(`UPDATE stock_io_documents SET status='posted', posted_at=now() WHERE id=$1`, posted)
		if err := tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, posted, outA, mgrA, "") }); !errors.Is(err, write.ErrStockIOState) {
			t.Errorf("cancel posted: %v", err)
		}
	})

	t.Run("draft_update_after_cancel", func(t *testing.T) {
		id := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		if err := tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, id, outA, mgrA, "") }); err != nil {
			t.Fatal(err)
		}
		err := tx(func(x pgx.Tx) error {
			return wr.UpdateStockIOTx(ctx, x, id, outA, mgrA, write.StockIOInput{Lines: []write.StockIOLineInput{ln(p1, "M", "in", "found", 1)}})
		})
		if !errors.Is(err, write.ErrStockIOState) {
			t.Errorf("update cancelled: %v", err)
		}
	})

	t.Run("draft_unknown_size", func(t *testing.T) {
		before := num(`SELECT count(*) FROM stock_io_documents`)
		err := tx(func(x pgx.Tx) error {
			_, e := wr.CreateStockIOTx(ctx, x, outA, mgrA, write.StockIOInput{Lines: []write.StockIOLineInput{ln(p1, "XXL", "in", "found", 1)}})
			return e
		})
		if err == nil || !strings.Contains(err.Error(), "tidak ada untuk produk ini") {
			t.Errorf("unknown size: %v", err)
		}
		if n := num(`SELECT count(*) FROM stock_io_documents`); n != before {
			t.Errorf("rejected create left %d documents", n-before)
		}
	})
}
