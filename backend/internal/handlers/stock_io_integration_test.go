package handlers

import (
	"errors"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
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
	_ = []string{issue(adminU, "admin", ""), issue(admin2, "admin", ""), issue(mgrA, "manager", outA, inv...),
		issue(mgrA2, "manager", outA, inv...), issue(mgrB, "manager", outB, inv...), issue(clerkA, "cashier", outA, inv...)}
	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}))
	_, _ = h, router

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
	})
}
