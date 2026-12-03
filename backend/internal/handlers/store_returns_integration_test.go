package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/mandalika/pos-backend/internal/apperr"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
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
	_, _, _, _, _, _ = tokAdmin, tokAdmin2, tokMgrAll, tokMgrA, tokMgrB, tokClerk
	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}))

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
}
