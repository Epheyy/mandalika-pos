package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/apperr"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/bizday"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/integration/erp"
	"github.com/mandalika/pos-backend/internal/ledger"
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
	tokCountOnly := issue(mgrA, "manager", outA, "manage_stock_count")
	_, _ = tokAdmin2, tokClerk
	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}))
	router.Get("/api/v1/inventory/stock-io", h.ListStockIO)
	router.Post("/api/v1/inventory/stock-io", h.CreateStockIO)
	router.Get("/api/v1/inventory/stock-io/{id}", h.GetStockIO)
	router.Put("/api/v1/inventory/stock-io/{id}", h.UpdateStockIO)
	router.Post("/api/v1/inventory/stock-io/{id}/submit", h.SubmitStockIO)
	router.Post("/api/v1/inventory/stock-io/{id}/approve", h.ApproveStockIO)
	router.Post("/api/v1/inventory/stock-io/{id}/reject", h.RejectStockIO)
	router.Post("/api/v1/inventory/stock-io/{id}/cancel", h.CancelStockIO)
	router.Get("/api/v1/inventory/approvals", h.ListInventoryApprovals)
	router.Get("/api/v1/inventory/last-counted", h.GetLastCounted)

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
		for _, col := range []string{"transaction_date", "backdated"} {
			var nullable string
			if err := pool.QueryRow(ctx, `SELECT is_nullable FROM information_schema.columns WHERE table_name='stock_io_documents' AND column_name=$1`, col).Scan(&nullable); err != nil {
				t.Errorf("column %s missing: %v", col, err)
			} else if nullable != "NO" {
				t.Errorf("column %s should be NOT NULL", col)
			}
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
	submit := func(id, outlet, actor string) error {
		return tx(func(x pgx.Tx) error { return wr.SubmitStockIOTx(ctx, x, id, outlet, actor) })
	}
	approve := func(id, who string) error {
		return tx(func(x pgx.Tx) error { return wr.ApproveStockIOTx(ctx, x, id, who, "") })
	}
	reject := func(id, who, note string) error {
		return tx(func(x pgx.Tx) error { return wr.RejectStockIOTx(ctx, x, id, who, note) })
	}
	cancel := func(id, outlet, actor string) error {
		return tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, id, outlet, actor, "") })
	}
	setApproval := func(on bool) { exec(`UPDATE app_settings SET inventory_approval_required=$1 WHERE id=1`, on) }
	stockOf := func(p, size string) int {
		return num(`SELECT stock FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2 AND variant_size=$3`, outA, p, size)
	}
	movN := func() int { return num(`SELECT count(*) FROM stock_movements WHERE ref_type='stock_io'`) }
	outboxN := func() int { return num(`SELECT count(*) FROM erp_outbox WHERE ref_type='stock_io'`) }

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
		if n := num(`SELECT count(*) FROM stock_movements WHERE ref_type='stock_io' AND ref_id=$1`, id); n != 0 {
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
		// pending: only the submitter may cancel. Reached through the real submit, approval on.
		setApproval(true)
		defer setApproval(false)
		pend := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		if err := submit(pend, outA, mgrA); err != nil {
			t.Fatalf("submit: %v", err)
		}
		err := tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, pend, outA, mgrA2, "") })
		var ae *apperr.Error
		if !errors.As(err, &ae) || ae.ErrorCode() != apperr.Forbidden || ae.Error() != "hanya pengaju yang dapat membatalkan dokumen ini" {
			t.Errorf("cancel pending by other: %v", err)
		}
		if err := tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, pend, outA, mgrA, "") }); err != nil {
			t.Errorf("cancel pending by submitter: %v", err)
		}
		if got := str(`SELECT status||':'||cancelled_by::text FROM stock_io_documents WHERE id=$1`, pend); got != "cancelled:"+mgrA {
			t.Errorf("pending cancelled row %q", got)
		}
		if n := num(`SELECT count(*) FROM inventory_doc_events WHERE doc_type='stock_io' AND doc_id=$1 AND action='cancelled'`, pend); n != 1 {
			t.Errorf("cancelled events %d", n)
		}
		// the cancel note is capped at 500 characters (runes)
		long := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		err = tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, long, outA, mgrA, strings.Repeat("é", 501)) })
		if !errors.As(err, &ae) || ae.ErrorCode() != apperr.Rejected || ae.Error() != "catatan terlalu panjang" {
			t.Errorf("long cancel note: %v", err)
		}
		if err := tx(func(x pgx.Tx) error { return wr.CancelStockIOTx(ctx, x, long, outA, mgrA, strings.Repeat("é", 500)) }); err != nil {
			t.Errorf("500-char cancel note: %v", err)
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

	// ---- submit / approve / reject / post ----
	// Counts of movements and outbox rows of one document.
	docMovN := func(id string) int { return num(`SELECT count(*) FROM stock_movements WHERE ref_id::text=$1`, id) }
	statusOf := func(id string) string { return str(`SELECT status FROM stock_io_documents WHERE id=$1`, id) }
	exec(`DELETE FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2`, outA, p3) // P3 starts with no stock row

	t.Run("post_approval_off", func(t *testing.T) {
		setApproval(false)
		b1, b2 := stockOf(p1, "M"), stockOf(p2, "M")
		seq0 := num(`SELECT COALESCE((SELECT seq FROM outlet_stock_seq WHERE outlet_id=$1),0)`, outA)
		id := createDraft(outA, mgrA,
			ln(p1, "M", "in", "factory_delivery", 24), ln(p2, "M", "in", "found", 3),
			ln(p1, "M", "out", "damaged", 2), ln(p2, "M", "out", "data_entry", 1), ln(p3, "M", "out", "gift_promo", 1))
		if err := submit(id, outA, mgrA); err != nil {
			t.Fatalf("submit: %v", err)
		}
		if st := statusOf(id); st != "posted" {
			t.Fatalf("status %q", st)
		}
		if n := stockOf(p1, "M") - b1; n != 22 {
			t.Errorf("P1 delta %d want 22", n)
		}
		if n := stockOf(p2, "M") - b2; n != 2 {
			t.Errorf("P2 delta %d want 2", n)
		}
		if n := stockOf(p3, "M"); n != -1 {
			t.Errorf("P3 stock %d want -1", n)
		}
		if n := num(`SELECT COALESCE((SELECT seq FROM outlet_stock_seq WHERE outlet_id=$1),0)`, outA) - seq0; n != 1 {
			t.Errorf("stock seq advanced %d want 1", n)
		}
		if n := docMovN(id); n != 5 {
			t.Fatalf("movements %d want 5", n)
		}
		ids := map[string]string{}
		for _, k := range []string{"receipt", "adjust", "write_off"} {
			ids[k] = ledger.DocumentID("stockio:"+id+":"+k, 0)
			if n := num(`SELECT count(*) FROM stock_movements WHERE ref_id::text=$1 AND kind=$2 AND document_id::text=$3`, id, k, ids[k]); n == 0 {
				t.Errorf("no %s rows under document id %s", k, ids[k])
			}
			if n := num(`SELECT count(*) FROM erp_outbox WHERE document_id::text=$1 AND kind=$2 AND ref_type='stock_io' AND ref_id::text=$3`, ids[k], k, id); n != 1 {
				t.Errorf("outbox rows for %s: %d", k, n)
			}
		}
		if n := num(`SELECT count(DISTINCT document_id) FROM stock_movements WHERE ref_id::text=$1`, id); n != 3 {
			t.Errorf("distinct document ids %d want 3", n)
		}
		if n := num(`SELECT count(*) FROM erp_outbox WHERE ref_type='stock_io' AND ref_id::text=$1`, id); n != 3 {
			t.Errorf("outbox rows %d want 3", n)
		}
		number := str(`SELECT number FROM stock_io_documents WHERE id=$1`, id)
		if n := num(`SELECT count(*) FROM stock_movements m JOIN stock_io_lines l ON l.id::text=m.ref_line
			WHERE m.ref_id::text=$1 AND m.ref_type='stock_io' AND m.ref_number=$2
			  AND m.dedupe_key='stockio:'||$1||':'||l.id::text AND m.location_type='outlet' AND m.location_id::text=$3`, id, number, outA); n != 5 {
			t.Errorf("rows with the right ref/dedupe/location: %d want 5", n)
		}
		if n := num(`SELECT count(*) FROM stock_movements WHERE ref_id::text=$1 AND ((kind='write_off' AND qty>=0) OR (kind='receipt' AND qty<=0))`, id); n != 0 {
			t.Errorf("%d rows with the wrong sign", n)
		}
		if n := num(`SELECT count(DISTINCT occurred_at) FROM stock_movements WHERE ref_id::text=$1`, id); n != 1 {
			t.Errorf("occurred_at values %d want 1", n)
		}
		if n := num(`SELECT count(*) FROM stock_movements WHERE ref_id::text=$1 AND actor<>$2`, id, mgrA); n != 0 {
			t.Errorf("%d rows not attributed to the submitter", n)
		}
		if n := num(`SELECT count(*) FROM inventory_doc_events WHERE doc_type='stock_io' AND doc_id=$1 AND action IN ('submitted','applied')`, id); n != 2 {
			t.Errorf("submitted/applied events %d want 2", n)
		}
	})

	t.Run("chain_same_sku_all_kinds", func(t *testing.T) {
		setApproval(false)
		id := createDraft(outA, mgrA, ln(p1, "L", "in", "factory_delivery", 5), ln(p1, "L", "in", "found", 2), ln(p1, "L", "out", "expired", 3))
		if err := submit(id, outA, mgrA); err != nil {
			t.Fatal(err)
		}
		rows, err := pool.Query(ctx, `SELECT kind, qty, qty_before, qty_after FROM stock_movements WHERE ref_id::text=$1 ORDER BY seq`, id)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var kinds []string
		prev, last, n := 0, 0, 0
		for rows.Next() {
			var k string
			var q, b, a int
			if err := rows.Scan(&k, &q, &b, &a); err != nil {
				t.Fatal(err)
			}
			if n > 0 && b != prev {
				t.Errorf("row %d (%s): qty_before %d != previous qty_after %d", n, k, b, prev)
			}
			kinds, prev, last, n = append(kinds, k), a, a, n+1
		}
		if strings.Join(kinds, ",") != "receipt,adjust,write_off" {
			t.Errorf("seq order of kinds %v", kinds)
		}
		if live := stockOf(p1, "L"); last != live {
			t.Errorf("last qty_after %d != live stock %d", last, live)
		}
	})

	t.Run("all_or_nothing", func(t *testing.T) {
		setApproval(false)
		exec(`INSERT INTO product_variants(product_id,size,price,sku) VALUES($1,'XS',1000,'SIO-1XS')`, p1)
		id := createDraft(outA, mgrA, ln(p2, "M", "in", "found", 4), ln(p1, "XS", "in", "found", 1))
		exec(`DELETE FROM product_variants WHERE product_id=$1 AND size='XS'`, p1)
		b, mov, ob := stockOf(p2, "M"), movN(), outboxN()
		if err := submit(id, outA, mgrA); err == nil {
			t.Fatal("submit with a vanished variant succeeded")
		}
		if st := statusOf(id); st != "draft" {
			t.Errorf("status %q want draft", st)
		}
		if n := stockOf(p2, "M"); n != b {
			t.Errorf("stock moved %d -> %d", b, n)
		}
		if movN() != mov || outboxN() != ob {
			t.Error("movements or outbox rows written by a refused submit")
		}

		// A failure AFTER the receipt kind was applied and recorded rolls everything back: a
		// foreign outbox row already owns the write_off document id, so the second kind errors.
		mid := createDraft(outA, mgrA, ln(p1, "M", "in", "factory_delivery", 5), ln(p2, "M", "out", "damaged", 2))
		exec(`INSERT INTO erp_outbox(document_id, doc_key, kind, location_type, location_id, ref_type, ref_id)
		      VALUES($1,'stockio:blocker','write_off','outlet',$2,'stock_io',$3)`,
			ledger.DocumentID("stockio:"+mid+":write_off", 0), outA, mid)
		bp1, bp2, mov, ob := stockOf(p1, "M"), stockOf(p2, "M"), movN(), outboxN()
		if err := submit(mid, outA, mgrA); err == nil {
			t.Fatal("submit with a blocked write_off document succeeded")
		}
		if st := statusOf(mid); st != "draft" {
			t.Errorf("mid-post failure: status %q want draft", st)
		}
		if n := num(`SELECT count(*) FROM inventory_doc_events WHERE doc_type='stock_io' AND doc_id=$1 AND action IN ('submitted','applied')`, mid); n != 0 {
			t.Errorf("mid-post failure left %d submitted/applied events", n)
		}
		if stockOf(p1, "M") != bp1 || stockOf(p2, "M") != bp2 {
			t.Error("mid-post failure left stock changed (receipt kind not rolled back)")
		}
		if movN() != mov || docMovN(mid) != 0 {
			t.Error("mid-post failure left movements")
		}
		if outboxN() != ob || num(`SELECT count(*) FROM erp_outbox WHERE document_id::text=$1`, ledger.DocumentID("stockio:"+mid+":receipt", 0)) != 0 {
			t.Error("mid-post failure left a receipt outbox row")
		}
	})

	t.Run("double_post_refused", func(t *testing.T) {
		setApproval(false)
		id := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		if err := submit(id, outA, mgrA); err != nil {
			t.Fatal(err)
		}
		mov, ob, st := movN(), outboxN(), stockOf(p1, "M")
		same := func(what string) {
			t.Helper()
			if movN() != mov || outboxN() != ob || stockOf(p1, "M") != st {
				t.Errorf("%s changed movements, outbox or stock", what)
			}
		}
		if err := submit(id, outA, mgrA); !errors.Is(err, write.ErrStockIOState) {
			t.Errorf("second submit: %v", err)
		}
		same("second submit")

		setApproval(true)
		defer setApproval(false)
		pend := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		if err := submit(pend, outA, mgrA); err != nil {
			t.Fatal(err)
		}
		same("submit to pending")
		if err := approve(pend, adminU); err != nil {
			t.Fatalf("approve: %v", err)
		}
		mov, ob, st = movN(), outboxN(), stockOf(p1, "M")
		if err := approve(pend, admin2); !errors.Is(err, write.ErrApprovalNotPending) {
			t.Errorf("second approve: %v", err)
		}
		same("second approve")
		gone := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		if err := submit(gone, outA, mgrA); err != nil {
			t.Fatal(err)
		}
		if err := cancel(gone, outA, mgrA); err != nil {
			t.Fatal(err)
		}
		if err := approve(gone, adminU); !errors.Is(err, write.ErrApprovalNotPending) {
			t.Errorf("approve after cancel: %v", err)
		}
		same("approve after cancel")
	})

	t.Run("approval_rule_mixed_lines", func(t *testing.T) {
		setApproval(true)
		defer setApproval(false)
		free := []write.StockIOLineInput{ln(p1, "M", "in", "factory_delivery", 1), ln(p2, "M", "in", "warranty", 1)}
		a := createDraft(outA, mgrA, free...)
		if err := submit(a, outA, mgrA); err != nil {
			t.Fatal(err)
		}
		if st := statusOf(a); st != "posted" {
			t.Errorf("all-free document: status %q want posted", st)
		}
		b := createDraft(outA, mgrA, append(free, ln(p1, "L", "in", "found", 1))...)
		if err := submit(b, outA, mgrA); err != nil {
			t.Fatal(err)
		}
		if st := statusOf(b); st != "pending_approval" {
			t.Fatalf("mixed document: status %q want pending_approval", st)
		}
		if n := docMovN(b); n != 0 {
			t.Errorf("pending document wrote %d movements", n)
		}
		if err := approve(b, adminU); err != nil {
			t.Fatalf("approve: %v", err)
		}
		if st := statusOf(b); st != "posted" {
			t.Errorf("after approval: status %q", st)
		}
		if n := docMovN(b); n != 3 {
			t.Errorf("approved document wrote %d movements want 3", n)
		}
		if n := num(`SELECT count(*) FROM stock_movements m, stock_io_documents d WHERE d.id=$1 AND m.ref_id=d.id AND m.occurred_at < d.decided_at`, b); n != 0 {
			t.Errorf("%d rows occurred before the decision", n)
		}
		if n := num(`SELECT count(*) FROM stock_movements WHERE ref_id::text=$1 AND actor<>$2`, b, mgrA); n != 0 {
			t.Errorf("%d rows not attributed to the submitter", n)
		}
		if n := num(`SELECT count(*) FROM inventory_doc_events WHERE doc_type='stock_io' AND doc_id=$1 AND action IN ('approved','applied') AND actor_id IS NOT NULL`, b); n != 2 {
			t.Errorf("approved/applied events %d want 2", n)
		}
	})

	t.Run("editor_cannot_approve", func(t *testing.T) {
		setApproval(true)
		defer setApproval(false)
		id := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
		if err := tx(func(x pgx.Tx) error {
			return wr.UpdateStockIOTx(ctx, x, id, outA, mgrA2, write.StockIOInput{Lines: []write.StockIOLineInput{ln(p1, "M", "in", "found", 2)}})
		}); err != nil {
			t.Fatal(err)
		}
		if err := submit(id, outA, adminU); err != nil {
			t.Fatal(err)
		}
		if err := approve(id, mgrA2); !errors.Is(err, write.ErrApprovalSelf) {
			t.Errorf("editor approve: %v", err)
		}
		if err := approve(id, adminU); !errors.Is(err, write.ErrApprovalSelf) {
			t.Errorf("submitter approve: %v", err)
		}
		if n := docMovN(id); n != 0 {
			t.Errorf("refused approvals wrote %d movements", n)
		}
		if err := approve(id, admin2); err != nil {
			t.Errorf("second admin approve: %v", err)
		}
	})

	t.Run("approve_scope_and_reject", func(t *testing.T) {
		setApproval(true)
		defer setApproval(false)
		pending := func() string {
			id := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
			if err := submit(id, outA, mgrA); err != nil {
				t.Fatal(err)
			}
			return id
		}
		forbidden := func(what string, err error) {
			t.Helper()
			var ae *apperr.Error
			if !errors.As(err, &ae) || ae.ErrorCode() != apperr.Forbidden {
				t.Errorf("%s: %v want 403", what, err)
			}
		}
		id := pending()
		forbidden("manager of another outlet approves", approve(id, mgrB))
		forbidden("cashier approves", approve(id, clerkA))
		forbidden("manager of another outlet rejects", reject(id, mgrB, "x"))
		err := reject(id, mgrA, "tidak jadi")
		var ae *apperr.Error
		if !errors.As(err, &ae) || ae.ErrorCode() != apperr.Conflict || ae.Error() != "pengaju tidak dapat menolak dokumennya sendiri; gunakan batalkan" {
			t.Errorf("submitter rejects: %v", err)
		}
		err = reject(id, adminU, "  ")
		if !errors.As(err, &ae) || ae.ErrorCode() != apperr.Rejected || ae.Error() != "catatan penolakan wajib diisi" {
			t.Errorf("reject without note: %v", err)
		}
		if st := statusOf(id); st != "pending_approval" {
			t.Fatalf("refusals changed status to %q", st)
		}
		if err := reject(id, adminU, "stok tidak cocok"); err != nil {
			t.Fatalf("reject: %v", err)
		}
		if got := str(`SELECT status||':'||decided_by::text||':'||decision_note FROM stock_io_documents WHERE id=$1 AND decided_at IS NOT NULL`, id); got != "rejected:"+adminU+":stok tidak cocok" {
			t.Errorf("rejected row %q", got)
		}
		if n := num(`SELECT count(*) FROM inventory_doc_events WHERE doc_type='stock_io' AND doc_id=$1 AND action='rejected' AND note='stok tidak cocok'`, id); n != 1 {
			t.Errorf("rejected events %d", n)
		}
		if err := submit(id, outA, mgrA); !errors.Is(err, write.ErrStockIOState) {
			t.Errorf("submit after reject: %v", err)
		}
		if err := reject(id, adminU, "lagi"); !errors.Is(err, write.ErrApprovalNotPending) {
			t.Errorf("reject twice: %v", err)
		}
		if n := docMovN(id); n != 0 {
			t.Errorf("rejected document wrote %d movements", n)
		}
		forbidden("non-submitter cancels pending", cancel(pending(), outA, mgrA2))
	})

	t.Run("lock_order_concurrent", func(t *testing.T) {
		setApproval(false)
		b1, b2 := stockOf(p1, "M"), stockOf(p2, "M")
		const rounds = 10
		var wg sync.WaitGroup
		errs := make(chan error, 2*rounds)
		for i := 0; i < rounds; i++ {
			id := createDraft(outA, mgrA, ln(p2, "M", "in", "factory_delivery", 1), ln(p1, "M", "out", "damaged", 1))
			wg.Add(2)
			go func() {
				defer wg.Done()
				errs <- submit(id, outA, mgrA)
			}()
			go func() {
				defer wg.Done()
				errs <- wr.CreateLocationGoodsReceipt(ctx, "outlet", outA, mgrA, write.GoodsReceipt{Items: []write.GoodsReceiptItem{
					{ProductID: p1, VariantSize: "M", Qty: 1}, {ProductID: p2, VariantSize: "M", Qty: 1}}})
			}()
		}
		wg.Wait()
		close(errs)
		for err := range errs {
			if err != nil {
				t.Errorf("concurrent writer: %v", err)
			}
		}
		if n := stockOf(p1, "M") - b1; n != 0 {
			t.Errorf("P1 delta %d want 0 (+1 receipt, -1 write-off per round)", n)
		}
		if n := stockOf(p2, "M") - b2; n != 2*rounds {
			t.Errorf("P2 delta %d want %d", n, 2*rounds)
		}
	})

	// HTTP layer: handlers, scope, idempotency and error mapping.
	const base = "/api/v1/inventory/stock-io"
	httpBody := func(lines ...write.StockIOLineInput) write.StockIOInput {
		return write.StockIOInput{Note: "http", Lines: lines}
	}
	keySeq := 0
	key := func() string { keySeq++; return fmt.Sprintf("sio-http-key-%d", keySeq) }
	docOf := func(t *testing.T, body string) api.StockIoDocument {
		t.Helper()
		var env api.StockIoDocumentResponse
		if err := json.Unmarshal([]byte(body), &env); err != nil {
			t.Fatalf("decode %s: %v", body, err)
		}
		return env.Data
	}
	withNote := func(l write.StockIOLineInput, note string) write.StockIOLineInput {
		l.Note = note
		return l
	}
	httpCreate := func(t *testing.T, tok string, in write.StockIOInput) string {
		t.Helper()
		code, _, body := call(http.MethodPost, base, tok, key(), in)
		if code != http.StatusCreated {
			t.Fatalf("create %d %s", code, body)
		}
		return docOf(t, body).Id.String()
	}

	t.Run("http_keyless_400", func(t *testing.T) {
		for _, c := range []struct{ method, path string }{
			{http.MethodPost, base}, {http.MethodPut, base + "/" + p1}, {http.MethodPost, base + "/" + p1 + "/submit"},
			{http.MethodPost, base + "/" + p1 + "/approve"}, {http.MethodPost, base + "/" + p1 + "/reject"},
			{http.MethodPost, base + "/" + p1 + "/cancel"},
		} {
			if code, _, body := call(c.method, c.path, tokMgrA, "", httpBody(ln(p1, "M", "in", "found", 1))); code != http.StatusBadRequest {
				t.Errorf("%s %s keyless: %d %s", c.method, c.path, code, body)
			}
		}
	})

	t.Run("http_create_replay", func(t *testing.T) {
		in := httpBody(ln(p3, "M", "in", "found", 1))
		k := key()
		code1, _, b1 := call(http.MethodPost, base, tokMgrA, k, in)
		code2, _, b2 := call(http.MethodPost, base, tokMgrA, k, in)
		if code1 != http.StatusCreated || code2 != http.StatusCreated {
			t.Fatalf("create %d / replay %d", code1, code2)
		}
		if docOf(t, b1).Id != docOf(t, b2).Id {
			t.Errorf("replay made another document")
		}
		if code, _, b := call(http.MethodPost, base, tokMgrA, k, httpBody(ln(p3, "M", "in", "found", 2))); code != http.StatusConflict {
			t.Errorf("same key, other body: %d %s want 409", code, b)
		}
	})

	t.Run("http_no_active_outlet", func(t *testing.T) {
		in := httpBody(ln(p1, "M", "in", "found", 1))
		for _, c := range []struct{ method, path string }{
			{http.MethodPost, base}, {http.MethodPut, base + "/" + p1}, {http.MethodPost, base + "/" + p1 + "/submit"},
		} {
			code, _, body := call(c.method, c.path, tokAdmin, key(), in)
			if code != http.StatusBadRequest || !strings.Contains(body, "tidak ada outlet aktif") {
				t.Errorf("%s %s: %d %s", c.method, c.path, code, body)
			}
		}
	})

	t.Run("http_scope", func(t *testing.T) {
		id := httpCreate(t, tokMgrA, httpBody(ln(p3, "L", "in", "found", 1)))
		if code, _, body := call(http.MethodGet, base+"/"+id, tokMgrB, "", nil); code != http.StatusNotFound {
			t.Errorf("manager B GET: %d %s want 404", code, body)
		}
		if code, _, body := call(http.MethodGet, base+"/"+id, tokMgrA, "", nil); code != http.StatusOK {
			t.Errorf("manager A GET: %d %s", code, body)
		}
		code, _, body := call(http.MethodGet, base, tokMgrB, "", nil)
		if code != http.StatusOK || strings.Contains(body, id) {
			t.Errorf("manager B list: %d (contains A's document: %v)", code, strings.Contains(body, id))
		}
		if code, _, body := call(http.MethodGet, base, tokMgrA, "", nil); code != http.StatusOK || !strings.Contains(body, id) {
			t.Errorf("manager A list: %d %s", code, body)
		}
		if code, _, body := call(http.MethodPost, base+"/"+id+"/cancel", tokMgrB, key(), nil); code != http.StatusNotFound {
			t.Errorf("manager B cancel: %d %s want 404", code, body)
		}
		setApproval(true)
		defer setApproval(false)
		pend := httpCreate(t, tokMgrA, httpBody(ln(p3, "L", "in", "found", 1)))
		if code, _, body := call(http.MethodPost, base+"/"+pend+"/submit", tokMgrA, key(), nil); code != http.StatusOK {
			t.Fatalf("submit: %d %s", code, body)
		}
		if code, _, body := call(http.MethodPost, base+"/"+pend+"/approve", tokMgrB, key(), map[string]any{}); code != http.StatusNotFound {
			t.Errorf("manager B approve: %d %s want 404", code, body)
		}
		if code, _, body := call(http.MethodPost, base+"/"+pend+"/reject", tokMgrB, key(), map[string]any{"note": "x"}); code != http.StatusNotFound {
			t.Errorf("manager B reject: %d %s want 404", code, body)
		}
	})

	t.Run("http_errors_400_404", func(t *testing.T) {
		code, _, body := call(http.MethodPost, base, tokMgrA, key(), httpBody(ln(p1, "M", "in", "found", 0)))
		if code != http.StatusBadRequest || !strings.Contains(body, "jumlah harus bilangan bulat lebih dari 0") {
			t.Errorf("qty 0: %d %s want 400 with the validation message", code, body)
		}
		code, _, body = call(http.MethodPost, base, tokMgrA, key(), httpBody(ln(p1, "XXL", "in", "found", 1)))
		if code != http.StatusBadRequest {
			t.Errorf("unknown size: %d %s want 400", code, body)
		}
		if code, _, body := call(http.MethodGet, base+"/00000000-0000-4000-8d03-0000000000ff", tokMgrA, "", nil); code != http.StatusNotFound {
			t.Errorf("unknown id: %d %s want 404", code, body)
		}
		if code, _, body := call(http.MethodPut, base+"/00000000-0000-4000-8d03-0000000000ff", tokMgrA, key(), httpBody(ln(p1, "M", "in", "found", 1))); code != http.StatusNotFound {
			t.Errorf("update unknown id: %d %s want 404", code, body)
		}
	})

	t.Run("http_flow", func(t *testing.T) {
		setApproval(true)
		defer setApproval(false)
		before := stockOf(p3, "M")
		id := httpCreate(t, tokMgrA, httpBody(
			ln(p3, "M", "in", "factory_delivery", 3), ln(p3, "M", "in", "found", 2), ln(p3, "M", "in", "data_entry", 1),
			ln(p3, "L", "out", "damaged", 1), ln(p3, "L", "out", "data_entry", 1),
			withNote(ln(p3, "L", "in", "other", 1), "selisih rak"), withNote(ln(p3, "L", "out", "other", 1), "rusak di display")))
		code, _, body := call(http.MethodPost, base+"/"+id+"/submit", tokMgrA, key(), nil)
		if code != http.StatusOK || docOf(t, body).Status != api.StockIoStatusPendingApproval {
			t.Fatalf("submit: %d %s", code, body)
		}
		code, _, body = call(http.MethodPost, base+"/"+id+"/approve", tokMgrA2, key(), map[string]any{"note": "ok"})
		if code != http.StatusOK {
			t.Fatalf("approve: %d %s", code, body)
		}
		d := docOf(t, body)
		if d.Status != api.StockIoStatusPosted || len(d.Lines) != 7 || d.InQty != 7 || d.OutQty != 3 {
			t.Fatalf("approved document %+v", d)
		}
		for _, l := range d.Lines {
			want, _, err := write.StockIOKind(string(l.Direction), string(l.ReasonCode))
			if err != nil || string(l.LedgerKind) != string(want) {
				t.Errorf("line %s/%s ledgerKind %q want %q (%v)", l.Direction, l.ReasonCode, l.LedgerKind, want, err)
			}
		}
		if d.Lines[0].LiveQty != stockOf(p3, "M") {
			t.Errorf("liveQty %d want %d", d.Lines[0].LiveQty, stockOf(p3, "M"))
		}
		kinds := map[string]string{}
		for _, l := range d.Lines {
			kinds[string(l.Direction)+"/"+string(l.ReasonCode)] = string(l.LedgerKind)
		}
		if kinds["in/other"] != "adjust" || kinds["out/other"] != "write_off" {
			t.Errorf("other lines ledgerKind %v want in/other=adjust out/other=write_off", kinds)
		}
		if got := stockOf(p3, "M") - before; got != 6 {
			t.Errorf("stock delta %d want 6", got)
		}
	})

	t.Run("http_reject_needs_note", func(t *testing.T) {
		id := httpCreate(t, tokMgrA, httpBody(ln(p3, "M", "in", "found", 1)))
		for _, b := range []any{nil, map[string]any{}, map[string]any{"note": "  "}} {
			code, _, body := call(http.MethodPost, base+"/"+id+"/reject", tokMgrA2, key(), b)
			if code != http.StatusBadRequest || !strings.Contains(body, "catatan penolakan wajib diisi") {
				t.Errorf("reject %v: %d %s", b, code, body)
			}
		}
	})
	t.Run("queue_lists_stock_io", func(t *testing.T) {
		setApproval(true)
		defer setApproval(false)
		list := func(tok, q string) api.ApprovalQueueResponse {
			t.Helper()
			code, _, body := call(http.MethodGet, "/api/v1/inventory/approvals"+q, tok, "", nil)
			if code != http.StatusOK {
				t.Fatalf("queue %s: %d %s", q, code, body)
			}
			var out api.ApprovalQueueResponse
			if err := json.Unmarshal([]byte(body), &out); err != nil {
				t.Fatal(err)
			}
			return out
		}
		pending0 := list(tokMgrA2, "").PendingCount
		id := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 3), ln(p2, "M", "out", "damaged", 1))
		if err := submit(id, outA, mgrA); err != nil {
			t.Fatal(err)
		}
		number := str(`SELECT number FROM stock_io_documents WHERE id=$1`, id)
		find := func(r api.ApprovalQueueResponse) *api.ApprovalQueueItem {
			for i := range r.Data {
				if r.Data[i].Id.String() == id {
					return &r.Data[i]
				}
			}
			return nil
		}
		got := find(list(tokMgrA2, ""))
		if got == nil {
			t.Fatalf("pending stock-io document missing from the queue")
		}
		if string(got.Type) != "stock_io" || got.Lines != 2 || got.NetDelta != 2 || got.Number == nil || *got.Number != number {
			t.Errorf("queue item %+v number %v want type stock_io lines 2 netDelta 2 number %s", got, got.Number, number)
		}
		if find(list(tokCountOnly, "")) != nil {
			t.Errorf("count-only token sees the stock-io document")
		}
		if find(list(tokMgrB, "")) != nil {
			t.Errorf("manager B sees outlet A's stock-io document")
		}
		narrowed := list(tokMgrA2, "?kind=stock_io")
		if find(narrowed) == nil {
			t.Errorf("kind=stock_io drops the document")
		}
		for _, it := range narrowed.Data {
			if string(it.Type) != "stock_io" {
				t.Errorf("kind=stock_io returned a %s item", it.Type)
			}
		}
		if find(list(tokMgrA2, "?kind=count")) != nil {
			t.Errorf("kind=count returns the stock-io document")
		}
		// One submit adds exactly one pending item, and the badge equals the unfiltered list total.
		all := list(tokMgrA2, "")
		if all.PendingCount-pending0 != 1 {
			t.Errorf("pendingCount went %d -> %d across one submit, want +1", pending0, all.PendingCount)
		}
		if all.Meta == nil || all.Meta.Total != all.PendingCount {
			t.Errorf("pendingCount %d != unfiltered meta total %+v", all.PendingCount, all.Meta)
		}
	})

	t.Run("movements_read_stock_io", func(t *testing.T) {
		setApproval(false)
		before := movN()
		id := createDraft(outA, mgrA,
			write.StockIOLineInput{ProductID: p1, VariantSize: "L", Direction: "in", ReasonCode: "warranty", Qty: 2},
			write.StockIOLineInput{ProductID: p1, VariantSize: "L", Direction: "out", ReasonCode: "damaged", Qty: 1, Note: "botol pecah"})
		if err := submit(id, outA, mgrA); err != nil {
			t.Fatal(err)
		}
		if movN()-before != 2 {
			t.Fatalf("movements %d want 2", movN()-before)
		}
		number := str(`SELECT number FROM stock_io_documents WHERE id=$1`, id)
		// A direct post records no decider; the read shows the approver when one is set.
		exec(`UPDATE stock_io_documents SET decided_by=$2 WHERE id=$1`, id, adminU)
		adminName := str(`SELECT display_name FROM users WHERE id=$1`, adminU)
		f := read.MovementFilter{LocationType: "outlet", LocationID: outA, ProductID: p1, VariantSize: "L"}
		rows := map[string]api.StockMovementRow{}
		if err := rd.ForEachMovement(ctx, f, 0, 0, func(m api.StockMovementRow) error {
			if m.RefType == "stock_io" && m.RefId != nil && m.RefId.String() == id {
				rows[string(m.Kind)] = m
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		recv, wo := rows["receipt"], rows["write_off"]
		if recv.DocNumber == nil || *recv.DocNumber != number || wo.DocNumber == nil || *wo.DocNumber != number {
			t.Errorf("docNumber receipt %v write_off %v want %s", recv.DocNumber, wo.DocNumber, number)
		}
		if recv.StockIoReasonCode == nil || *recv.StockIoReasonCode != api.StockIoReasonCode("warranty") ||
			wo.StockIoReasonCode == nil || *wo.StockIoReasonCode != api.StockIoReasonCode("damaged") {
			t.Errorf("stockIoReasonCode receipt %v write_off %v", recv.StockIoReasonCode, wo.StockIoReasonCode)
		}
		if wo.ReasonText == nil || *wo.ReasonText != "botol pecah" {
			t.Errorf("write_off reasonText %v want line note", wo.ReasonText)
		}
		if wo.ApprovedByName == nil || *wo.ApprovedByName != adminName {
			t.Errorf("approvedByName %v want %s", wo.ApprovedByName, adminName)
		}
		if recv.IsWarranty == nil || !*recv.IsWarranty {
			t.Errorf("warranty receipt row isWarranty %v want true", recv.IsWarranty)
		}
		if wo.IsWarranty != nil && *wo.IsWarranty {
			t.Errorf("damaged row marked warranty")
		}
		sf := read.MovementFilter{LocationType: "outlet", LocationID: outA}
		if err := rd.ResolveWindow(ctx, &sf); err != nil {
			t.Fatal(err)
		}
		sum, _, err := rd.MovementLedgerSummary(ctx, sf.Window, "outlet", outA, "", 1, 500)
		if err != nil {
			t.Fatal(err)
		}
		garansi := -1
		for _, r := range sum {
			if r.ProductId.String() == p1 && r.VariantSize == "L" {
				garansi = r.MasukGaransi
			}
		}
		if garansi < 2 {
			t.Errorf("summary masukGaransi %d want >= 2 (the stock-io warranty line)", garansi)
		}
	})

	// ---- go-live stock opname (stock_counts.type = go_live) ----
	router.With(mw.RequirePermission("manage_stock_count")).Get("/api/v1/inventory/go-live-check", h.GoLiveCheck)
	router.Post("/api/v1/stock-counts", h.CreateStockCount)
	gl := 0
	// newGLOutlet makes an outlet with no history; size M of P1..P3 gets the given stock (a missing value = no row).
	newGLOutlet := func(stock ...int) string {
		t.Helper()
		gl++
		id := fmt.Sprintf("00000000-0000-4000-8d04-%012d", gl)
		exec(`INSERT INTO outlets(id,name) VALUES($1,$2)`, id, fmt.Sprintf("SIO GL %d", gl))
		for i, n := range stock {
			exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,'M',$3)`,
				id, []string{p1, p2, p3}[i], n)
		}
		return id
	}
	glItems := func(counted ...int) []write.StockCountItem {
		var out []write.StockCountItem
		for i, c := range counted {
			c := c
			out = append(out, write.StockCountItem{
				ProductID: []string{p1, p2, p3}[i], ProductName: fmt.Sprintf("SIO product %d", i+1), VariantSize: "M",
				SKU: fmt.Sprintf("SIO-%dM", i+1), ActualQty: &c,
			})
		}
		return out
	}
	mkCount := func(outlet, typ string) (string, error) {
		return wr.CreateStockCount(ctx, outlet, mgrA, true, write.StockCountCreate{
			Name: "SIO count", Type: typ,
			Items: []write.StockCountItem{
				{ProductID: p1, ProductName: "SIO product 1", VariantSize: "M", SKU: "SIO-1M"},
				{ProductID: p2, ProductName: "SIO product 2", VariantSize: "M", SKU: "SIO-2M"},
				{ProductID: p3, ProductName: "SIO product 3", VariantSize: "M", SKU: "SIO-3M"},
			}})
	}
	startCount := func(id, outlet string) {
		t.Helper()
		if err := wr.UpdateStockCountBy(ctx, id, outlet, mgrA, true, write.StockCountUpdate{Status: "in_progress"}); err != nil {
			t.Fatalf("start count: %v", err)
		}
	}
	glStock := func(outlet, p string) int {
		return num(`SELECT stock FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2 AND variant_size='M'`, outlet, p)
	}
	countMov := func(id string) int {
		return num(`SELECT count(*) FROM stock_movements WHERE ref_type='stock_count' AND ref_id::text=$1`, id)
	}

	t.Run("go_live_create_rules", func(t *testing.T) {
		o := newGLOutlet(4, 0, 7)
		id, err := mkCount(o, "go_live")
		if err != nil {
			t.Fatalf("create go-live: %v", err)
		}
		if got := str(`SELECT type FROM stock_counts WHERE id=$1`, id); got != "go_live" {
			t.Errorf("stored type %q want go_live", got)
		}
		got, err := rd.StockCount(ctx, read.Scope{OutletID: o}, id)
		if err != nil || got.Type != api.StockCountType("go_live") {
			t.Errorf("read type %v err %v want go_live", got.Type, err)
		}
		if reg, err := mkCount(newGLOutlet(1, 1, 1), ""); err != nil {
			t.Fatalf("regular create: %v", err)
		} else if g, _ := rd.StockCount(ctx, read.Scope{CrossAll: true}, reg); g.Type != api.StockCountType("regular") {
			t.Errorf("default type %v want regular", g.Type)
		}
		// Planned go-live: a second one hits the one-planned-count rule first.
		if _, err := mkCount(o, "go_live"); !errors.Is(err, write.ErrCountPlanned) {
			t.Errorf("second go-live while planned: %v want ErrCountPlanned", err)
		}
		// Cancelled: the unique index lets a new go-live through.
		if err := wr.UpdateStockCountBy(ctx, id, o, mgrA, true, write.StockCountUpdate{Status: "cancelled"}); err != nil {
			t.Fatalf("cancel: %v", err)
		}
		if _, err := mkCount(o, "go_live"); err != nil {
			t.Errorf("go-live after cancel: %v", err)
		}
		// A warehouse go-live and an unknown type are plain 400s (no conflict code).
		_, err = wr.CreateStockCount(ctx, "", mgrA, true, write.StockCountCreate{Name: "w", Type: "go_live", WarehouseID: "00000000-0000-4000-8d05-000000000001"})
		if err == nil || err.Error() != "Opname go-live hanya untuk outlet" {
			t.Errorf("warehouse go-live: %v", err)
		} else if _, coded := apperr.CodeOf(err); coded {
			t.Errorf("warehouse go-live error carries a code")
		}
		if _, err := mkCount(o, "bogus"); err == nil || err.Error() != "jenis opname tidak valid" {
			t.Errorf("unknown type: %v", err)
		}
		// The CHECKs and the unique index back the rules up.
		if st := sqlState(`INSERT INTO stock_counts(name,status,type) VALUES('x','planned','go_live')`); st != "23514" {
			t.Errorf("go-live without outlet SQLSTATE %q want 23514", st)
		}
		if st := sqlState(`INSERT INTO stock_counts(name,status,type) VALUES('x','planned','bogus')`); st != "23514" {
			t.Errorf("bad type SQLSTATE %q want 23514", st)
		}
		if st := sqlState(`INSERT INTO stock_counts(name,status,type,outlet_id) VALUES('x','completed','go_live',$1)`, o); st != "23505" {
			t.Errorf("second live go-live SQLSTATE %q want 23505", st)
		}
	})

	t.Run("go_live_writes_opening_no_zero_lines", func(t *testing.T) {
		setApproval(false)
		o := newGLOutlet(4, 0, 7)
		id, err := mkCount(o, "go_live")
		if err != nil {
			t.Fatal(err)
		}
		startCount(id, o)
		if err := wr.CompleteStockCountBy(ctx, id, o, mgrA, true, glItems(10, 0, 7)); err != nil {
			t.Fatalf("complete: %v", err)
		}
		if n := glStock(o, p1); n != 10 {
			t.Errorf("P1 stock %d want 10", n)
		}
		if a, b := glStock(o, p2), glStock(o, p3); a != 0 || b != 7 {
			t.Errorf("P2 %d P3 %d want 0 and 7 (untouched)", a, b)
		}
		if n := countMov(id); n != 1 {
			t.Fatalf("count movements %d want exactly 1", n)
		}
		kind := str(`SELECT kind FROM stock_movements WHERE ref_id::text=$1`, id)
		qty := num(`SELECT qty FROM stock_movements WHERE ref_id::text=$1`, id)
		key := str(`SELECT dedupe_key FROM stock_movements WHERE ref_id::text=$1`, id)
		if kind != "opening" || qty != 6 || key != "opening:count:"+id+":"+p1+":M" {
			t.Errorf("movement kind %q qty %d key %q want opening / 6 / opening:count:<id>:<p1>:M", kind, qty, key)
		}
		if n := num(`SELECT count(*) FROM stock_movements WHERE ref_id::text=$1 AND product_id IN ($2,$3)`, id, p2, p3); n != 0 {
			t.Errorf("%d movements for the unchanged P2/P3", n)
		}
		if n := num(`SELECT count(*) FROM erp_outbox WHERE ref_id::text=$1 AND kind='opening'`, id); n != 1 {
			t.Errorf("opening outbox rows %d want 1", n)
		}
		if n := num(`SELECT count(*) FROM erp_outbox WHERE ref_id::text=$1`, id); n != 1 {
			t.Errorf("outbox rows %d want 1", n)
		}
		// The count still records every line's before/after (the stock upsert is unchanged).
		if n := num(`SELECT count(*) FROM stock_count_items WHERE stock_count_id=$1 AND stock_after IS NOT NULL`, id); n != 3 {
			t.Errorf("items with stock_after %d want 3", n)
		}
		// A regular count at the same outlet afterwards still writes kind count.
		reg, err := mkCount(o, "")
		if err != nil {
			t.Fatal(err)
		}
		startCount(reg, o)
		if err := wr.CompleteStockCountBy(ctx, reg, o, mgrA, true, glItems(12, 0, 7)); err != nil {
			t.Fatalf("regular complete: %v", err)
		}
		if k := str(`SELECT kind FROM stock_movements WHERE ref_id::text=$1`, reg); k != "count" {
			t.Errorf("regular count movement kind %q want count", k)
		}
		if k := str(`SELECT dedupe_key FROM stock_movements WHERE ref_id::text=$1`, reg); !strings.HasPrefix(k, "count:") {
			t.Errorf("regular count key %q", k)
		}
	})

	t.Run("go_live_once", func(t *testing.T) {
		setApproval(false)
		o := newGLOutlet(2, 2, 2)
		id, err := mkCount(o, "go_live")
		if err != nil {
			t.Fatal(err)
		}
		startCount(id, o)
		// While the first runs, the one-go-live index answers.
		if _, err := mkCount(o, "go_live"); !errors.Is(err, write.ErrGoLiveExists) {
			t.Errorf("go-live while the first runs: %v want ErrGoLiveExists", err)
		}
		if err := wr.CompleteStockCountBy(ctx, id, o, mgrA, true, glItems(3, 2, 2)); err != nil {
			t.Fatal(err)
		}
		if _, err := mkCount(o, "go_live"); !errors.Is(err, write.ErrGoLiveExists) {
			t.Fatalf("go-live after completion: %v want ErrGoLiveExists", err)
		}
		countTok := issue(mgrA, "manager", o, "manage_stock_count")
		code, _, body := call(http.MethodPost, "/api/v1/stock-counts", countTok, "", map[string]any{
			"name": "again", "type": "go_live", "items": []any{}})
		if code != http.StatusConflict || !strings.Contains(body, "Outlet ini sudah punya opname go-live.") {
			t.Errorf("http second go-live: %d %s", code, body)
		}
		bothTok := issue(mgrA, "manager", o, "manage_stock_count", "manage_inventory") // a warehouse count needs both
		code, _, body = call(http.MethodPost, "/api/v1/stock-counts", bothTok, "", map[string]any{
			"name": "w", "type": "go_live", "warehouseId": "00000000-0000-4000-8d05-000000000001", "items": []any{}})
		if code != http.StatusBadRequest || !strings.Contains(body, "Opname go-live hanya untuk outlet") {
			t.Errorf("http warehouse go-live: %d %s", code, body)
		}
		if n := num(`SELECT count(*) FROM stock_movements WHERE kind='opening' AND ref_type='stock_count' AND location_id=$1`, o); n != 1 {
			t.Errorf("opening movements at the outlet %d want 1 (never a second opening)", n)
		}
	})

	t.Run("go_live_approval", func(t *testing.T) {
		setApproval(true)
		defer setApproval(false)
		o := newGLOutlet(4, 0, 7)
		id, err := mkCount(o, "go_live")
		if err != nil {
			t.Fatal(err)
		}
		startCount(id, o)
		if err := wr.UpdateStockCountBy(ctx, id, o, mgrA, true, write.StockCountUpdate{Items: glItems(10, 0, 7)}); err != nil {
			t.Fatalf("save lines: %v", err)
		}
		if err := tx(func(x pgx.Tx) error {
			return wr.SubmitStockCountTx(ctx, x, id, o, mgrA, true, write.CountSubmit{ReasonCode: "count_variance"})
		}); err != nil {
			t.Fatalf("submit: %v", err)
		}
		if n := countMov(id); n != 0 {
			t.Fatalf("movements before approval %d", n)
		}
		// No PIN: an approver who never set one approves.
		if err := tx(func(x pgx.Tx) error { return wr.ApproveStockCountTx(ctx, x, id, admin2, true, "") }); err != nil {
			t.Fatalf("approve: %v", err)
		}
		if k, n := str(`SELECT kind FROM stock_movements WHERE ref_id::text=$1`, id), countMov(id); k != "opening" || n != 1 {
			t.Errorf("approved go-live movement kind %q (%d rows) want one opening", k, n)
		}
		if n := glStock(o, p1); n != 10 {
			t.Errorf("P1 stock %d want 10", n)
		}
		if n := num(`SELECT count(*) FROM erp_outbox WHERE ref_id::text=$1 AND kind='opening'`, id); n != 1 {
			t.Errorf("opening outbox rows %d want 1", n)
		}
	})

	t.Run("go_live_check", func(t *testing.T) {
		setApproval(false)
		check := func(tok string) (int, api.GoLiveCheck) {
			t.Helper()
			code, _, body := call(http.MethodGet, "/api/v1/inventory/go-live-check", tok, "", nil)
			var out api.GoLiveCheckResponse
			if code == http.StatusOK {
				if err := json.Unmarshal([]byte(body), &out); err != nil {
					t.Fatal(err)
				}
			}
			return code, out.Data
		}
		countTok := func(outlet string) string { return issue(mgrA, "manager", outlet, "manage_stock_count") }
		o := newGLOutlet()
		tok := countTok(o)
		if code, c := check(tok); code != http.StatusOK || c.MovementCount != 0 || c.MovementsCapped || c.UndeliveredErpCount != 0 ||
			c.GoLiveCountId != nil || c.GoLiveCountStatus != nil {
			t.Fatalf("fresh outlet: %d %+v", code, c)
		}
		if code, _ := check(tokAdmin); code != http.StatusBadRequest {
			t.Errorf("no active outlet: %d want 400", code)
		}
		if code, _ := check(tokClerk); code != http.StatusForbidden {
			t.Errorf("token without manage_stock_count: %d want 403", code)
		}
		// Movements and undelivered ERP documents: a stock-in at the outlet.
		doc := createDraft(o, mgrA, ln(p1, "M", "in", "found", 5))
		if err := submit(doc, o, mgrA); err != nil {
			t.Fatal(err)
		}
		if _, c := check(tok); c.MovementCount != 1 || c.UndeliveredErpCount != 1 || c.MovementsCapped {
			t.Errorf("after one stock-in: %+v want 1 movement, 1 undelivered", c)
		}
		exec(`UPDATE erp_outbox SET status='delivered' WHERE location_id=$1`, o)
		if _, c := check(tok); c.UndeliveredErpCount != 0 || c.MovementCount != 1 {
			t.Errorf("after delivery: %+v want 0 undelivered, 1 movement", c)
		}
		exec(`UPDATE erp_outbox SET status='replayed' WHERE location_id=$1`, o)
		exec(`INSERT INTO erp_outbox(document_id,doc_key,kind,location_type,location_id,ref_type,ref_id,status)
			VALUES(gen_random_uuid(),'sio-dead','receipt','outlet',$1,'stock_io',gen_random_uuid(),'dead')`, o)
		if _, c := check(tok); c.UndeliveredErpCount != 1 {
			t.Errorf("replayed counts as delivered, dead does not: %+v want 1", c)
		}
		// Another outlet's history does not show.
		if _, c := check(countTok(newGLOutlet())); c.MovementCount != 0 || c.UndeliveredErpCount != 0 {
			t.Errorf("other outlet sees %+v", c)
		}
		// A go-live in place: its id and status, until it is cancelled.
		id, err := mkCount(o, "go_live")
		if err != nil {
			t.Fatal(err)
		}
		if _, c := check(tok); c.GoLiveCountId == nil || c.GoLiveCountId.String() != id || c.GoLiveCountStatus == nil || *c.GoLiveCountStatus != "planned" {
			t.Errorf("planned go-live: %+v want %s planned", c, id)
		}
		startCount(id, o)
		if _, c := check(tok); c.GoLiveCountStatus == nil || *c.GoLiveCountStatus != "in_progress" {
			t.Errorf("running go-live: %+v", c)
		}
		if err := wr.CompleteStockCountBy(ctx, id, o, mgrA, true, glItems(9)); err != nil {
			t.Fatal(err)
		}
		if _, c := check(tok); c.GoLiveCountId == nil || c.GoLiveCountStatus == nil || *c.GoLiveCountStatus != "completed" {
			t.Errorf("completed go-live: %+v", c)
		}
		// The cap: 1000 movements read as capped, 999 do not.
		capOutlet := newGLOutlet()
		for _, n := range []int{999, 1} {
			exec(`INSERT INTO stock_movements(document_id,dedupe_key,kind,location_type,location_id,product_id,variant_size,qty,qty_before,qty_after,ref_type,occurred_at)
				SELECT gen_random_uuid(),'sio-cap-'||$1::text||'-'||$3::text||'-'||g,'receipt','outlet',$1::uuid,$2::uuid,'M',1,0,1,'sio_cap',now() FROM generate_series(1,$3::int) g`,
				capOutlet, p1, n)
			_, c := check(countTok(capOutlet))
			if want := n == 1; c.MovementsCapped != want {
				t.Errorf("after batch %d: capped %v want %v (count %d)", n, c.MovementsCapped, want, c.MovementCount)
			}
		}
	})

	t.Run("erp_document_lines_carry_reason_flag", func(t *testing.T) {
		setApproval(false)
		exec(`UPDATE outlets SET erp_slug='sio-a', erp_code='SIOA' WHERE id=$1`, outA)
		exec(`UPDATE product_variants SET erp_slug='sio-p3-m' WHERE product_id=$1 AND size='M'`, p3)
		exec(`UPDATE outlet_variant_stock SET stock=50 WHERE outlet_id=$1 AND product_id=$2 AND variant_size='M'`, outA, p3)
		// build makes the ERP wire document of every outbox row matching where, as the relay does.
		build := func(where string, arg any) []erp.StockDocument {
			t.Helper()
			rows, err := pool.Query(ctx, `SELECT id::text, document_id::text, kind, location_type, location_id::text, ref_type, ref_id::text,
			    coalesce(ref_number,''), part, part_count, created_at FROM erp_outbox WHERE `+where, arg)
			if err != nil {
				t.Fatal(err)
			}
			var hds []erp.OutboxHeader
			for rows.Next() {
				var hd erp.OutboxHeader
				if err := rows.Scan(&hd.ID, &hd.DocumentID, &hd.Kind, &hd.LocationType, &hd.LocationID, &hd.RefType, &hd.RefID, &hd.RefNumber, &hd.Part, &hd.PartCount, &hd.CreatedAt); err != nil {
					t.Fatal(err)
				}
				hds = append(hds, hd)
			}
			rows.Close()
			var docs []erp.StockDocument
			for _, hd := range hds {
				in, err := erp.LoadBuildInput(ctx, pool, hd, "mandalika")
				if err != nil {
					t.Fatal(err)
				}
				doc, hold, err := erp.BuildDocument(in)
				if err != nil || hold != "" {
					t.Fatalf("BuildDocument %s: hold=%q err=%v", hd.Kind, hold, err)
				}
				docs = append(docs, doc)
			}
			return docs
		}
		id := createDraft(outA, mgrA,
			ln(p3, "M", "in", "factory_delivery", 5), ln(p3, "M", "out", "damaged", 1),
			ln(p3, "M", "out", "lost", 1), ln(p3, "M", "out", "data_entry", 1))
		if err := submit(id, outA, mgrA); err != nil {
			t.Fatal(err)
		}
		docs := build(`ref_type='stock_io' AND ref_id::text=$1`, id)
		if len(docs) != 3 {
			t.Fatalf("documents %d want 3 (receipt, adjust, write_off)", len(docs))
		}
		// movement id -> the reason code of the stock_io line it was posted for
		want := map[string]string{}
		mrows, err := pool.Query(ctx, `SELECT m.id::text, sil.reason_code FROM stock_movements m
		  JOIN stock_io_lines sil ON sil.document_id=m.ref_id AND sil.id::text=m.ref_line WHERE m.ref_id::text=$1`, id)
		if err != nil {
			t.Fatal(err)
		}
		for mrows.Next() {
			var mid, rc string
			if err := mrows.Scan(&mid, &rc); err != nil {
				t.Fatal(err)
			}
			want[mid] = rc
		}
		mrows.Close()
		lines := 0
		for _, d := range docs {
			for _, l := range d.Lines {
				lines++
				rc, ok := want[l.MovementID]
				if !ok {
					t.Fatalf("line %s is not a movement of the document", l.MovementID)
				}
				if len(l.Flags) != 1 || l.Flags[0] != "reason:"+rc {
					t.Errorf("%s line flags %v want [reason:%s]", rc, l.Flags, rc)
				}
				if l.Reason != d.Kind {
					t.Errorf("%s line reason %q want the kind %q", rc, l.Reason, d.Kind)
				}
			}
		}
		if lines != 4 || len(want) != 4 {
			t.Errorf("lines %d / movements %d want 4 / 4", lines, len(want))
		}
		// A document that is not a stock-io one gets no reason flag.
		o := newGLOutlet(4)
		exec(`UPDATE outlets SET erp_slug='sio-gl-flag', erp_code='SIOGL' WHERE id=$1`, o)
		exec(`UPDATE product_variants SET erp_slug='sio-p1-m' WHERE product_id=$1 AND size='M'`, p1)
		gid, err := mkCount(o, "go_live")
		if err != nil {
			t.Fatal(err)
		}
		startCount(gid, o)
		if err := wr.CompleteStockCountBy(ctx, gid, o, mgrA, true, glItems(9)); err != nil {
			t.Fatalf("complete: %v", err)
		}
		open := build(`ref_id::text=$1 AND kind='opening'`, gid)
		if len(open) != 1 || len(open[0].Lines) != 1 {
			t.Fatalf("opening documents %d want 1 with 1 line", len(open))
		}
		for _, f := range open[0].Lines[0].Flags {
			if strings.HasPrefix(f, "reason:") {
				t.Errorf("opening line carries %q", f)
			}
		}
	})

	t.Run("product_delete_refused_with_stock_io_history", func(t *testing.T) {
		const p4 = "00000000-0000-4000-8d02-000000000004"
		exec(`INSERT INTO products(id,name) VALUES($1,'SIO history product')`, p4)
		exec(`INSERT INTO product_variants(product_id,size,price,sku) VALUES($1,'M',1000,'SIO-4M')`, p4)
		createDraft(outA, mgrA, ln(p4, "M", "in", "found", 1))
		if err := wr.DeleteProduct(ctx, p4); !write.IsProductHasHistory(err) {
			t.Fatalf("delete with a stock in/out line: %v want ErrProductHasHistory", err)
		}
		if n := num(`SELECT count(*) FROM products WHERE id=$1`, p4); n != 1 {
			t.Errorf("product gone (%d)", n)
		}
		// Without any history the same delete goes through.
		const p5 = "00000000-0000-4000-8d02-000000000005"
		exec(`INSERT INTO products(id,name) VALUES($1,'SIO plain product')`, p5)
		if err := wr.DeleteProduct(ctx, p5); err != nil {
			t.Errorf("delete without history: %v", err)
		}
	})

	// Phase 3: last-counted read per outlet and variant. Counts are removed again after each subtest.
	t.Run("last_counted", func(t *testing.T) {
		const lcName = "SIO lc"
		cleanup := func() { exec(`DELETE FROM stock_counts WHERE name=$1`, lcName) }
		defer cleanup()
		at := func(day int) time.Time { return time.Date(2026, 3, day, 10, 0, 0, 0, time.UTC) }
		mkCount := func(outlet, status, typ string, completed *time.Time) string {
			var id string
			if err := pool.QueryRow(ctx, `INSERT INTO stock_counts(name,status,type,outlet_id,completed_at) VALUES($1,$2,$3,$4,$5) RETURNING id`,
				lcName, status, typ, outlet, completed).Scan(&id); err != nil {
				t.Fatal(err)
			}
			return id
		}
		item := func(count, product, size string, actual *int) {
			exec(`INSERT INTO stock_count_items(stock_count_id,product_id,product_name,variant_size,frozen_qty,actual_qty) VALUES($1,$2,'SIO lc',$3,5,$4)`,
				count, product, size, actual)
		}
		qty := func(n int) *int { return &n }
		get := func(tok, outlet string) (int, string) {
			r := httptest.NewRequest(http.MethodGet, "/api/v1/inventory/last-counted", nil)
			if tok != "" {
				r.Header.Set("Authorization", "Bearer "+tok)
			}
			if outlet != "" {
				r.Header.Set("X-Outlet-Id", outlet)
			}
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r)
			return w.Code, w.Body.String()
		}
		rowsFor := func(tok, outlet string) map[string]time.Time {
			t.Helper()
			code, body := get(tok, outlet)
			if code != http.StatusOK {
				t.Fatalf("last-counted: %d %s", code, body)
			}
			var out api.LastCountedResponse
			if err := json.Unmarshal([]byte(body), &out); err != nil {
				t.Fatal(err)
			}
			m := map[string]time.Time{}
			for _, r := range out.Data {
				m[r.ProductId.String()+"/"+r.VariantSize] = r.LastCountedAt
			}
			return m
		}
		same := func(got time.Time, ok bool, want time.Time) bool { return ok && got.Equal(want) }

		t.Run("last_counted_latest_completed", func(t *testing.T) {
			defer cleanup()
			t1, t2 := at(1), at(5)
			// The later count goes in first, so the result proves max(), not insertion order.
			item(mkCount(outA, "completed", "regular", &t2), p1, "M", qty(4))
			item(mkCount(outA, "completed", "regular", &t1), p1, "M", qty(3))
			got, ok := rowsFor(tokMgrA, "")[p1+"/M"]
			if !same(got, ok, t2) {
				t.Errorf("lastCountedAt %v (present %v) want %v", got, ok, t2)
			}
		})

		t.Run("last_counted_skips_uncounted_and_open", func(t *testing.T) {
			defer cleanup()
			done := at(2)
			c := mkCount(outA, "completed", "regular", &done)
			item(c, p1, "M", qty(1))
			item(c, p2, "M", nil) // W: not counted
			item(mkCount(outA, "in_progress", "regular", nil), p3, "M", qty(1))
			item(mkCount(outA, "cancelled", "regular", &done), p3, "L", qty(1)) // X: only open / cancelled
			m := rowsFor(tokMgrA, "")
			if _, ok := m[p1+"/M"]; !ok {
				t.Errorf("counted item missing: %v", m)
			}
			for _, k := range []string{p2 + "/M", p3 + "/M", p3 + "/L"} {
				if _, ok := m[k]; ok {
					t.Errorf("%s must be absent: %v", k, m)
				}
			}
		})

		t.Run("last_counted_go_live_counts", func(t *testing.T) {
			defer cleanup()
			done := at(3)
			item(mkCount(outA, "completed", "go_live", &done), p2, "L", qty(7))
			got, ok := rowsFor(tokMgrA, "")[p2+"/L"]
			if !same(got, ok, done) {
				t.Errorf("go-live lastCountedAt %v (present %v) want %v", got, ok, done)
			}
		})

		t.Run("last_counted_other_outlet_ignored", func(t *testing.T) {
			defer cleanup()
			done := at(4)
			item(mkCount(outB, "completed", "regular", &done), p1, "L", qty(2))
			if m := rowsFor(tokMgrA, ""); func() bool { _, ok := m[p1+"/L"]; return ok }() {
				t.Errorf("outlet A sees outlet B's count: %v", m)
			}
			if _, ok := rowsFor(tokMgrB, "")[p1+"/L"]; !ok {
				t.Errorf("outlet B must see its own count")
			}
			if _, ok := rowsFor(tokAdmin, outB)[p1+"/L"]; !ok {
				t.Errorf("admin with X-Outlet-Id B must see B's count")
			}
		})

		t.Run("last_counted_null_completed_at_ignored", func(t *testing.T) {
			defer cleanup()
			done := at(2)
			item(mkCount(outA, "completed", "regular", nil), p2, "L", qty(5)) // legacy: completed, no timestamp
			item(mkCount(outA, "completed", "regular", &done), p1, "M", qty(1))
			m := rowsFor(tokMgrA, "") // rowsFor fails the test unless the endpoint answers 200
			if _, ok := m[p2+"/L"]; ok {
				t.Errorf("a count without completed_at must not count: %v", m)
			}
			if _, ok := m[p1+"/M"]; !ok {
				t.Errorf("the timestamped count is missing: %v", m)
			}
		})

		t.Run("last_counted_scope", func(t *testing.T) {
			if code, body := get(tokMgrA, outB); code != http.StatusForbidden {
				t.Errorf("restricted manager naming B: %d %s want 403", code, body)
			}
			code, body := get(tokAdmin, "")
			if code != http.StatusBadRequest || !strings.Contains(body, msgStockIONoOutlet) {
				t.Errorf("no outlet: %d %s want 400 %q", code, body, msgStockIONoOutlet)
			}
			if code, body := get("", ""); code != http.StatusUnauthorized {
				t.Errorf("unauthenticated: %d %s want 401", code, body)
			}
		})
	})

	// Phase 2 backdating: the date on create/update and the reads. Days are outlet-local (WIB here).
	{
		zone := bizday.Zone(str(`SELECT COALESCE(timezone,'') FROM outlets WHERE id=$1`, outA))
		day := func(n int) string { return time.Now().In(zone).AddDate(0, 0, n).Format("2006-01-02") }
		dated := func(date string) write.StockIOInput {
			return write.StockIOInput{Note: "bd", TransactionDate: date, Lines: []write.StockIOLineInput{ln(p1, "M", "in", "found", 1)}}
		}
		createOn := func(date string) (string, error) {
			var id string
			err := tx(func(x pgx.Tx) error {
				var e error
				id, e = wr.CreateStockIOTx(ctx, x, outA, mgrA, dated(date))
				return e
			})
			return id, err
		}
		// counts are removed again so later subtests see no floor
		insertCount := func(status string, at time.Time) {
			col := "completed_at"
			if status != "completed" {
				col = "started_at"
			}
			exec(`INSERT INTO stock_counts(name,status,outlet_id,`+col+`) VALUES('SIO bd',$1,$2,$3)`, status, outA, at)
		}
		clearCounts := func() { exec(`DELETE FROM stock_counts WHERE name='SIO bd'`) }
		noon := func(n int) time.Time {
			d := time.Now().In(zone).AddDate(0, 0, n)
			return time.Date(d.Year(), d.Month(), d.Day(), 12, 0, 0, 0, zone)
		}
		ddmm := func(n int) string { return time.Now().In(zone).AddDate(0, 0, n).Format("02/01/2006") }
		refused := func(date, want string) {
			t.Helper()
			_, err := createOn(date)
			if err == nil || err.Error() != want {
				t.Errorf("date %s: %v; want %q", date, err, want)
			} else if c, ok := apperr.CodeOf(err); !ok || c != apperr.Rejected {
				t.Errorf("date %s: code %q (%v); want rejected", date, c, ok)
			}
		}

		t.Run("backdate_default_today", func(t *testing.T) {
			id := createDraft(outA, mgrA, ln(p1, "M", "in", "found", 1))
			code, _, body := call(http.MethodGet, base+"/"+id, tokMgrA, "", nil)
			d := docOf(t, body)
			if code != http.StatusOK || d.TransactionDate != day(0) || d.Backdated {
				t.Errorf("default date: %d %q backdated=%v; want %q false", code, d.TransactionDate, d.Backdated, day(0))
			}
		})

		t.Run("backdate_create_window", func(t *testing.T) {
			id, err := createOn(day(-7))
			if err != nil {
				t.Fatalf("today-7: %v", err)
			}
			if got := str(`SELECT transaction_date::text FROM stock_io_documents WHERE id=$1`, id); got != day(-7) {
				t.Errorf("stored %q want %q", got, day(-7))
			}
			refused(day(-8), "tanggal transaksi paling lama 7 hari yang lalu")
			refused(day(1), "tanggal transaksi tidak boleh di masa depan")
			refused("07/12/2026", "format tanggal transaksi harus YYYY-MM-DD")
			// through the handler: a window violation is a 400 with the verbatim message
			code, _, body := call(http.MethodPost, base, tokMgrA, key(), dated(day(-8)))
			if code != http.StatusBadRequest || !strings.Contains(body, "tanggal transaksi paling lama 7 hari yang lalu") {
				t.Errorf("http window: %d %s want 400 with the window message", code, body)
			}
			code, _, body = call(http.MethodPost, base, tokMgrA, key(), dated(day(1)))
			if code != http.StatusBadRequest || !strings.Contains(body, "tanggal transaksi tidak boleh di masa depan") {
				t.Errorf("http future: %d %s want 400 with the future message", code, body)
			}
			code, _, body = call(http.MethodPost, base, tokMgrA, key(), dated(day(-2)))
			if code != http.StatusCreated || docOf(t, body).TransactionDate != day(-2) {
				t.Errorf("http in window: %d %s want 201 dated %s", code, body, day(-2))
			}
		})

		t.Run("backdate_floor_completed_count", func(t *testing.T) {
			defer clearCounts()
			insertCount("completed", noon(-3))
			refused(day(-3), "tanggal transaksi harus setelah stok opname terakhir outlet ini ("+ddmm(-3)+")")
			if _, err := createOn(day(-2)); err != nil {
				t.Errorf("day after the count: %v", err)
			}
			if _, err := createOn(day(0)); err != nil {
				t.Errorf("today is never floored: %v", err)
			}
			// another outlet's count is no floor for this one
			exec(`INSERT INTO stock_counts(name,status,outlet_id,completed_at) VALUES('SIO bd','completed',$1,$2)`, outB, noon(-1))
			if _, err := createOn(day(-2)); err != nil {
				t.Errorf("other outlet's count must not floor: %v", err)
			}
		})

		t.Run("backdate_floor_open_count", func(t *testing.T) {
			for _, st := range []string{"in_progress", "pending_approval"} {
				clearCounts()
				insertCount(st, noon(-4))
				refused(day(-4), "tanggal transaksi harus setelah stok opname terakhir outlet ini ("+ddmm(-4)+")")
				if _, err := createOn(day(-3)); err != nil {
					t.Errorf("%s: day after its start: %v", st, err)
				}
			}
			clearCounts()
			// planned and cancelled counts are no floor
			exec(`INSERT INTO stock_counts(name,status,outlet_id,started_at) VALUES('SIO bd','planned',$1,$2)`, outA, noon(-1))
			exec(`INSERT INTO stock_counts(name,status,outlet_id,started_at,completed_at) VALUES('SIO bd','cancelled',$1,$2,$2)`, outA, noon(-1))
			if _, err := createOn(day(-2)); err != nil {
				t.Errorf("planned/cancelled counts must not floor: %v", err)
			}
			clearCounts()
		})

		t.Run("backdate_update_rechecks", func(t *testing.T) {
			id, err := createOn(day(-2))
			if err != nil {
				t.Fatal(err)
			}
			upd := func(in write.StockIOInput) error {
				return tx(func(x pgx.Tx) error { return wr.UpdateStockIOTx(ctx, x, id, outA, mgrA, in) })
			}
			err = upd(dated(day(-9)))
			if err == nil || err.Error() != "tanggal transaksi paling lama 7 hari yang lalu" {
				t.Fatalf("update to today-9: %v", err)
			}
			if got := str(`SELECT transaction_date::text FROM stock_io_documents WHERE id=$1`, id); got != day(-2) {
				t.Errorf("draft changed to %q after a refused update", got)
			}
			if err := upd(dated(day(-5))); err != nil {
				t.Fatalf("update to today-5: %v", err)
			}
			if got := str(`SELECT transaction_date::text FROM stock_io_documents WHERE id=$1`, id); got != day(-5) {
				t.Errorf("stored %q want %q", got, day(-5))
			}
			if err := upd(dated("")); err != nil {
				t.Fatalf("update without a date: %v", err)
			}
			if got := str(`SELECT transaction_date::text FROM stock_io_documents WHERE id=$1`, id); got != day(-5) {
				t.Errorf("omitted date changed the stored one to %q", got)
			}
		})

		t.Run("backdate_summary_list", func(t *testing.T) {
			id, err := createOn(day(-1))
			if err != nil {
				t.Fatal(err)
			}
			code, _, body := call(http.MethodGet, base+"?status=draft&limit=200", tokMgrA, "", nil)
			var env api.StockIoListResponse
			if err := json.Unmarshal([]byte(body), &env); err != nil || code != http.StatusOK {
				t.Fatalf("list: %d %v %s", code, err, body)
			}
			found := false
			for _, row := range env.Data {
				if row.TransactionDate == "" {
					t.Errorf("row %s has no transactionDate", row.Number)
				}
				if row.Id.String() == id {
					found = true
					if row.TransactionDate != day(-1) || row.Backdated {
						t.Errorf("row %q backdated=%v; want %q false (a draft is not yet backdated)", row.TransactionDate, row.Backdated, day(-1))
					}
				}
			}
			if !found {
				t.Errorf("document %s missing from the list", id)
			}
		})

		// ---- Task 3: submit / approve / post with the backdated rules ----
		clock := func(n int, at time.Time) time.Time {
			d := time.Now().In(zone).AddDate(0, 0, n)
			h, m, sec := at.In(zone).Clock()
			return time.Date(d.Year(), d.Month(), d.Day(), h, m, sec, 0, zone)
		}
		draftOn := func(outlet, actor, date string, lines ...write.StockIOLineInput) string {
			t.Helper()
			var id string
			err := tx(func(x pgx.Tx) error {
				var e error
				id, e = wr.CreateStockIOTx(ctx, x, outlet, actor, write.StockIOInput{Note: "bd", TransactionDate: date, Lines: lines})
				return e
			})
			if err != nil {
				t.Fatalf("create draft dated %s: %v", date, err)
			}
			return id
		}
		stamp := func(col, id string) time.Time {
			t.Helper()
			var at time.Time
			if err := pool.QueryRow(ctx, `SELECT `+col+` FROM stock_io_documents WHERE id=$1`, id).Scan(&at); err != nil {
				t.Fatal(err)
			}
			return at
		}
		backdatedOf := func(id string) bool {
			t.Helper()
			var b bool
			if err := pool.QueryRow(ctx, `SELECT backdated FROM stock_io_documents WHERE id=$1`, id).Scan(&b); err != nil {
				t.Fatal(err)
			}
			return b
		}
		minOccurred := func(id string) time.Time {
			t.Helper()
			var at time.Time
			if err := pool.QueryRow(ctx, `SELECT min(occurred_at) FROM stock_movements WHERE ref_id::text=$1`, id).Scan(&at); err != nil {
				t.Fatal(err)
			}
			return at
		}
		noRows := func(id string) {
			t.Helper()
			if n := docMovN(id); n != 0 {
				t.Errorf("%d ledger rows for %s want 0", n, id)
			}
			if n := num(`SELECT count(*) FROM erp_outbox WHERE ref_type='stock_io' AND ref_id::text=$1`, id); n != 0 {
				t.Errorf("%d outbox rows for %s want 0", n, id)
			}
		}
		codeIs := func(err error, want apperr.Code) {
			t.Helper()
			if c, ok := apperr.CodeOf(err); !ok || c != want {
				t.Errorf("code %q (%v) for %v; want %q", c, ok, err, want)
			}
		}

		t.Run("backdate_needs_approval_setting_off", func(t *testing.T) {
			defer clearCounts()
			setApproval(false)
			exec(`UPDATE outlets SET erp_slug='sio-a', erp_code='SIOA' WHERE id=$1`, outA)
			exec(`UPDATE product_variants SET erp_slug='sio-p2-l' WHERE product_id=$1 AND size='L'`, p2)
			id := draftOn(outA, mgrA, day(-2), ln(p2, "L", "in", "factory_delivery", 4))
			if err := submit(id, outA, mgrA); err != nil {
				t.Fatalf("submit: %v", err)
			}
			if st := statusOf(id); st != "pending_approval" || !backdatedOf(id) {
				t.Fatalf("status %q backdated=%v; want pending_approval true", st, backdatedOf(id))
			}
			noRows(id)
			if err := approve(id, mgrA2); err != nil {
				t.Fatalf("approve: %v", err)
			}
			if st := statusOf(id); st != "posted" {
				t.Fatalf("status %q", st)
			}
			want := clock(-2, stamp("submitted_at", id))
			if n := docMovN(id); n == 0 {
				t.Fatal("no movements")
			}
			if n := num(`SELECT count(*) FROM stock_movements WHERE ref_id::text=$1 AND occurred_at<>$2`, id, want); n != 0 {
				t.Errorf("%d movements with an occurred_at other than %s", n, want)
			}
			if n := num(`SELECT count(*) FROM stock_movements WHERE ref_id::text=$1 AND (recorded_at AT TIME ZONE 'Asia/Jakarta')::date::text<>$2`, id, day(0)); n != 0 {
				t.Errorf("%d movements not recorded today", n)
			}
			rows, err := pool.Query(ctx, `SELECT id::text, document_id::text, kind, location_type, location_id::text, ref_type, ref_id::text,
			    coalesce(ref_number,''), part, part_count, created_at FROM erp_outbox WHERE ref_type='stock_io' AND ref_id::text=$1`, id)
			if err != nil {
				t.Fatal(err)
			}
			var hds []erp.OutboxHeader
			for rows.Next() {
				var hd erp.OutboxHeader
				if err := rows.Scan(&hd.ID, &hd.DocumentID, &hd.Kind, &hd.LocationType, &hd.LocationID, &hd.RefType, &hd.RefID, &hd.RefNumber, &hd.Part, &hd.PartCount, &hd.CreatedAt); err != nil {
					t.Fatal(err)
				}
				hds = append(hds, hd)
			}
			rows.Close()
			if len(hds) != 1 {
				t.Fatalf("outbox headers %d want 1", len(hds))
			}
			in, err := erp.LoadBuildInput(ctx, pool, hds[0], "mandalika")
			if err != nil {
				t.Fatal(err)
			}
			doc, hold, err := erp.BuildDocument(in)
			if err != nil || hold != "" {
				t.Fatalf("BuildDocument: hold=%q err=%v", hold, err)
			}
			if wantERP := want.UTC().Format(time.RFC3339); doc.OccurredAt != wantERP {
				t.Errorf("ERP occurred_at %q want %q", doc.OccurredAt, wantERP)
			}
		})

		t.Run("not_backdated_unchanged", func(t *testing.T) {
			setApproval(false)
			id := draftOn(outA, mgrA, day(0), ln(p1, "M", "in", "factory_delivery", 2))
			if err := submit(id, outA, mgrA); err != nil {
				t.Fatalf("submit: %v", err)
			}
			if st := statusOf(id); st != "posted" || backdatedOf(id) {
				t.Fatalf("status %q backdated=%v; want posted false", st, backdatedOf(id))
			}
			if at, sub := minOccurred(id), stamp("submitted_at", id); at.Sub(sub).Abs() > 5*time.Second {
				t.Errorf("occurred_at %s not within 5s of submitted_at %s", at, sub)
			}
			setApproval(true)
			defer setApproval(false)
			id = draftOn(outA, mgrA, day(0), ln(p1, "M", "out", "damaged", 1))
			if err := submit(id, outA, mgrA); err != nil {
				t.Fatal(err)
			}
			if st := statusOf(id); st != "pending_approval" || backdatedOf(id) {
				t.Fatalf("status %q backdated=%v; want pending_approval false", st, backdatedOf(id))
			}
			if err := approve(id, mgrA2); err != nil {
				t.Fatal(err)
			}
			if at, dec := minOccurred(id), stamp("decided_at", id); at.Sub(dec).Abs() > 5*time.Second {
				t.Errorf("occurred_at %s not within 5s of decided_at %s", at, dec)
			}
		})

		t.Run("backdate_aged_draft_refused", func(t *testing.T) {
			setApproval(false)
			id := draftOn(outA, mgrA, day(-5), ln(p1, "M", "in", "found", 1))
			exec(`UPDATE stock_io_documents SET transaction_date=$2::date WHERE id=$1`, id, day(-8))
			err := submit(id, outA, mgrA)
			if err == nil || err.Error() != "tanggal transaksi paling lama 7 hari yang lalu" {
				t.Fatalf("submit aged draft: %v", err)
			}
			codeIs(err, apperr.Rejected)
			if st := statusOf(id); st != "draft" || backdatedOf(id) {
				t.Errorf("status %q backdated=%v; want an untouched draft", st, backdatedOf(id))
			}
			if n := num(`SELECT count(*) FROM stock_io_documents WHERE id=$1 AND submitted_at IS NULL AND submitted_by IS NULL`, id); n != 1 {
				t.Errorf("draft was stamped as submitted")
			}
			noRows(id)
		})

		t.Run("backdate_approve_rechecks_floor", func(t *testing.T) {
			defer clearCounts()
			setApproval(false)
			id := draftOn(outA, mgrA, day(-3), ln(p1, "M", "in", "found", 1))
			if err := submit(id, outA, mgrA); err != nil {
				t.Fatalf("submit: %v", err)
			}
			insertCount("completed", noon(-2))
			err := approve(id, mgrA2)
			want := "tanggal transaksi harus setelah stok opname terakhir outlet ini (" + ddmm(-2) + ")"
			if err == nil || err.Error() != want {
				t.Fatalf("approve: %v; want %q", err, want)
			}
			codeIs(err, apperr.Conflict)
			if st := statusOf(id); st != "pending_approval" {
				t.Errorf("status %q want pending_approval", st)
			}
			noRows(id)
			if err := reject(id, mgrA2, "opname sudah selesai"); err != nil {
				t.Fatalf("reject: %v", err)
			}
			if st := statusOf(id); st != "rejected" {
				t.Errorf("status %q want rejected", st)
			}
		})

		t.Run("backdate_wita_outlet", func(t *testing.T) {
			setApproval(false)
			const outW = "00000000-0000-4000-8d00-0000000000a1"
			exec(`INSERT INTO outlets(id,name,timezone) VALUES($1,'SIO WITA','Asia/Makassar')`, outW)
			exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,'M',10)`, outW, p1)
			wita := bizday.Zone("Asia/Makassar")
			today := time.Now().In(wita).Format("2006-01-02")
			id := draftOn(outW, mgrA, today, ln(p1, "M", "in", "factory_delivery", 1))
			if err := submit(id, outW, mgrA); err != nil {
				t.Fatalf("submit: %v", err)
			}
			if st := statusOf(id); st != "posted" || backdatedOf(id) {
				t.Errorf("status %q backdated=%v; want posted false (today in WITA)", st, backdatedOf(id))
			}
			// yesterday in WITA is backdated and waits
			yest := time.Now().In(wita).AddDate(0, 0, -1).Format("2006-01-02")
			id = draftOn(outW, mgrA, yest, ln(p1, "M", "in", "factory_delivery", 1))
			if err := submit(id, outW, mgrA); err != nil {
				t.Fatal(err)
			}
			if st := statusOf(id); st != "pending_approval" || !backdatedOf(id) {
				t.Errorf("status %q backdated=%v; want pending_approval true", st, backdatedOf(id))
			}
		})
	}
}
