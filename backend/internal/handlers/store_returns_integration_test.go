package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/mandalika/pos-backend/internal/apperr"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/coverage"
	"github.com/mandalika/pos-backend/internal/integration/erp"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/service"
	syncpkg "github.com/mandalika/pos-backend/internal/sync"
	"github.com/mandalika/pos-backend/internal/write"
)

// Retur ke Gudang (store-to-warehouse returns). Driven through the real handlers, checked with
// plain SQL. Opt-in fresh synthetic cluster (port 26493). Later tasks add routes and subtests here.
//
// Shared-database rule for every subtest: the subtests share one database. A subtest that asserts
// stock figures first sets its own keys with setStock, or uses products of its own; it never relies
// on a figure left by an earlier subtest. Any change to a user or to app_settings is restored in
// t.Cleanup.
func TestStoreReturnsPostgres(t *testing.T) {
	pool, ctx := gatePool(t, "SR", 26493)
	const (
		outA   = "00000000-0000-4000-8e00-000000000001"
		outB   = "00000000-0000-4000-8e00-000000000002"
		whW    = "00000000-0000-4000-8e00-000000000003"
		adminU = "00000000-0000-4000-8e00-000000000011"
		admin2 = "00000000-0000-4000-8e00-000000000012"
		mgrAll = "00000000-0000-4000-8e00-000000000013"
		mgrA   = "00000000-0000-4000-8e00-000000000014"
		mgrB   = "00000000-0000-4000-8e00-000000000015"
		clerkA = "00000000-0000-4000-8e00-000000000016"
		p1     = "00000000-0000-4000-8e02-000000000001"
		p2     = "00000000-0000-4000-8e02-000000000002"
	)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("exec %q: %v", sql, err)
		}
	}
	for _, o := range []struct{ id, name string }{{outA, "SR A"}, {outB, "SR B"}} {
		exec(`INSERT INTO outlets(id,name) VALUES($1,$2)`, o.id, o.name)
	}
	exec(`INSERT INTO warehouses(id,name) VALUES($1,'SR gudang')`, whW)
	for _, u := range []struct {
		id, role, outlet string
		all              bool
	}{
		{adminU, "admin", "", false}, {admin2, "admin", "", false}, {mgrAll, "manager", "", true},
		{mgrA, "manager", outA, false}, {mgrB, "manager", outB, false}, {clerkA, "cashier", outA, false},
	} {
		exec(`INSERT INTO users(id,email,password_hash,display_name,role,outlet_id,all_outlets) VALUES($1,$2,'x',$3,$4,NULLIF($5,'')::uuid,$6)`,
			u.id, u.id+"@example.invalid", "SR "+u.role+" "+u.id[len(u.id)-2:], u.role, u.outlet, u.all)
	}
	exec(`INSERT INTO user_outlets(user_id,outlet_id) VALUES($1,$2)`, mgrA, outA)
	exec(`INSERT INTO user_outlets(user_id,outlet_id) VALUES($1,$2)`, mgrB, outB)
	exec(`INSERT INTO user_permissions(user_id,permission) VALUES($1,'request_stock')`, clerkA)
	exec(`UPDATE app_settings SET receive_approver_roles='{manager}' WHERE id=1`)
	for i, p := range []string{p1, p2} {
		exec(`INSERT INTO products(id,name) VALUES($1,$2)`, p, "SR product "+string(rune('1'+i)))
		for _, sz := range []string{"M", "L"} {
			exec(`INSERT INTO product_variants(product_id,size,price,sku) VALUES($1,$2,1000,$3)`, p, sz, "SR-"+string(rune('1'+i))+sz)
			exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,$3,10)`, outA, p, sz)
			exec(`INSERT INTO warehouse_variant_stock(warehouse_id,product_id,variant_size,stock) VALUES($1,$2,$3,0)`, whW, p, sz)
		}
	}
	// setStock upserts one stock row of an outlet ("outlet") or a warehouse ("warehouse").
	setStock := func(loc, id, pid, size string, qty int) {
		t.Helper()
		if loc == "warehouse" {
			exec(`INSERT INTO warehouse_variant_stock(warehouse_id,product_id,variant_size,stock) VALUES($1,$2,$3,$4)
				ON CONFLICT (warehouse_id,product_id,variant_size) DO UPDATE SET stock=EXCLUDED.stock`, id, pid, size, qty)
			return
		}
		exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,$3,$4)
			ON CONFLICT (outlet_id,product_id,variant_size) DO UPDATE SET stock=EXCLUDED.stock`, id, pid, size, qty)
	}
	_ = setStock

	rd, wr, svc := read.New(pool), write.New(pool), service.NewOrderService(pool)
	h := New(rd, nil, auth.NewStore(pool), wr, svc, syncpkg.New(pool, rd, svc, wr), nil)
	_ = h
	secret := []byte("SR-SYNTHETIC-TEST-KEY")
	issue := func(user, role, outlet string, perms ...string) string {
		tok, err := auth.IssueAccess(secret, time.Hour, user, role, outlet, perms)
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}
	// Tokens and the router are shared by the subtests later tasks add (routes of Tasks 3-7).
	inv := []string{"manage_inventory"}
	tokAdmin, tokAdmin2 := issue(adminU, "admin", ""), issue(admin2, "admin", "")
	tokMgrAll := issue(mgrAll, "manager", "", inv...)
	tokMgrA, tokMgrB := issue(mgrA, "manager", outA, inv...), issue(mgrB, "manager", outB, inv...)
	tokClerk := issue(clerkA, "cashier", outA, "request_stock")
	reqStock := []string{"manage_inventory", "request_stock"}
	tokMgrAReq, tokMgrBReq := issue(mgrA, "manager", outA, reqStock...), issue(mgrB, "manager", outB, reqStock...)
	_, _, _, _, _, _ = tokAdmin, tokAdmin2, tokMgrAll, tokMgrA, tokMgrB, tokClerk
	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}))
	// The Retur routes as server.go groups them (R8): request_stock writes, manage_inventory decisions.
	router.Group(func(r chi.Router) {
		r.Use(mw.RequirePermission("request_stock"))
		r.Post("/inventory/store-returns", h.CreateStoreReturn)
		r.Put("/inventory/store-returns/{id}", h.UpdateStoreReturn)
		r.Post("/inventory/store-returns/{id}/submit", h.SubmitStoreReturn)
	})
	router.Group(func(r chi.Router) {
		r.Use(mw.RequirePermission("manage_inventory"))
		r.Post("/inventory/store-returns/{id}/approve", h.ApproveStoreReturn)
		r.Post("/inventory/store-returns/{id}/reject", h.RejectStoreReturn)
	})
	router.With(mw.RequirePermission("manage_inventory")).Post("/inventory/store-returns/{id}/check-in", h.CheckInStoreReturn)
	router.Post("/inventory/store-returns/{id}/cancel", h.CancelStoreReturn)
	router.Post("/inventory/store-returns/{id}/send", h.SendStoreReturn)
	router.Get("/inventory/store-returns", h.ListStoreReturns)
	router.Get("/inventory/store-returns/{id}", h.GetStoreReturn)
	router.Get("/inventory/approvals", h.ListInventoryApprovals)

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
	_, _, _ = num, str, call
	isCode := func(err error, want apperr.Code) bool {
		got, ok := apperr.CodeOf(err)
		return ok && got == want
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
		const doc = "00000000-0000-4000-8e03-000000000001"
		const tr = "00000000-0000-4000-8e03-000000000002"
		withDoc := `WITH d AS (INSERT INTO store_returns(id,number,outlet_id,warehouse_id,created_by) VALUES('` + doc + `','RT-T-1',$1,$2,$3) RETURNING id) `
		// line inserts one line (position 1) and returns the SQLSTATE; extra is appended columns/values.
		line := func(reason, note string, qty int, cols, vals string) string {
			return sqlState(withDoc+`INSERT INTO store_return_lines(return_id,position,product_id,variant_size,qty,reason_code,note`+cols+`)
				SELECT id,1,$4,'M',$5,$6,NULLIF($7,'')`+vals+` FROM d`, outA, whW, adminU, p1, qty, reason, note)
		}
		if got := line("damaged", "", 5, "", ""); got != "" {
			t.Fatalf("valid line rejected: %s", got)
		}
		if got := line("foo", "", 5, "", ""); got != "23514" {
			t.Errorf("reason foo: %q want 23514", got)
		}
		if got := line("other", " ", 5, "", ""); got != "23514" {
			t.Errorf("other with blank note: %q want 23514", got)
		}
		if got := line("other", "alasan", 5, "", ""); got != "" {
			t.Errorf("other with note: %q want ok", got)
		}
		if got := line("damaged", "", 5, ",good_qty,damaged_qty,missing_qty", ",3,1,0"); got != "23514" {
			t.Errorf("good+damaged+missing != qty: %q want 23514", got)
		}
		if got := line("damaged", "", 5, ",good_qty,damaged_qty,missing_qty", ",4,1,1"); got != "23514" {
			t.Errorf("good+damaged+missing > qty: %q want 23514", got)
		}
		if got := line("damaged", "", 5, ",good_qty,damaged_qty,missing_qty", ",3,1,1"); got != "" {
			t.Errorf("good+damaged+missing = qty: %q want ok", got)
		}
		if got := line("damaged", "", 5, ",good_qty", ",5"); got != "23514" {
			t.Errorf("only good_qty set: %q want 23514", got)
		}
		dup := withDoc + `INSERT INTO store_return_lines(return_id,position,product_id,variant_size,qty,reason_code)
			SELECT id,pos,$4,'M',1,'damaged' FROM d, (VALUES (1),(2)) v(pos)`
		if got := sqlState(dup, outA, whW, adminU, p1); got != "23505" {
			t.Errorf("two lines of one SKU: %q want 23505", got)
		}
		if got := sqlState(`INSERT INTO store_returns(number,outlet_id,warehouse_id,created_by,status) VALUES('RT-T-2',$1,$2,$3,'sent')`, outA, whW, adminU); got != "23514" {
			t.Errorf("sent without transfer: %q want 23514", got)
		}
		if got := sqlState(`INSERT INTO store_returns(number,outlet_id,warehouse_id,created_by,status,decision_note) VALUES('RT-T-3',$1,$2,$3,'rejected','  ')`, outA, whW, adminU); got != "23514" {
			t.Errorf("rejected with blank note: %q want 23514", got)
		}
		for _, action := range []string{"sent", "checked_in"} {
			if got := sqlState(`INSERT INTO inventory_doc_events(doc_type,doc_id,action) VALUES('store_return',$1,$2)`, doc, action); got != "" {
				t.Errorf("store_return/%s: %q want ok", action, got)
			}
		}
		if got := sqlState(`INSERT INTO inventory_doc_events(doc_type,doc_id,action) VALUES('store_return',$1,'shipped')`, doc); got != "23514" {
			t.Errorf("action shipped: %q want 23514", got)
		}
		_ = tr
	})

	// receive_split_parity pins the tablet receive (ReceiveTransfer) across the Tx split: stock,
	// received_* columns, TT number, ledger rows, outbox row, stock-seq bump, same-key replay and
	// competing receipts. It passes on the code before the split and must keep passing.
	t.Run("receive_split_parity", func(t *testing.T) {
		setStock("warehouse", whW, p1, "M", 10)
		setStock("warehouse", whW, p2, "L", 10)
		setStock("outlet", outA, p1, "M", 10)
		setStock("outlet", outA, p2, "L", 10)
		tid, err := wr.CreateTransfer(ctx, adminU, write.TransferCreate{
			Source: write.TransferLoc{Kind: "warehouse", ID: whW},
			Dest:   write.TransferLoc{Kind: "outlet", ID: outA},
			Items: []write.TransferItemInput{
				{ProductID: p1, VariantSize: "M", Qty: 4}, {ProductID: p2, VariantSize: "L", Qty: 3}},
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := wr.SendTransfer(ctx, tid); err != nil {
			t.Fatal(err)
		}
		seq := func() int {
			return num(`SELECT coalesce((SELECT seq FROM outlet_stock_seq WHERE outlet_id=$1),0)::int`, outA)
		}
		stock := func(pid, size string) int {
			return num(`SELECT stock FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2 AND variant_size=$3`, outA, pid, size)
		}
		movements := func() int {
			return num(`SELECT count(*)::int FROM stock_movements WHERE kind='transfer_in' AND ref_id=$1`, tid)
		}
		outbox := func() int {
			return num(`SELECT count(*)::int FROM erp_outbox WHERE doc_key=$1`, "transfer_in:"+tid)
		}
		seqBefore := seq()
		rcv := write.TransferReceive{
			Items: []write.TransferReceiveItem{
				{ProductID: p1, VariantSize: "M", ReceivedQty: 4}, {ProductID: p2, VariantSize: "L", ReceivedQty: 2}},
			DiscrepancyReason: "kurang 1",
		}
		if err := wr.ReceiveTransfer(ctx, tid, rcv, write.ReceiveMeta{ReceivedVia: "pos", IdempotencyKey: "k1"}); err != nil {
			t.Fatalf("receive: %v", err)
		}
		if g1, g2 := stock(p1, "M"), stock(p2, "L"); g1 != 14 || g2 != 12 {
			t.Errorf("outlet A stock = %d / %d, want 14 / 12", g1, g2)
		}
		for _, w := range []struct {
			pid, size    string
			recv, differ int
		}{{p1, "M", 4, 0}, {p2, "L", 2, -1}} {
			if got := num(`SELECT received_qty FROM transfer_items WHERE transfer_id=$1 AND product_id=$2 AND variant_size=$3`, tid, w.pid, w.size); got != w.recv {
				t.Errorf("%s received_qty = %d, want %d", w.size, got, w.recv)
			}
			if got := num(`SELECT difference FROM transfer_items WHERE transfer_id=$1 AND product_id=$2 AND variant_size=$3`, tid, w.pid, w.size); got != w.differ {
				t.Errorf("%s difference = %d, want %d", w.size, got, w.differ)
			}
		}
		if got := str(`SELECT status||'|'||received_via||'|'||received_idempotency_key FROM transfers WHERE id=$1`, tid); got != "completed|pos|k1" {
			t.Errorf("transfer row = %q", got)
		}
		tt := str(`SELECT coalesce(tanda_terima_no,'') FROM transfers WHERE id=$1`, tid)
		if !strings.HasPrefix(tt, "TT-") {
			t.Errorf("tanda_terima_no = %q, want TT-...", tt)
		}
		if got := movements(); got != 2 {
			t.Fatalf("transfer_in movements = %d, want 2", got)
		}
		if got := num(`SELECT count(*)::int FROM stock_movements WHERE kind='transfer_in' AND ref_id=$1 AND product_id=$2 AND 'variance'=ANY(flags) AND 'sent:3'=ANY(flags)`, tid, p2); got != 1 {
			t.Errorf("P2/L variance+sent:3 flagged movements = %d, want 1", got)
		}
		if got := outbox(); got != 1 {
			t.Errorf("erp_outbox rows = %d, want 1", got)
		}
		if got := seq(); got != seqBefore+1 {
			t.Errorf("outlet A stock seq = %d, want %d", got, seqBefore+1)
		}

		// A replay with the same key is a no-op: nothing is reassigned or re-recorded.
		seqAfter := seq()
		if err := wr.ReceiveTransfer(ctx, tid, rcv, write.ReceiveMeta{ReceivedVia: "pos", IdempotencyKey: "k1"}); err != nil {
			t.Fatalf("same-key replay: %v", err)
		}
		if got := str(`SELECT tanda_terima_no FROM transfers WHERE id=$1`, tid); got != tt {
			t.Errorf("replay changed TT %q -> %q", tt, got)
		}
		if seq() != seqAfter || movements() != 2 || outbox() != 1 || stock(p1, "M") != 14 {
			t.Errorf("replay changed seq/movements/outbox/stock")
		}
		// A different key, or no key, on a completed transfer is a competing receipt.
		if err := wr.ReceiveTransfer(ctx, tid, rcv, write.ReceiveMeta{ReceivedVia: "pos", IdempotencyKey: "k2"}); !isCode(err, apperr.CompetingReceipt) {
			t.Errorf("key k2: %v, want competing receipt", err)
		}
		if err := wr.ReceiveTransfer(ctx, tid, rcv, write.ReceiveMeta{ReceivedVia: "backoffice"}); !isCode(err, apperr.CompetingReceipt) {
			t.Errorf("no key: %v, want competing receipt", err)
		}
		if seq() != seqAfter || movements() != 2 || outbox() != 1 {
			t.Errorf("competing receipts changed seq/movements/outbox")
		}
	})
	// seedReturnTransfer makes an in_transit A -> W transfer and a Retur in `sent` straight in SQL
	// (the Retur writer is a later task). Number RT-SEED-0001 sits outside the doc_sequences range.
	seedReturnTransfer := func(retNo string) (transferID, returnID string) {
		t.Helper()
		setStock("outlet", outA, p1, "M", 10)
		setStock("warehouse", whW, p1, "M", 0)
		tid, err := wr.CreateTransfer(ctx, adminU, write.TransferCreate{
			Source: write.TransferLoc{Kind: "outlet", ID: outA},
			Dest:   write.TransferLoc{Kind: "warehouse", ID: whW},
			Items:  []write.TransferItemInput{{ProductID: p1, VariantSize: "M", Qty: 3}},
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := wr.SendTransfer(ctx, tid); err != nil {
			t.Fatal(err)
		}
		rid := str(`INSERT INTO store_returns(number,status,outlet_id,warehouse_id,created_by,transfer_id)
			VALUES($1,'sent',$2,$3,$4,$5) RETURNING id::text`, retNo, outA, whW, adminU, tid)
		return tid, rid
	}

	t.Run("generic_receive_cancel_refused", func(t *testing.T) {
		router.Post("/transfers/{id}/receive", h.ReceiveTransfer)
		router.Post("/transfers/{id}/cancel", h.CancelTransfer)
		tid, _ := seedReturnTransfer("RT-SEED-0001")
		const want = "Transfer ini bagian dari Retur RT-SEED-0001; pakai Retur ke Gudang."
		stockA := func() int {
			return num(`SELECT stock FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2 AND variant_size='M'`, outA, p1)
		}
		seq := func() int {
			return num(`SELECT coalesce((SELECT seq FROM outlet_stock_seq WHERE outlet_id=$1),0)::int`, outA)
		}
		moves := func() int { return num(`SELECT count(*)::int FROM stock_movements WHERE ref_id=$1`, tid) }
		stock0, seq0, mov0 := stockA(), seq(), moves()
		recvBody := map[string]any{"items": []map[string]any{{"productId": p1, "variantSize": "M", "receivedQty": 3}}}
		for _, c := range []struct{ name, path, key string }{
			{"receive", "/transfers/" + tid + "/receive", ""},
			{"cancel keyed", "/transfers/" + tid + "/cancel", "sr-cancel-1"},
			{"cancel unkeyed", "/transfers/" + tid + "/cancel", ""},
		} {
			var body any
			if strings.HasSuffix(c.path, "/receive") {
				body = recvBody
			}
			code, _, out := call("POST", c.path, tokAdmin, c.key, body)
			if code != http.StatusConflict || !strings.Contains(out, want) {
				t.Errorf("%s: %d %s, want 409 %q", c.name, code, out, want)
			}
		}
		err := wr.ReceiveTransfer(ctx, tid, write.TransferReceive{Items: []write.TransferReceiveItem{{ProductID: p1, VariantSize: "M", ReceivedQty: 3}}},
			write.ReceiveMeta{ReceivedVia: "pos", IdempotencyKey: "x"})
		if !isCode(err, apperr.Conflict) || err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("tablet receive: %v, want Conflict %q", err, want)
		}
		if got := str(`SELECT status FROM transfers WHERE id=$1`, tid); got != "in_transit" {
			t.Errorf("transfer status = %s, want in_transit", got)
		}
		if stockA() != stock0 || seq() != seq0 || moves() != mov0 {
			t.Errorf("refused calls changed stock/seq/movements")
		}

		// Regression: a plain transfer still receives and cancels.
		plain := func() string {
			id, err := wr.CreateTransfer(ctx, adminU, write.TransferCreate{
				Source: write.TransferLoc{Kind: "outlet", ID: outA},
				Dest:   write.TransferLoc{Kind: "warehouse", ID: whW},
				Items:  []write.TransferItemInput{{ProductID: p1, VariantSize: "M", Qty: 1}},
			})
			if err != nil {
				t.Fatal(err)
			}
			if err := wr.SendTransfer(ctx, id); err != nil {
				t.Fatal(err)
			}
			return id
		}
		pid := plain()
		if err := wr.ReceiveTransfer(ctx, pid, write.TransferReceive{Items: []write.TransferReceiveItem{{ProductID: p1, VariantSize: "M", ReceivedQty: 1}}},
			write.ReceiveMeta{ReceivedVia: "backoffice"}); err != nil {
			t.Errorf("plain receive: %v", err)
		}
		pid2 := plain()
		if err := wr.CancelTransfer(ctx, pid2); err != nil {
			t.Errorf("plain cancel: %v", err)
		}
	})

	t.Run("transfer_read_store_return", func(t *testing.T) {
		router.Get("/transfers/{id}", h.Transfer)
		tid, rid := seedReturnTransfer("RT-SEED-0002")
		code, _, out := call("GET", "/transfers/"+tid, tokAdmin, "", nil)
		if code != http.StatusOK {
			t.Fatalf("GET: %d %s", code, out)
		}
		var env struct {
			Data struct {
				StoreReturn *struct{ ID, Number, Status string } `json:"storeReturn"`
			} `json:"data"`
		}
		if err := json.Unmarshal([]byte(out), &env); err != nil {
			t.Fatal(err)
		}
		if sr := env.Data.StoreReturn; sr == nil || sr.ID != rid || sr.Number != "RT-SEED-0002" || sr.Status != "sent" {
			t.Errorf("storeReturn = %+v, want {%s RT-SEED-0002 sent}", sr, rid)
		}
		plainID, err := wr.CreateTransfer(ctx, adminU, write.TransferCreate{
			Source: write.TransferLoc{Kind: "outlet", ID: outA},
			Dest:   write.TransferLoc{Kind: "warehouse", ID: whW},
			Items:  []write.TransferItemInput{{ProductID: p1, VariantSize: "M", Qty: 1}},
		})
		if err != nil {
			t.Fatal(err)
		}
		_, _, out = call("GET", "/transfers/"+plainID, tokAdmin, "", nil)
		if strings.Contains(out, "storeReturn") {
			t.Errorf("plain transfer JSON has storeReturn: %s", out)
		}
	})

	// ── Task 4: draft, submit, approve, reject, pre-send cancel (HTTP through the real middleware) ──
	srPost := func(path, token, key string, body any) (int, string) {
		code, _, out := call("POST", path, token, key, body)
		return code, out
	}
	type srEnv struct {
		Data struct {
			ID, Number, Status string
			Lines              []struct {
				Position int
				Qty      int
			}
			Events []struct{ Action string }
		} `json:"data"`
	}
	srDecode := func(out string) srEnv {
		t.Helper()
		var e srEnv
		if err := json.Unmarshal([]byte(out), &e); err != nil {
			t.Fatalf("decode %q: %v", out, err)
		}
		return e
	}
	srBody := func(lines ...map[string]any) map[string]any {
		return map[string]any{"warehouseId": whW, "note": "retur uji", "lines": lines}
	}
	srLineDamaged := map[string]any{"productId": p1, "variantSize": "M", "qty": 5, "reasonCode": "damaged"}
	srLineOther := map[string]any{"productId": p2, "variantSize": "L", "qty": 2, "reasonCode": "other", "note": "tidak laku"}
	srStatus := func(id string) string { return str(`SELECT status FROM store_returns WHERE id=$1`, id) }
	srCreate := func(token, key string) string {
		t.Helper()
		code, out := srPost("/inventory/store-returns", token, key, srBody(srLineDamaged))
		if code != http.StatusCreated {
			t.Fatalf("create: %d %s", code, out)
		}
		return srDecode(out).Data.ID
	}
	srSubmit := func(token, key, id string) {
		t.Helper()
		if code, out := srPost("/inventory/store-returns/"+id+"/submit", token, key, nil); code != http.StatusOK {
			t.Fatalf("submit: %d %s", code, out)
		}
	}

	t.Run("draft_create_numbered", func(t *testing.T) {
		wantNo := regexp.MustCompile(`^RT-` + strconv.Itoa(time.Now().Year()) + `-\d{5}$`)
		code, out := srPost("/inventory/store-returns", tokClerk, "sr-create-1", srBody(srLineDamaged, srLineOther))
		if code != http.StatusCreated {
			t.Fatalf("create: %d %s", code, out)
		}
		e := srDecode(out)
		if !wantNo.MatchString(e.Data.Number) || !strings.HasSuffix(e.Data.Number, "00001") {
			t.Errorf("number = %q, want RT-<year>-00001", e.Data.Number)
		}
		if e.Data.Status != "draft" || len(e.Data.Lines) != 2 || e.Data.Lines[0].Position != 1 || e.Data.Lines[1].Position != 2 {
			t.Errorf("draft = %+v", e.Data)
		}
		if len(e.Data.Events) != 1 || e.Data.Events[0].Action != "created" {
			t.Errorf("events = %+v, want [created]", e.Data.Events)
		}
		code, out2 := srPost("/inventory/store-returns", tokClerk, "sr-create-1", srBody(srLineDamaged, srLineOther))
		if code != http.StatusCreated || srDecode(out2).Data.ID != e.Data.ID {
			t.Errorf("replay: %d %s, want 201 with id %s", code, out2, e.Data.ID)
		}
		if got := num(`SELECT count(*)::int FROM store_returns WHERE number=$1`, e.Data.Number); got != 1 {
			t.Errorf("rows with number = %d, want 1", got)
		}
		if got := num(`SELECT count(*)::int FROM store_returns WHERE created_by=$1`, clerkA); got != 1 {
			t.Errorf("clerk's store_returns rows = %d, want 1 (replay made a second)", got)
		}
		if code, out := srPost("/inventory/store-returns", tokClerk, "", srBody(srLineDamaged)); code != http.StatusBadRequest {
			t.Errorf("no key: %d %s, want 400", code, out)
		}
	})

	t.Run("draft_update_submit", func(t *testing.T) {
		id := srCreate(tokClerk, "sr-upd-create")
		put := func(token, key string, body any) (int, string) {
			code, _, out := call("PUT", "/inventory/store-returns/"+id, token, key, body)
			return code, out
		}
		repl := srBody(map[string]any{"productId": p1, "variantSize": "L", "qty": 3, "reasonCode": "wrong_item"})
		code, out := put(tokClerk, "sr-upd-1", repl)
		if code != http.StatusOK {
			t.Fatalf("update: %d %s", code, out)
		}
		e := srDecode(out)
		if len(e.Data.Lines) != 1 || e.Data.Lines[0].Qty != 3 {
			t.Errorf("lines after update = %+v", e.Data.Lines)
		}
		if code, out := put(tokMgrBReq, "sr-upd-2", repl); code != http.StatusNotFound {
			t.Errorf("other outlet update: %d %s, want 404", code, out)
		}
		srSubmit(tokClerk, "sr-upd-submit", id)
		if got := srStatus(id); got != "submitted" {
			t.Errorf("status = %s, want submitted", got)
		}
		if code, out := put(tokClerk, "sr-upd-3", repl); code != http.StatusConflict {
			t.Errorf("update after submit: %d %s, want 409", code, out)
		}
		if got := num(`SELECT count(*)::int FROM inventory_doc_events WHERE doc_type='store_return' AND doc_id=$1 AND action='updated'`, id); got != 1 {
			t.Errorf("updated events = %d, want 1", got)
		}
	})

	t.Run("approve_four_eyes_and_scope", func(t *testing.T) {
		r1 := srCreate(tokClerk, "sr-ap-create")
		srSubmit(tokClerk, "sr-ap-submit", r1)
		approve := func(token, key, id string) (int, string) {
			return srPost("/inventory/store-returns/"+id+"/approve", token, key, map[string]any{})
		}
		if code, out := approve(tokClerk, "sr-ap-1", r1); code != http.StatusForbidden {
			t.Errorf("clerk approving: %d %s, want 403", code, out)
		}
		code, out := approve(tokMgrB, "sr-ap-2", r1)
		if code != http.StatusForbidden || !strings.Contains(out, "tidak berwenang") {
			t.Errorf("mgrB approving: %d %s, want 403 tidak berwenang", code, out)
		}
		if got := srStatus(r1); got != "submitted" {
			t.Errorf("status after refusals = %s, want submitted", got)
		}
		r2 := srCreate(tokMgrAReq, "sr-ap-create2")
		srSubmit(tokMgrAReq, "sr-ap-submit2", r2)
		code, out = approve(tokMgrA, "sr-ap-3", r2)
		if code != http.StatusConflict || !strings.Contains(out, write.ErrApprovalSelf.Error()) {
			t.Errorf("self approval: %d %s, want 409 %q", code, out, write.ErrApprovalSelf.Error())
		}
		if code, out := approve(tokMgrA, "sr-ap-4", r1); code != http.StatusOK {
			t.Fatalf("mgrA approving: %d %s", code, out)
		}
		if got := srStatus(r1); got != "approved" {
			t.Errorf("status = %s, want approved", got)
		}
		if got := str(`SELECT decided_by::text FROM store_returns WHERE id=$1`, r1); got != mgrA {
			t.Errorf("decided_by = %s, want %s", got, mgrA)
		}
	})

	t.Run("approve_ignores_setting", func(t *testing.T) {
		var was bool
		if err := pool.QueryRow(ctx, `SELECT inventory_approval_required FROM app_settings WHERE id=1`).Scan(&was); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { exec(`UPDATE app_settings SET inventory_approval_required=$1 WHERE id=1`, was) })
		exec(`UPDATE app_settings SET inventory_approval_required=false WHERE id=1`)
		setStock("outlet", outA, p1, "M", 10)
		seq := func() int {
			return num(`SELECT coalesce((SELECT seq FROM outlet_stock_seq WHERE outlet_id=$1),0)::int`, outA)
		}
		moves := func() int { return num(`SELECT count(*)::int FROM stock_movements WHERE location_id=$1`, outA) }
		seq0, mov0 := seq(), moves()
		id := srCreate(tokClerk, "sr-set-create")
		srSubmit(tokClerk, "sr-set-submit", id)
		if got := srStatus(id); got != "submitted" {
			t.Errorf("status with approval off = %s, want submitted", got)
		}
		if got := num(`SELECT stock FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2 AND variant_size='M'`, outA, p1); got != 10 {
			t.Errorf("A stock = %d, want 10", got)
		}
		if seq() != seq0 || moves() != mov0 {
			t.Errorf("submit changed seq or movements")
		}
		if code, out := srPost("/inventory/store-returns/"+id+"/approve", tokMgrA, "sr-set-approve", map[string]any{}); code != http.StatusOK {
			t.Errorf("approve: %d %s", code, out)
		}
	})

	t.Run("reject_needs_note", func(t *testing.T) {
		id := srCreate(tokClerk, "sr-rj-create")
		srSubmit(tokClerk, "sr-rj-submit", id)
		path := "/inventory/store-returns/" + id + "/reject"
		code, out := srPost(path, tokMgrA, "sr-rj-1", map[string]any{"note": "  "})
		if code != http.StatusBadRequest || !strings.Contains(out, "Catatan penolakan wajib diisi.") {
			t.Errorf("blank note: %d %s, want 400 Catatan penolakan wajib diisi.", code, out)
		}
		if got := srStatus(id); got != "submitted" {
			t.Errorf("status after blank note = %s, want submitted", got)
		}
		if code, out := srPost(path, tokMgrA, "sr-rj-2", map[string]any{"note": "stok gudang penuh"}); code != http.StatusOK {
			t.Fatalf("reject: %d %s", code, out)
		}
		if got := srStatus(id); got != "rejected" {
			t.Errorf("status = %s, want rejected", got)
		}
		if got := str(`SELECT decision_note FROM store_returns WHERE id=$1`, id); got != "stok gudang penuh" {
			t.Errorf("decision_note = %q", got)
		}
		if got := num(`SELECT count(*)::int FROM inventory_doc_events WHERE doc_type='store_return' AND doc_id=$1 AND action='rejected'`, id); got != 1 {
			t.Errorf("rejected events = %d, want 1", got)
		}
	})

	t.Run("cancel_pre_send", func(t *testing.T) {
		cancel := func(token, key, id string) int {
			code, _ := srPost("/inventory/store-returns/"+id+"/cancel", token, key, map[string]any{})
			return code
		}
		draft := srCreate(tokClerk, "sr-cn-create1")
		if code := cancel(tokClerk, "sr-cn-1", draft); code != http.StatusOK || srStatus(draft) != "cancelled" {
			t.Errorf("cancel draft: %d status %s", code, srStatus(draft))
		}
		if got := str(`SELECT cancelled_by::text FROM store_returns WHERE id=$1`, draft); got != clerkA {
			t.Errorf("cancelled_by = %s, want %s", got, clerkA)
		}
		appr := srCreate(tokClerk, "sr-cn-create2")
		srSubmit(tokClerk, "sr-cn-submit2", appr)
		if code, out := srPost("/inventory/store-returns/"+appr+"/approve", tokMgrA, "sr-cn-approve2", map[string]any{}); code != http.StatusOK {
			t.Fatalf("approve: %d %s", code, out)
		}
		if code := cancel(tokMgrA, "sr-cn-2", appr); code != http.StatusForbidden {
			t.Errorf("mgrA cancelling another's approved: %d, want 403", code)
		}
		if got := srStatus(appr); got != "approved" {
			t.Errorf("status after refused cancel = %s", got)
		}
		if code := cancel(tokClerk, "sr-cn-3", appr); code != http.StatusOK || srStatus(appr) != "cancelled" {
			t.Errorf("creator cancelling approved: %d status %s", code, srStatus(appr))
		}
	})

	t.Run("doc_events_trail", func(t *testing.T) {
		id := srCreate(tokClerk, "sr-ev-create")
		if code, _, out := call("PUT", "/inventory/store-returns/"+id, tokClerk, "sr-ev-update", srBody(srLineOther)); code != http.StatusOK {
			t.Fatalf("update: %d %s", code, out)
		}
		srSubmit(tokClerk, "sr-ev-submit", id)
		if code, out := srPost("/inventory/store-returns/"+id+"/approve", tokMgrA, "sr-ev-approve", map[string]any{}); code != http.StatusOK {
			t.Fatalf("approve: %d %s", code, out)
		}
		rows, err := pool.Query(ctx, `SELECT action FROM inventory_doc_events WHERE doc_type='store_return' AND doc_id=$1 ORDER BY id`, id)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var got []string
		for rows.Next() {
			var a string
			if err := rows.Scan(&a); err != nil {
				t.Fatal(err)
			}
			got = append(got, a)
		}
		if strings.Join(got, ",") != "created,updated,submitted,approved" {
			t.Errorf("actions = %v", got)
		}
	})

	// ── Task 5: send, and cancel after send ──
	const clerkB = "00000000-0000-4000-8e00-000000000017"
	exec(`INSERT INTO users(id,email,password_hash,display_name,role,outlet_id,all_outlets) VALUES($1,$2,'x','SR cashier B','cashier',$3,false)`,
		clerkB, clerkB+"@example.invalid", outB)
	exec(`INSERT INTO user_permissions(user_id,permission) VALUES($1,'request_stock')`, clerkB)
	tokClerkB := issue(clerkB, "cashier", outB, "request_stock")
	srApproved := func(prefix string, lines ...map[string]any) string {
		t.Helper()
		if len(lines) == 0 {
			lines = []map[string]any{srLineDamaged, srLineOther}
		}
		code, out := srPost("/inventory/store-returns", tokClerk, prefix+"-create", srBody(lines...))
		if code != http.StatusCreated {
			t.Fatalf("create: %d %s", code, out)
		}
		id := srDecode(out).Data.ID
		srSubmit(tokClerk, prefix+"-submit", id)
		if code, out := srPost("/inventory/store-returns/"+id+"/approve", tokMgrA, prefix+"-approve", map[string]any{}); code != http.StatusOK {
			t.Fatalf("approve: %d %s", code, out)
		}
		return id
	}
	srSend := func(token, key, id string) (int, string) {
		return srPost("/inventory/store-returns/"+id+"/send", token, key, nil)
	}
	srCancel := func(token, key, id string) (int, string) {
		return srPost("/inventory/store-returns/"+id+"/cancel", token, key, map[string]any{})
	}
	aStock := func(pid, size string) int {
		return num(`SELECT stock FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2 AND variant_size=$3`, outA, pid, size)
	}
	aSeq := func() int {
		return num(`SELECT coalesce((SELECT seq FROM outlet_stock_seq WHERE outlet_id=$1),0)::int`, outA)
	}
	resetA := func() {
		// Earlier subtests leave in-transit transfers to W; settle them so in-transit figures are this subtest's own.
		exec(`UPDATE transfers SET status='cancelled' WHERE dest_warehouse_id=$1 AND status='in_transit'`, whW)
		setStock("outlet", outA, p1, "M", 10)
		setStock("outlet", outA, p2, "L", 10)
		setStock("warehouse", whW, p1, "M", 0)
		setStock("warehouse", whW, p2, "L", 0)
	}
	transferOf := func(id string) string {
		return str(`SELECT coalesce(transfer_id::text,'') FROM store_returns WHERE id=$1`, id)
	}
	// moveRow reads one ledger row of a transfer: qty, qty_before, qty_after, ref_number.
	moveRow := func(kind, tid, pid, size string) [4]string {
		t.Helper()
		col := func(c string) string {
			return str(`SELECT coalesce(`+c+`::text,'') FROM stock_movements WHERE kind=$1 AND ref_id=$2 AND product_id=$3 AND variant_size=$4`, kind, tid, pid, size)
		}
		return [4]string{col("qty"), col("qty_before"), col("qty_after"), col("ref_number")}
	}

	t.Run("send_moves_once", func(t *testing.T) {
		resetA()
		exec(`UPDATE outlets SET erp_slug='sr-a', erp_code='SRA' WHERE id=$1`, outA)
		exec(`UPDATE product_variants SET erp_slug='sr-p1-m' WHERE product_id=$1 AND size='M'`, p1)
		exec(`UPDATE product_variants SET erp_slug='sr-p2-l' WHERE product_id=$1 AND size='L'`, p2)
		id := srApproved("sr-send")
		seq0 := aSeq()
		code, out := srSend(tokClerk, "sr-send-1", id)
		if code != http.StatusOK || srDecode(out).Data.Status != "sent" {
			t.Fatalf("send: %d %s", code, out)
		}
		tid := transferOf(id)
		if tid == "" {
			t.Fatal("transfer_id not set")
		}
		sj := str(`SELECT coalesce(surat_jalan_no,'') FROM transfers WHERE id=$1`, tid)
		if !strings.HasPrefix(sj, "SJ-") {
			t.Errorf("surat jalan = %q, want SJ-...", sj)
		}
		if got := str(`SELECT status FROM transfers WHERE id=$1`, tid); got != "in_transit" {
			t.Errorf("transfer status = %s", got)
		}
		if g1, g2 := aStock(p1, "M"), aStock(p2, "L"); g1 != 5 || g2 != 8 {
			t.Errorf("A stock = %d / %d, want 5 / 8", g1, g2)
		}
		m, err := rd.InTransit(ctx, "warehouse", whW)
		if err != nil || len(m) != 2 || m[[2]string{p1, "M"}] != 5 || m[[2]string{p2, "L"}] != 2 {
			t.Errorf("in transit = %v, %v, want P1/M 5 and P2/L 2", m, err)
		}
		if got := num(`SELECT coalesce(sum(stock),0)::int FROM warehouse_variant_stock WHERE warehouse_id=$1`, whW); got != 0 {
			t.Errorf("warehouse stock = %d, want unchanged 0", got)
		}
		if got := moveRow("transfer_out", tid, p1, "M"); got != [4]string{"-5", "10", "5", sj} {
			t.Errorf("P1/M ledger = %v", got)
		}
		if got := moveRow("transfer_out", tid, p2, "L"); got != [4]string{"-2", "10", "8", sj} {
			t.Errorf("P2/L ledger = %v", got)
		}
		if got := num(`SELECT count(*)::int FROM stock_movements WHERE ref_id=$1`, tid); got != 2 {
			t.Errorf("movements = %d, want 2", got)
		}
		if got := aSeq() - seq0; got != 1 {
			t.Errorf("A seq moved by %d, want exactly 1", got)
		}
		if got := num(`SELECT count(*)::int FROM inventory_doc_events WHERE doc_type='store_return' AND doc_id=$1 AND action='sent'`, id); got != 1 {
			t.Errorf("sent events = %d, want 1", got)
		}
		// The outlet leg is queued for the ERP and builds a document (no hold).
		if got := str(`SELECT location_type||'|'||ref_type||'|'||coalesce(ref_number,'')||'|'||status FROM erp_outbox WHERE doc_key=$1`, "transfer_out:"+tid); got != "outlet|transfer|"+sj+"|pending" {
			t.Errorf("outbox row = %q", got)
		}
		var hd erp.OutboxHeader
		if err := pool.QueryRow(ctx, `SELECT id::text, document_id::text, kind, location_type, location_id::text, ref_type, ref_id::text,
		    coalesce(ref_number,''), part, part_count, created_at FROM erp_outbox WHERE doc_key=$1`, "transfer_out:"+tid).Scan(
			&hd.ID, &hd.DocumentID, &hd.Kind, &hd.LocationType, &hd.LocationID, &hd.RefType, &hd.RefID, &hd.RefNumber, &hd.Part, &hd.PartCount, &hd.CreatedAt); err != nil {
			t.Fatal(err)
		}
		in, err := erp.LoadBuildInput(ctx, pool, hd, "mandalika")
		if err != nil {
			t.Fatal(err)
		}
		if _, hold, err := erp.BuildDocument(in); err != nil || hold != "" {
			t.Errorf("BuildDocument: hold=%q err=%v, want sendable", hold, err)
		}
		// A same-key replay is a no-op.
		if code, _ := srSend(tokClerk, "sr-send-1", id); code != http.StatusOK || aSeq()-seq0 != 1 || aStock(p1, "M") != 5 {
			t.Errorf("replay changed state (code %d)", code)
		}
	})

	t.Run("send_by_approver_and_refused", func(t *testing.T) {
		resetA()
		id := srApproved("sr-sa")
		if code, out := srSend(tokMgrB, "sr-sa-1", id); code != http.StatusForbidden {
			t.Errorf("mgrB send: %d %s, want 403", code, out)
		}
		if code, out := srSend(tokClerkB, "sr-sa-2", id); code != http.StatusForbidden {
			t.Errorf("cashier B send: %d %s, want 403", code, out)
		}
		if got := srStatus(id); got != "approved" {
			t.Errorf("status after refusals = %s", got)
		}
		sub := srCreate(tokClerk, "sr-sa-create2")
		srSubmit(tokClerk, "sr-sa-submit2", sub)
		if code, out := srSend(tokClerk, "sr-sa-3", sub); code != http.StatusConflict {
			t.Errorf("send submitted: %d %s, want 409", code, out)
		}
		if code, out := srSend(tokMgrA, "sr-sa-4", id); code != http.StatusOK {
			t.Fatalf("mgrA send: %d %s", code, out)
		}
		if got := srStatus(id); got != "sent" {
			t.Errorf("status = %s, want sent", got)
		}
	})

	t.Run("send_short_nothing_applied", func(t *testing.T) {
		resetA()
		id := srApproved("sr-sh",
			map[string]any{"productId": p1, "variantSize": "M", "qty": 2, "reasonCode": "damaged"},
			map[string]any{"productId": p2, "variantSize": "L", "qty": 9, "reasonCode": "damaged"})
		// Outlet stock falls after approval (a Stok Keluar of 3).
		setStock("outlet", outA, p2, "L", 7)
		transfers := func() int {
			return num(`SELECT count(*)::int FROM transfers WHERE source_outlet_id=$1 AND dest_warehouse_id=$2`, outA, whW)
		}
		movs := func() int { return num(`SELECT count(*)::int FROM stock_movements WHERE location_id=$1`, outA) }
		box := func() int { return num(`SELECT count(*)::int FROM erp_outbox`) }
		tr0, mv0, ob0, seq0 := transfers(), movs(), box(), aSeq()
		code, out := srSend(tokClerk, "sr-sh-1", id)
		const want = "Stok outlet tidak cukup untuk retur: SR product 2 L tinggal 7, diretur 9. Tidak ada stok yang dipindahkan."
		if code != http.StatusBadRequest || !strings.Contains(out, want) {
			t.Fatalf("send: %d %s, want 400 %q", code, out, want)
		}
		if transfers() != tr0 || movs() != mv0 || box() != ob0 || aSeq() != seq0 {
			t.Errorf("refused send left rows behind")
		}
		if got := transferOf(id); got != "" {
			t.Errorf("transfer_id = %q, want NULL", got)
		}
		if got := srStatus(id); got != "approved" {
			t.Errorf("status = %s, want approved", got)
		}
		if g1, g2 := aStock(p1, "M"), aStock(p2, "L"); g1 != 10 || g2 != 7 {
			t.Errorf("A stock = %d / %d, want 10 / 7", g1, g2)
		}
		if got := num(`SELECT count(*)::int FROM inventory_doc_events WHERE doc_type='store_return' AND doc_id=$1 AND action='sent'`, id); got != 0 {
			t.Errorf("sent events = %d, want 0", got)
		}
	})

	t.Run("cancel_after_send_restores", func(t *testing.T) {
		resetA()
		id := srApproved("sr-cs")
		if code, out := srSend(tokClerk, "sr-cs-send", id); code != http.StatusOK {
			t.Fatalf("send: %d %s", code, out)
		}
		tid := transferOf(id)
		seqSent := aSeq()
		if code, out := srCancel(tokClerk, "sr-cs-1", id); code != http.StatusForbidden {
			t.Errorf("creator (not approver) cancel: %d %s, want 403", code, out)
		}
		if got := srStatus(id); got != "sent" {
			t.Fatalf("status after refused cancel = %s", got)
		}
		code, out := srCancel(tokMgrA, "sr-cs-2", id)
		if code != http.StatusOK || srDecode(out).Data.Status != "cancelled" {
			t.Fatalf("approver cancel: %d %s (generic refusal must not apply via the Retur)", code, out)
		}
		if g1, g2 := aStock(p1, "M"), aStock(p2, "L"); g1 != 10 || g2 != 10 {
			t.Errorf("A stock = %d / %d, want 10 / 10", g1, g2)
		}
		if got := moveRow("transfer_cancel", tid, p1, "M"); got[0] != "5" || got[1] != "5" || got[2] != "10" {
			t.Errorf("P1/M cancel ledger = %v", got)
		}
		if got := moveRow("transfer_cancel", tid, p2, "L"); got[0] != "2" || got[1] != "8" || got[2] != "10" {
			t.Errorf("P2/L cancel ledger = %v", got)
		}
		if got := str(`SELECT status FROM transfers WHERE id=$1`, tid); got != "cancelled" {
			t.Errorf("transfer status = %s", got)
		}
		if m, err := rd.InTransit(ctx, "warehouse", whW); err != nil || len(m) != 0 {
			t.Errorf("in transit = %v, %v, want empty", m, err)
		}
		if got := aSeq() - seqSent; got != 1 {
			t.Errorf("cancel moved A seq by %d, want 1", got)
		}
		if got := num(`SELECT count(*)::int FROM (SELECT 1 FROM stock_movements WHERE ref_id=$1 GROUP BY product_id, variant_size HAVING sum(qty)<>0) x`, tid); got != 0 {
			t.Errorf("%d keys do not net to zero", got)
		}
		if got := str(`SELECT cancelled_by::text FROM store_returns WHERE id=$1`, id); got != mgrA {
			t.Errorf("cancelled_by = %s", got)
		}
		if got := num(`SELECT count(*)::int FROM inventory_doc_events WHERE doc_type='store_return' AND doc_id=$1 AND action='cancelled'`, id); got != 1 {
			t.Errorf("cancelled events = %d, want 1", got)
		}
	})

	t.Run("cancel_after_send_admin_without_outlet", func(t *testing.T) {
		resetA()
		id := srApproved("sr-ad")
		if code, out := srSend(tokAdmin, "sr-ad-send", id); code != http.StatusOK {
			t.Fatalf("admin send with no active outlet: %d %s", code, out)
		}
		if code, out := srCancel(tokAdmin, "sr-ad-cancel", id); code != http.StatusOK {
			t.Fatalf("admin cancel with no active outlet: %d %s", code, out)
		}
		if g1, g2 := aStock(p1, "M"), aStock(p2, "L"); g1 != 10 || g2 != 10 {
			t.Errorf("A stock = %d / %d, want 10 / 10", g1, g2)
		}
	})

	t.Run("cancel_sent_eligibility_before_state", func(t *testing.T) {
		resetA()
		sent := srApproved("sr-el1")
		if code, out := srSend(tokClerk, "sr-el1-send", sent); code != http.StatusOK {
			t.Fatalf("send: %d %s", code, out)
		}
		sub := srCreate(tokClerk, "sr-el2-create")
		srSubmit(tokClerk, "sr-el2-submit", sub)
		// A non-approver gets the same answer for a sent and a submitted Retur of another's.
		c1, o1 := srCancel(tokMgrB, "sr-el-1", sent)
		c2, o2 := srCancel(tokMgrB, "sr-el-2", sub)
		if c1 != http.StatusForbidden || c2 != http.StatusForbidden || o1 != o2 {
			t.Errorf("sent: %d %s / submitted: %d %s, want identical 403", c1, o1, c2, o2)
		}
	})

	t.Run("cancel_rollback_window", func(t *testing.T) {
		resetA()
		id := srApproved("sr-rw")
		if code, out := srSend(tokClerk, "sr-rw-send", id); code != http.StatusOK {
			t.Fatalf("send: %d %s", code, out)
		}
		tid := transferOf(id)
		exec(`UPDATE transfers SET status='completed' WHERE id=$1`, tid)
		mv0, seq0 := num(`SELECT count(*)::int FROM stock_movements WHERE ref_id=$1`, tid), aSeq()
		code, out := srCancel(tokMgrA, "sr-rw-1", id)
		const want = "Transfer retur ini sudah tidak dalam perjalanan (status 'completed'); periksa di Transfer."
		if code != http.StatusConflict || !strings.Contains(out, want) {
			t.Errorf("cancel: %d %s, want 409 %q", code, out, want)
		}
		if srStatus(id) != "sent" || num(`SELECT count(*)::int FROM stock_movements WHERE ref_id=$1`, tid) != mv0 || aSeq() != seq0 {
			t.Errorf("refused cancel changed state")
		}
	})

	t.Run("approve_refuses_submitter_by_column", func(t *testing.T) {
		// clerk creates, mgrA submits (request_stock + manage_inventory), then mgrA tries to approve.
		id := srCreate(tokClerk, "sr-fe-create")
		srSubmit(tokMgrAReq, "sr-fe-submit", id)
		// Remove the submit event so only store_returns.submitted_by can mark mgrA as having taken part.
		exec(`DELETE FROM inventory_doc_events WHERE doc_type='store_return' AND doc_id=$1 AND action='submitted'`, id)
		code, out := srPost("/inventory/store-returns/"+id+"/approve", tokMgrA, "sr-fe-1", map[string]any{})
		if code != http.StatusConflict || !strings.Contains(out, write.ErrApprovalSelf.Error()) {
			t.Errorf("submitter approving: %d %s, want 409 %q", code, out, write.ErrApprovalSelf.Error())
		}
		if got := srStatus(id); got != "submitted" {
			t.Errorf("status = %s, want submitted", got)
		}
	})

	t.Run("send_cancel_permission_gate", func(t *testing.T) {
		resetA()
		// Role-eligible by the approver rule and covering the outlet, but no manage_inventory in the token.
		tokMgrANoInv := issue(mgrA, "manager", outA)
		tokClerkNoReq := issue(clerkA, "cashier", outA)
		id := srApproved("sr-pg")
		if code, out := srSend(tokMgrANoInv, "sr-pg-1", id); code != http.StatusForbidden || !strings.Contains(out, "tidak berwenang") {
			t.Errorf("approver without manage_inventory send: %d %s, want 403", code, out)
		}
		if code, out := srSend(tokClerkNoReq, "sr-pg-2", id); code != http.StatusForbidden {
			t.Errorf("creator without request_stock send: %d %s, want 403", code, out)
		}
		if got := srStatus(id); got != "approved" {
			t.Fatalf("status after refusals = %s", got)
		}
		if code, out := srSend(tokClerk, "sr-pg-3", id); code != http.StatusOK {
			t.Fatalf("creator with request_stock send: %d %s", code, out)
		}
		if code, out := srCancel(tokMgrANoInv, "sr-pg-4", id); code != http.StatusForbidden {
			t.Errorf("approver without manage_inventory cancel-after-send: %d %s, want 403", code, out)
		}
		if got := srStatus(id); got != "sent" {
			t.Errorf("status after refused cancel = %s, want sent", got)
		}
		draft := srCreate(tokClerk, "sr-pg-create2")
		if code, out := srCancel(tokClerkNoReq, "sr-pg-5", draft); code != http.StatusForbidden {
			t.Errorf("creator without request_stock pre-send cancel: %d %s, want 403", code, out)
		}
		if got := srStatus(draft); got != "draft" {
			t.Errorf("draft status = %s", got)
		}
	})

	t.Run("send_failure_after_first_deduct_rolls_back", func(t *testing.T) {
		resetA()
		id := srApproved("sr-hf")
		// The pre-check passes (A holds 10 of each); the guarded deduct of line 2 (P2/L) then fails
		// after the transfer draft, the Retur row, the event and line 1's deduct have all run.
		exec(`CREATE FUNCTION sr_fail_p2l() RETURNS trigger LANGUAGE plpgsql AS $f$
			BEGIN
				IF NEW.product_id = '` + p2 + `' AND NEW.variant_size = 'L' AND NEW.stock < OLD.stock THEN
					RAISE EXCEPTION 'sr injected failure';
				END IF;
				RETURN NEW;
			END $f$`)
		exec(`CREATE TRIGGER sr_fail_p2l BEFORE UPDATE ON outlet_variant_stock FOR EACH ROW EXECUTE FUNCTION sr_fail_p2l()`)
		dropped := false
		drop := func() {
			if dropped {
				return
			}
			dropped = true
			exec(`DROP TRIGGER sr_fail_p2l ON outlet_variant_stock`)
			exec(`DROP FUNCTION sr_fail_p2l()`)
		}
		t.Cleanup(drop)
		transfers := func() int {
			return num(`SELECT count(*)::int FROM transfers WHERE source_outlet_id=$1 AND dest_warehouse_id=$2`, outA, whW)
		}
		movs := func() int { return num(`SELECT count(*)::int FROM stock_movements WHERE location_id=$1`, outA) }
		box := func() int { return num(`SELECT count(*)::int FROM erp_outbox`) }
		tr0, mv0, ob0, seq0 := transfers(), movs(), box(), aSeq()
		code, out := srSend(tokClerk, "sr-hf-1", id)
		if code == http.StatusOK {
			t.Fatalf("send succeeded despite the injected failure: %s", out)
		}
		drop()
		if transfers() != tr0 || movs() != mv0 || box() != ob0 || aSeq() != seq0 {
			t.Errorf("failed send left rows behind (transfers %d/%d, movements %d/%d, outbox %d/%d, seq %d/%d)",
				transfers(), tr0, movs(), mv0, box(), ob0, aSeq(), seq0)
		}
		if got := srStatus(id); got != "approved" || transferOf(id) != "" {
			t.Errorf("status = %s, transfer_id = %q, want approved and NULL", got, transferOf(id))
		}
		if g1, g2 := aStock(p1, "M"), aStock(p2, "L"); g1 != 10 || g2 != 10 {
			t.Errorf("A stock = %d / %d, want 10 / 10 (line 1 deduct must roll back)", g1, g2)
		}
		if got := num(`SELECT count(*)::int FROM inventory_doc_events WHERE doc_type='store_return' AND doc_id=$1 AND action='sent'`, id); got != 0 {
			t.Errorf("sent events = %d, want 0", got)
		}
		if m, err := rd.InTransit(ctx, "warehouse", whW); err != nil || len(m) != 0 {
			t.Errorf("in transit = %v, %v, want empty", m, err)
		}
	})
	// ── Task 6: warehouse check-in ──
	srCheckInSubtests(t, srCheckIn{
		pool: pool, ctx: ctx, outA: outA, whW: whW, adminU: adminU, admin2: admin2, mgrAll: mgrAll, mgrA: mgrA, p1: p1, p2: p2,
		tokAdmin: tokAdmin, tokAdmin2: tokAdmin2, tokMgrAll: tokMgrAll, tokMgrA: tokMgrA, tokClerk: tokClerk,
		tokMgrAllA: issue(mgrAll, "manager", outA, "manage_inventory", "request_stock"),
		exec:       exec, num: num, str: str, setStock: setStock, call: call, srApproved: srApproved, srSend: srSend,
		srStatus: srStatus, transferOf: transferOf, moveRow: moveRow, aStock: aStock, aSeq: aSeq, resetA: resetA,
	})
	// ── Task 7: lists, detail and the approval queue entry ──
	// A "Semua Outlet" manager carries its coverage in the token (the plain tokMgrAll above does not).
	tokMgrAllCov, err := auth.IssueAccessCov(secret, time.Hour, mgrAll, "manager", "", inv, 0, coverage.Coverage{All: true})
	if err != nil {
		t.Fatal(err)
	}
	srListSubtests(t, srLists{
		pool: pool, ctx: ctx, outA: outA, outB: outB, whW: whW, p1: p1, p2: p2,
		tokAdmin: tokAdmin, tokMgrAll: tokMgrAllCov, tokMgrA: tokMgrA, tokMgrB: tokMgrB, tokMgrBReq: tokMgrBReq, tokClerk: tokClerk,
		tokNoPerm: issue(clerkA, "cashier", outA),
		exec:      exec, str: str, call: call, srApproved: srApproved, srSend: srSend, resetA: resetA,
	})
}
