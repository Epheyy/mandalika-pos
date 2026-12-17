package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/coverage"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/rules"
	"github.com/mandalika/pos-backend/internal/service"
	syncpkg "github.com/mandalika/pos-backend/internal/sync"
	"github.com/mandalika/pos-backend/internal/write"
)

// Inventory controls S3: approval of manual adjustments and stock counts. Driven through the real
// handlers, checked with plain SQL. Opt-in fresh synthetic cluster (port 26472).
func TestInventoryApprovalPostgres(t *testing.T) {
	pool, ctx := gatePool(t, "AP", 26472)
	const (
		outA    = "00000000-0000-4000-8c00-000000000001"
		outB    = "00000000-0000-4000-8c00-000000000002"
		whW     = "00000000-0000-4000-8c00-000000000003"
		adminU  = "00000000-0000-4000-8c00-000000000011"
		admin2  = "00000000-0000-4000-8c00-000000000012"
		mgrA    = "00000000-0000-4000-8c00-000000000013"
		mgrA2   = "00000000-0000-4000-8c00-000000000014"
		mgrB    = "00000000-0000-4000-8c00-000000000015"
		clerkA  = "00000000-0000-4000-8c00-000000000016" // not an approver role, has a PIN
		product = "00000000-0000-4000-8c02-000000000001"
		pin     = "4321"
	)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("exec %q: %v", sql, err)
		}
	}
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
	hash, err := rules.HashPassword(pin)
	if err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO outlets(id,name) VALUES($1,'AP A'),($2,'AP B')`, outA, outB)
	exec(`INSERT INTO warehouses(id,name) VALUES($1,'AP W')`, whW)
	for _, u := range []struct{ id, role, outlet string }{
		{adminU, "admin", ""}, {admin2, "admin", ""}, {mgrA, "manager", outA}, {mgrA2, "manager", outA},
		{mgrB, "manager", outB}, {clerkA, "cashier", outA},
	} {
		exec(`INSERT INTO users(id,email,password_hash,display_name,role,outlet_id) VALUES($1,$2,'x',$3,$4,NULLIF($5,'')::uuid)`,
			u.id, u.id+"@example.invalid", "AP "+u.role+" "+u.id[len(u.id)-2:], u.role, u.outlet)
		exec(`UPDATE users SET receive_pin_hash=$2, receive_pin_set_at=now() WHERE id=$1`, u.id, hash)
	}
	exec(`UPDATE app_settings SET receive_approver_roles='{manager}' WHERE id=1`)
	exec(`INSERT INTO products(id,name) VALUES($1,'AP product')`, product)
	for _, sz := range []string{"M", "L", "S"} {
		exec(`INSERT INTO product_variants(product_id,size,price,sku) VALUES($1,$2,1000,$3)`, product, sz, "AP-"+sz)
		exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,$3,10)`, outA, product, sz)
		exec(`INSERT INTO warehouse_variant_stock(warehouse_id,product_id,variant_size,stock) VALUES($1,$2,$3,10)`, whW, product, sz)
	}
	stockA := func(sz string) int {
		return num(`SELECT stock FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2 AND variant_size=$3`, outA, product, sz)
	}
	stockW := func(sz string) int {
		return num(`SELECT stock FROM warehouse_variant_stock WHERE warehouse_id=$1 AND product_id=$2 AND variant_size=$3`, whW, product, sz)
	}
	setFlag := func(on bool) { exec(`UPDATE app_settings SET inventory_approval_required=$1 WHERE id=1`, on) }

	rd, wr, svc := read.New(pool), write.New(pool), service.NewOrderService(pool)
	h := New(rd, nil, auth.NewStore(pool), wr, svc, syncpkg.New(pool, rd, svc, wr), nil)
	secret := []byte("AP-SYNTHETIC-TEST-KEY")
	issue := func(user, role, outlet string, perms ...string) string {
		tok, err := auth.IssueAccess(secret, time.Hour, user, role, outlet, perms)
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}
	both := []string{"manage_inventory", "manage_stock_count"}
	tokAdmin := issue(adminU, "admin", "")
	tokMgrA, tokMgrA2 := issue(mgrA, "manager", outA, both...), issue(mgrA2, "manager", outA, both...)
	tokMgrB, tokClerk := issue(mgrB, "manager", outB, both...), issue(clerkA, "cashier", outA, both...)
	tokInvOnly, tokCountOnly := issue(mgrA2, "manager", outA, "manage_inventory"), issue(mgrA2, "manager", outA, "manage_stock_count")
	tokNone := issue(mgrA2, "manager", outA)

	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}))
	router.Post("/inventory/adjust", h.AdjustLocationStock)
	router.Get("/inventory/adjustment-requests", h.ListAdjustmentRequests)
	router.Post("/inventory/adjustment-requests", h.CreateAdjustmentRequest)
	router.Get("/inventory/adjustment-requests/{id}", h.GetAdjustmentRequest)
	router.Post("/inventory/adjustment-requests/{id}/approve", h.ApproveAdjustmentRequest)
	router.Post("/inventory/adjustment-requests/{id}/reject", h.RejectAdjustmentRequest)
	router.Post("/inventory/adjustment-requests/{id}/cancel", h.CancelAdjustmentRequest)
	router.Get("/inventory/approvals", h.ListInventoryApprovals)
	router.Get("/stock-counts", h.StockCounts)
	router.Get("/stock-counts/{id}", h.StockCount)
	router.Post("/stock-counts", h.CreateStockCount)
	router.Put("/stock-counts/{id}", h.UpdateStockCount)
	router.Post("/stock-counts/{id}/complete", h.CompleteStockCount)
	router.Post("/stock-counts/{id}/submit", h.SubmitStockCount)
	router.Post("/stock-counts/{id}/approve", h.ApproveStockCount)
	router.Post("/stock-counts/{id}/reject", h.RejectStockCount)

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
	keyN := 0
	nextKey := func() string { keyN++; return fmt.Sprintf("ap-key-%d", keyN) }
	dataID := func(body string) string {
		t.Helper()
		var o struct {
			Data struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		if err := json.Unmarshal([]byte(body), &o); err != nil || o.Data.ID == "" {
			t.Fatalf("no data.id in %s (%v)", body, err)
		}
		return o.Data.ID
	}
	mustCode := func(label string, want int, code int, body string) {
		t.Helper()
		if code != want {
			t.Fatalf("%s: status %d want %d: %s", label, code, want, body)
		}
	}
	reqBody := func(loc, id, size string, newQty int, reason, text string) map[string]any {
		return map[string]any{"locationType": loc, "locationId": id, "productId": product, "variantSize": size,
			"newQty": newQty, "reasonCode": reason, "reasonText": text}
	}
	newReq := func(token, loc, id, size string, newQty int) string {
		t.Helper()
		code, _, body := call("POST", "/inventory/adjustment-requests", token, nextKey(), reqBody(loc, id, size, newQty, "damaged", ""))
		mustCode("create request", 201, code, body)
		return dataID(body)
	}
	approve := func(token, id, key string) (int, http.Header, string) {
		return call("POST", "/inventory/adjustment-requests/"+id+"/approve", token, key, map[string]any{"note": "ok"})
	}
	status := func(table, id string) string { return str(`SELECT status FROM `+table+` WHERE id=$1`, id) }
	events := func(docType, id string) string {
		return str(`SELECT COALESCE(string_agg(action, ',' ORDER BY id), '') FROM inventory_doc_events WHERE doc_type=$1 AND doc_id=$2`, docType, id)
	}
	ledgerOK := func() {
		t.Helper()
		if n := num(`SELECT count(*) FROM stock_movements WHERE qty_after <> qty_before + qty`); n != 0 {
			t.Fatalf("ledger invariant broken on %d rows", n)
		}
	}

	t.Run("flag off: direct adjust and complete are unchanged", func(t *testing.T) {
		code, _, body := call("POST", "/inventory/adjust?kind=outlet&id="+outA, tokAdmin, nextKey(),
			map[string]any{"productId": product, "variantSize": "S", "newQty": 11, "reason": "baseline"})
		mustCode("direct adjust", 200, code, body)
		if stockA("S") != 11 {
			t.Fatalf("stock S=%d", stockA("S"))
		}
		exec(`UPDATE outlet_variant_stock SET stock=10 WHERE outlet_id=$1 AND variant_size='S'`, outA)
	})

	setFlag(true)
	t.Run("flag on: the direct adjust is refused with the approval_required code", func(t *testing.T) {
		for _, key := range []string{nextKey(), ""} {
			code, _, body := call("POST", "/inventory/adjust?kind=outlet&id="+outA, tokAdmin, key,
				map[string]any{"productId": product, "variantSize": "M", "newQty": 3, "reason": "x"})
			mustCode("direct adjust under flag", 409, code, body)
			var o struct {
				Error string `json:"error"`
				Data  struct {
					Code string `json:"code"`
				} `json:"data"`
			}
			if json.Unmarshal([]byte(body), &o) != nil || o.Data.Code != "approval_required" || o.Error == "" {
				t.Fatalf("body %s", body)
			}
		}
		if stockA("M") != 10 {
			t.Fatalf("stock moved: %d", stockA("M"))
		}
	})

	t.Run("every approval write needs an Idempotency-Key", func(t *testing.T) {
		id := newReq(tokMgrA, "outlet", outA, "S", 8)
		defer call("POST", "/inventory/adjustment-requests/"+id+"/cancel", tokMgrA, nextKey(), nil)
		for _, c := range []struct {
			path, tok string
			body      any
		}{
			{"/inventory/adjustment-requests", tokMgrA, reqBody("outlet", outA, "L", 5, "damaged", "")},
			{"/inventory/adjustment-requests/" + id + "/approve", tokAdmin, map[string]any{"note": "ok"}},
			{"/inventory/adjustment-requests/" + id + "/reject", tokAdmin, map[string]any{"note": "no"}},
			{"/inventory/adjustment-requests/" + id + "/cancel", tokMgrA, map[string]any{}},
			{"/stock-counts/" + id + "/submit", tokMgrA, map[string]any{"reasonCode": "damaged"}},
			{"/stock-counts/" + id + "/approve", tokAdmin, map[string]any{"note": "ok"}},
			{"/stock-counts/" + id + "/reject", tokAdmin, map[string]any{"note": "no"}},
		} {
			for _, blank := range []string{"", "   "} {
				code, _, body := call("POST", c.path, c.tok, blank, c.body)
				mustCode("blank key "+c.path, 400, code, body)
			}
		}
		if n := num(`SELECT count(*) FROM receive_pin_attempts WHERE doc_id=$1`, id); n != 0 {
			t.Fatalf("a keyless approve burned %d PIN attempts", n)
		}
	})

	t.Run("create: validation, scope and one pending request per SKU", func(t *testing.T) {
		code, _, body := call("POST", "/inventory/adjustment-requests", tokMgrA, nextKey(), reqBody("outlet", outA, "L", 5, "other", "  "))
		mustCode("other without text", 400, code, body)
		code, _, body = call("POST", "/inventory/adjustment-requests", tokMgrA, nextKey(), reqBody("outlet", outA, "L", 5, "bogus", ""))
		mustCode("bad reason", 400, code, body)
		code, _, body = call("POST", "/inventory/adjustment-requests", tokMgrA, nextKey(), reqBody("outlet", outA, "L", 10, "damaged", ""))
		mustCode("same qty", 400, code, body)
		code, _, body = call("POST", "/inventory/adjustment-requests", tokMgrB, nextKey(), reqBody("outlet", outA, "L", 5, "damaged", ""))
		mustCode("other outlet's location", 403, code, body)

		id := newReq(tokMgrA, "outlet", outA, "L", 5)
		if n := num(`SELECT qty_at_request FROM stock_adjustment_requests WHERE id=$1`, id); n != 10 {
			t.Fatalf("qty_at_request=%d", n)
		}
		if !strings.HasPrefix(str(`SELECT number FROM stock_adjustment_requests WHERE id=$1`, id), fmt.Sprintf("ADJ-%d-", time.Now().Year())) {
			t.Fatal("number is not an ADJ document number")
		}
		code, _, body = call("POST", "/inventory/adjustment-requests", tokMgrA2, nextKey(), reqBody("outlet", outA, "L", 6, "lost", ""))
		mustCode("second pending for the same SKU", 409, code, body)
		if strings.Contains(body, "approval_required") || strings.Contains(body, `"code"`) {
			t.Fatalf("a plain conflict must send {error} only: %s", body)
		}
		// the same key replays the first answer instead of conflicting
		// the same key and body replay the first answer byte for byte and create exactly one row
		rkey := nextKey()
		code, _, first := call("POST", "/inventory/adjustment-requests", tokMgrA, rkey, reqBody("outlet", outA, "S", 8, "lost", ""))
		mustCode("keyed create", 201, code, first)
		code, _, again := call("POST", "/inventory/adjustment-requests", tokMgrA, rkey, reqBody("outlet", outA, "S", 8, "lost", ""))
		if code != 201 || again != first {
			t.Fatalf("replay differs: %d %s vs %s", code, again, first)
		}
		if n := num(`SELECT count(*) FROM stock_adjustment_requests WHERE variant_size='S' AND status='pending_approval'`); n != 1 {
			t.Fatalf("replayed create made %d rows", n)
		}
		call("POST", "/inventory/adjustment-requests/"+dataID(first)+"/cancel", tokMgrA, nextKey(), nil)
		call("POST", "/inventory/adjustment-requests/"+id+"/cancel", tokMgrA, nextKey(), nil)
		if status("stock_adjustment_requests", id) != "cancelled" {
			t.Fatal("requester could not cancel")
		}
	})

	t.Run("approve: self refused, replay, drift, delta", func(t *testing.T) {
		id := newReq(tokMgrA, "outlet", outA, "M", 7) // 10 -> 7, delta -3
		code, _, body := approve(tokMgrA, id, nextKey())
		mustCode("self approval", 409, code, body)
		if !strings.Contains(body, "penyetuju tidak boleh") {
			t.Fatalf("self approval message: %s", body)
		}
		code, _, body = approve(tokClerk, id, nextKey())
		mustCode("non-approver role", 403, code, body)
		code, _, body = approve(tokMgrB, id, nextKey())
		mustCode("other outlet's approver cannot see the document", 404, code, body)
		if status("stock_adjustment_requests", id) != "pending_approval" || stockA("M") != 10 {
			t.Fatal("a refused approval changed state")
		}

		// stock moves before the approval: the DELTA applies to the live figure
		exec(`UPDATE outlet_variant_stock SET stock=12 WHERE outlet_id=$1 AND variant_size='M'`, outA)
		before := num(`SELECT seq FROM outlet_stock_seq WHERE outlet_id=$1`, outA)
		key := nextKey()
		code, _, first := approve(tokAdmin, id, key)
		mustCode("approve", 200, code, first)
		var res struct {
			Data struct {
				LiveQtyBefore int `json:"liveQtyBefore"`
				Delta         int `json:"delta"`
				Request       struct {
					Status  string `json:"status"`
					LiveQty int    `json:"liveQty"`
				} `json:"request"`
			} `json:"data"`
		}
		if err := json.Unmarshal([]byte(first), &res); err != nil || res.Data.LiveQtyBefore != 12 || res.Data.Delta != -3 || res.Data.Request.Status != "approved" {
			t.Fatalf("approve body %s (%v)", first, err)
		}
		if stockA("M") != 9 {
			t.Fatalf("stock=%d want 9 (12-3)", stockA("M"))
		}
		if after := num(`SELECT seq FROM outlet_stock_seq WHERE outlet_id=$1`, outA); after != before+1 {
			t.Fatalf("outlet stock seq %d -> %d (want one bump)", before, after)
		}
		if got := num(`SELECT count(*) FROM stock_movements WHERE ref_type='stock_adjustment' AND kind='adjust' AND qty=-3 AND qty_before=12 AND qty_after=9`); got != 1 {
			t.Fatalf("ledger rows=%d", got)
		}
		if str(`SELECT approved_by::text FROM stock_adjustment_requests WHERE id=$1`, id) != adminU {
			t.Fatal("approver not recorded")
		}
		if num(`SELECT count(*) FROM warehouse_stock_adjustments w JOIN stock_adjustment_requests r ON r.applied_adjustment_id=w.id
		        WHERE r.id=$1 AND w.request_id=r.id AND w.reason_code='damaged' AND w.created_by=r.requested_by`, id) != 1 {
			t.Fatal("adjustment row not linked to the request")
		}
		if ev := events("adjustment_request", id); ev != "submitted,approved,applied" {
			t.Fatalf("events=%s", ev)
		}

		// replay: same key, same answer, nothing applied twice, no new events
		code, _, again := approve(tokAdmin, id, key)
		mustCode("replay", 200, code, again)
		if again != first || stockA("M") != 9 || events("adjustment_request", id) != "submitted,approved,applied" {
			t.Fatalf("replay differs or re-applied: %s", again)
		}
		// a decided request cannot be approved again under a new key
		code, _, body = approve(tokAdmin, id, nextKey())
		mustCode("approve a decided request", 409, code, body)
		ledgerOK()
	})

	t.Run("approve_refusals", func(t *testing.T) {
		id := newReq(tokMgrA, "outlet", outA, "L", 8)
		code, _, body := approve(tokMgrA, id, nextKey())
		mustCode("requester", 409, code, body)
		if !strings.Contains(body, "penyetuju tidak boleh") {
			t.Fatalf("requester message: %s", body)
		}
		code, _, body = approve(tokMgrB, id, nextKey())
		mustCode("outlet B manager", 404, code, body)
		code, _, body = approve(tokClerk, id, nextKey())
		mustCode("cashier", 403, code, body)
		if !strings.Contains(body, "tidak berwenang") {
			t.Fatalf("cashier 403 is not the eligibility refusal: %s", body)
		}

		// revoked_at_apply: the token still says manager, the database no longer does
		before := stockA("L")
		exec(`UPDATE users SET role='cashier' WHERE id=$1`, mgrA2)
		code, _, body = approve(tokMgrA2, id, nextKey())
		exec(`UPDATE users SET role='manager' WHERE id=$1`, mgrA2)
		mustCode("revoked_at_apply", 403, code, body)
		if !strings.Contains(body, "tidak berwenang") {
			t.Fatalf("revoked 403 is not the eligibility refusal: %s", body)
		}
		if status("stock_adjustment_requests", id) != "pending_approval" || stockA("L") != before {
			t.Fatal("a revoked approver applied or changed the request")
		}
		call("POST", "/inventory/adjustment-requests/"+id+"/cancel", tokMgrA, nextKey(), nil)
	})

	t.Run("approve into negative stock succeeds (the delta applies, as a count approval does)", func(t *testing.T) {
		neg := newReq(tokMgrA, "outlet", outA, "L", 0) // 10 -> 0, delta -10
		exec(`UPDATE outlet_variant_stock SET stock=4 WHERE outlet_id=$1 AND variant_size='L'`, outA)
		code, _, body := approve(tokAdmin, neg, nextKey())
		mustCode("negative approve", 200, code, body)
		if status("stock_adjustment_requests", neg) != "approved" || stockA("L") != -6 {
			t.Fatalf("status=%s L=%d want approved and -6", status("stock_adjustment_requests", neg), stockA("L"))
		}
		if num(`SELECT count(*) FROM stock_movements WHERE kind='adjust' AND qty=-10 AND qty_before=4 AND qty_after=-6 AND cardinality(flags)=0`) != 1 {
			t.Fatal("ledger row for the negative apply missing (adjust writes no flag today)")
		}
		ledgerOK()
		exec(`UPDATE outlet_variant_stock SET stock=10 WHERE outlet_id=$1 AND variant_size='L'`, outA)
		id := newReq(tokMgrA, "outlet", outA, "L", 9)
		code, _, body = call("POST", "/inventory/adjustment-requests/"+id+"/reject", tokMgrA, nextKey(), map[string]any{"note": "  "})
		mustCode("reject needs a note", 400, code, body)
		code, _, body = call("POST", "/inventory/adjustment-requests/"+id+"/reject", tokMgrA2, nextKey(), map[string]any{"note": "stok berubah"})
		mustCode("reject", 200, code, body)
		if status("stock_adjustment_requests", id) != "rejected" || events("adjustment_request", id) != "submitted,rejected" {
			t.Fatal("reject not recorded")
		}
		// the SKU is free again
		cancel := newReq(tokMgrA, "outlet", outA, "L", 9)
		code, _, body = call("POST", "/inventory/adjustment-requests/"+cancel+"/cancel", tokMgrA2, nextKey(), nil)
		mustCode("cancel by a non-requester", 403, code, body)
		call("POST", "/inventory/adjustment-requests/"+cancel+"/cancel", tokMgrA, nextKey(), nil)
	})

	t.Run("warehouse request is approvable by a non-admin approver-role user", func(t *testing.T) {
		id := newReq(tokAdmin, "warehouse", whW, "M", 4) // 10 -> 4
		code, _, body := approve(tokAdmin, id, nextKey())
		mustCode("requester admin cannot self-approve", 409, code, body)
		code, _, body = approve(tokClerk, id, nextKey())
		mustCode("non-approver role", 403, code, body)
		code, _, body = approve(tokMgrB, id, nextKey())
		mustCode("approver of another outlet covers a warehouse document", 200, code, body)
		if stockW("M") != 4 {
			t.Fatalf("W stock=%d", stockW("M"))
		}
		if num(`SELECT count(*) FROM stock_movements WHERE location_type='warehouse' AND kind='adjust' AND qty=-6`) != 1 {
			t.Fatal("warehouse ledger row missing")
		}
		ledgerOK()
	})

	// counts -------------------------------------------------------------------
	newCountBy := func(creator, counter, name string, qty map[string]int) string {
		t.Helper()
		var items []map[string]any
		for _, sz := range []string{"M", "L", "S"} {
			items = append(items, map[string]any{"productId": product, "productName": "AP product", "variantSize": sz, "sku": "AP-" + sz})
		}
		code, _, body := call("POST", "/stock-counts", creator, nextKey(), map[string]any{"name": name, "items": items})
		mustCode("create count", 201, code, body)
		id := dataID(body)
		code, _, body = call("PUT", "/stock-counts/"+id, creator, "", map[string]any{"status": "in_progress"})
		mustCode("start count", 200, code, body)
		var lines []map[string]any
		for sz, q := range qty {
			lines = append(lines, map[string]any{"productId": product, "variantSize": sz, "actualQty": q})
		}
		code, _, body = call("PUT", "/stock-counts/"+id, counter, "", map[string]any{"items": lines})
		mustCode("count lines", 200, code, body)
		return id
	}
	newCount := func(name string, qty map[string]int) string { return newCountBy(tokMgrA, tokMgrA, name, qty) }
	exec(`UPDATE outlet_variant_stock SET stock=10 WHERE outlet_id=$1`, outA)
	var pinlessDocs []string

	t.Run("approve_without_pin_set", func(t *testing.T) {
		exec(`UPDATE users SET receive_pin_hash=NULL, receive_pin_set_at=NULL WHERE id=$1`, adminU)
		id := newReq(tokMgrA, "outlet", outA, "S", 7) // 10 -> 7
		code, _, body := call("POST", "/inventory/adjustment-requests/"+id+"/approve", tokAdmin, nextKey(), map[string]any{"note": "ok"})
		mustCode("approve adjustment with no PIN set", 200, code, body)
		if stockA("S") != 7 || str(`SELECT approved_by::text FROM stock_adjustment_requests WHERE id=$1`, id) != adminU {
			t.Fatalf("not applied or approver missing: S=%d", stockA("S"))
		}
		pinlessDocs = append(pinlessDocs, id)
		cnt := newCount("nopin", map[string]int{"L": 13})
		code, _, body = call("POST", "/stock-counts/"+cnt+"/submit", tokMgrA, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("submit count", 200, code, body)
		code, _, body = call("POST", "/stock-counts/"+cnt+"/approve", tokAdmin, nextKey(), map[string]any{"note": "ok"})
		mustCode("approve count with no PIN set", 200, code, body)
		if stockA("L") != 13 || str(`SELECT approved_by::text FROM stock_counts WHERE id=$1`, cnt) != adminU {
			t.Fatalf("count not applied or approver missing: L=%d", stockA("L"))
		}
		pinlessDocs = append(pinlessDocs, cnt)
	})

	t.Run("approve_ignores_pin_field", func(t *testing.T) {
		id := newReq(tokMgrA, "outlet", outA, "M", 5)
		code, _, body := call("POST", "/inventory/adjustment-requests/"+id+"/approve", tokAdmin, nextKey(), map[string]any{"pin": "0000", "note": "ok"})
		mustCode("approve with a junk pin", 200, code, body)
		cnt := newCount("junkpin", map[string]int{"M": stockA("M") + 2})
		code, _, body = call("POST", "/stock-counts/"+cnt+"/submit", tokMgrA, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("submit count", 200, code, body)
		code, _, body = call("POST", "/stock-counts/"+cnt+"/approve", tokAdmin, nextKey(), map[string]any{"pin": "0000", "note": "ok"})
		mustCode("approve count with a junk pin", 200, code, body)
		pinlessDocs = append(pinlessDocs, id, cnt)
		ledgerOK()
	})

	t.Run("no_pin_attempt_rows", func(t *testing.T) {
		if len(pinlessDocs) != 4 {
			t.Fatalf("expected 4 approved docs, have %d", len(pinlessDocs))
		}
		for _, id := range pinlessDocs {
			if n := num(`SELECT count(*) FROM receive_pin_attempts WHERE doc_id=$1`, id); n != 0 {
				t.Fatalf("approve wrote %d receive_pin_attempts rows for %s", n, id)
			}
		}
		if n := num(`SELECT count(*) FROM receive_pin_lockouts WHERE user_id=$1`, adminU); n != 0 {
			t.Fatalf("approve wrote %d receive_pin_lockouts rows for the approver", n)
		}
	})

	t.Run("count_approve_eligibility", func(t *testing.T) {
		cnt := newCount("elig", map[string]int{"S": stockA("S") + 3})
		code, _, body := call("POST", "/stock-counts/"+cnt+"/submit", tokMgrA, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("submit count", 200, code, body)
		before := stockA("S")
		notApplied := func(label string) {
			t.Helper()
			if status("stock_counts", cnt) != "pending_approval" || stockA("S") != before {
				t.Fatalf("%s changed the count or stock", label)
			}
		}
		code, _, body = call("POST", "/stock-counts/"+cnt+"/approve", tokClerk, nextKey(), map[string]any{"note": "ok"})
		mustCode("cashier approves a count", 403, code, body)
		if !strings.Contains(body, "tidak berwenang") {
			t.Fatalf("cashier 403 is not the eligibility refusal: %s", body)
		}
		notApplied("cashier approve")
		// revoked_at_apply: the token still says manager, the database no longer does
		exec(`UPDATE users SET role='cashier' WHERE id=$1`, mgrA2)
		code, _, body = call("POST", "/stock-counts/"+cnt+"/approve", tokMgrA2, nextKey(), map[string]any{"note": "ok"})
		exec(`UPDATE users SET role='manager' WHERE id=$1`, mgrA2)
		mustCode("count revoked_at_apply", 403, code, body)
		if !strings.Contains(body, "tidak berwenang") {
			t.Fatalf("revoked 403 is not the eligibility refusal: %s", body)
		}
		notApplied("revoked approver")
		// an eligible approver then finishes it, so no pending count is left behind
		code, _, body = call("POST", "/stock-counts/"+cnt+"/approve", tokAdmin, nextKey(), map[string]any{"note": "ok"})
		mustCode("admin approves", 200, code, body)
	})
	exec(`UPDATE outlet_variant_stock SET stock=10 WHERE outlet_id=$1`, outA)

	t.Run("count: complete under the flag needs approval only when there is a difference", func(t *testing.T) {
		zero := newCount("zero", map[string]int{"M": stockA("M"), "L": 10, "S": 10})
		code, _, body := call("POST", "/stock-counts/"+zero+"/complete", tokMgrA, nextKey(), nil)
		mustCode("all-zero count completes directly", 200, code, body)
		if status("stock_counts", zero) != "completed" {
			t.Fatal("not completed")
		}
		diff := newCount("diff", map[string]int{"M": stockA("M") + 4})
		code, _, body = call("POST", "/stock-counts/"+diff+"/complete", tokMgrA, nextKey(), nil)
		mustCode("count with a difference", 409, code, body)
		if !strings.Contains(body, `"code":"approval_required"`) {
			t.Fatalf("body %s", body)
		}
		if status("stock_counts", diff) != "in_progress" {
			t.Fatal("refused complete changed the count")
		}
		code, _, body = call("POST", "/stock-counts/"+diff+"/submit", tokMgrA, nextKey(), map[string]any{"reasonCode": "other", "reasonText": ""})
		mustCode("submit: other needs text", 400, code, body)
		code, _, body = call("POST", "/stock-counts/"+diff+"/submit", tokMgrA, nextKey(), map[string]any{
			"reasonCode": "count_variance", "reasonText": "opname bulanan",
			"lines": []map[string]any{{"productId": product, "variantSize": "M", "reasonCode": "found", "reasonText": "di gudang belakang"}}})
		mustCode("submit", 200, code, body)
		if status("stock_counts", diff) != "pending_approval" || stockA("M") != 10 {
			t.Fatal("submit must not touch stock")
		}
		if str(`SELECT reason_code FROM stock_count_items WHERE stock_count_id=$1 AND variant_size='M'`, diff) != "found" {
			t.Fatal("line reason not stored")
		}

		// a pending count blocks a second open count at the location
		other := func() int {
			code, _, body := call("POST", "/stock-counts", tokMgrA, nextKey(), map[string]any{"name": "second", "items": []map[string]any{
				{"productId": product, "productName": "AP product", "variantSize": "M", "sku": "AP-M"}}})
			mustCode("create second", 201, code, body)
			secondID := dataID(body)
			code, _, _ = call("PUT", "/stock-counts/"+secondID, tokMgrA, "", map[string]any{"status": "in_progress"})
			// One planned count per location: drop this one so later counts can be planned.
			cc, _, cb := call("PUT", "/stock-counts/"+secondID, tokMgrA, "", map[string]any{"status": "cancelled"})
			mustCode("cancel second", 200, cc, cb)
			return code
		}()
		if other != 409 {
			t.Fatalf("second open count started: %d", other)
		}

		// four-eyes
		code, _, body = call("POST", "/stock-counts/"+diff+"/approve", tokMgrA, nextKey(), map[string]any{"note": "ok"})
		mustCode("submitter cannot approve", 409, code, body)
		key := nextKey()
		code, _, first := call("POST", "/stock-counts/"+diff+"/approve", tokAdmin, key, map[string]any{"note": "ok"})
		mustCode("approve", 200, code, first)
		if !strings.Contains(first, `"approvedByName":"AP admin`) || !strings.Contains(first, `"submittedByName":"AP manager`) {
			t.Fatalf("count answer carries no names: %s", first)
		}
		if status("stock_counts", diff) != "completed" || stockA("M") != 14 {
			t.Fatalf("count not applied: %s M=%d", status("stock_counts", diff), stockA("M"))
		}
		if str(`SELECT approved_by::text FROM stock_counts WHERE id=$1`, diff) != adminU {
			t.Fatal("approver missing")
		}
		if num(`SELECT count(*) FROM stock_movements WHERE kind='count' AND ref_id=$1 AND qty=4`, diff) != 1 {
			t.Fatal("count ledger row missing")
		}
		if ev := events("stock_count", diff); ev != "updated,submitted,approved,applied" {
			t.Fatalf("events=%s", ev)
		}
		code, _, again := call("POST", "/stock-counts/"+diff+"/approve", tokAdmin, key, map[string]any{"note": "ok"})
		if code != 200 || again != first || stockA("M") != 14 {
			t.Fatalf("replay %d %s", code, again)
		}
		ledgerOK()
	})

	t.Run("count: reject returns it to in_progress; then it can be resubmitted", func(t *testing.T) {
		id := newCount("rej", map[string]int{"L": 13})
		code, _, body := call("POST", "/stock-counts/"+id+"/submit", tokMgrA, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("submit", 200, code, body)
		code, _, body = call("POST", "/stock-counts/"+id+"/reject", tokClerk, nextKey(), map[string]any{"note": "hitung ulang"})
		mustCode("non-approver cannot reject", 403, code, body)
		code, _, body = call("POST", "/stock-counts/"+id+"/reject", tokAdmin, nextKey(), map[string]any{"note": "hitung ulang"})
		mustCode("reject", 200, code, body)
		if status("stock_counts", id) != "in_progress" || str(`SELECT rejected_note FROM stock_counts WHERE id=$1`, id) != "hitung ulang" {
			t.Fatal("reject not recorded")
		}
		code, _, body = call("POST", "/stock-counts/"+id+"/reject", tokAdmin, nextKey(), map[string]any{"note": "again"})
		mustCode("reject a count that is not pending", 409, code, body)
		code, _, body = call("POST", "/stock-counts/"+id+"/submit", tokMgrA, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("resubmit", 200, code, body)
		code, _, body = call("POST", "/stock-counts/"+id+"/approve", tokMgrA2, nextKey(), map[string]any{"note": "ok"})
		mustCode("a second approver-role user may approve", 200, code, body)
		if stockA("L") != 13 {
			t.Fatalf("L=%d", stockA("L"))
		}
	})

	t.Run("strict four-eyes: anyone who created, counted or submitted a count can never approve it", func(t *testing.T) {
		refused := func(label, id, token string) {
			t.Helper()
			code, _, body := call("POST", "/stock-counts/"+id+"/approve", token, nextKey(), map[string]any{"note": "ok"})
			mustCode(label, 409, code, body)
			if !strings.Contains(body, "tidak boleh") {
				t.Fatalf("%s: message is not the Indonesian four-eyes text: %s", label, body)
			}
		}
		attempts := func(id string) int {
			return num(`SELECT count(*) FROM receive_pin_attempts WHERE doc_id=$1 AND doc_type='stock_count'`, id)
		}
		// A counts (creates and saves the lines), B submits: A may not approve.
		c1 := newCountBy(tokMgrA, tokMgrA, "fe1", map[string]int{"M": stockA("M") + 2})
		code, _, body := call("POST", "/stock-counts/"+c1+"/submit", tokMgrA2, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("B submits", 200, code, body)
		refused("A approves a count A counted", c1, tokMgrA)
		refused("B approves the count B submitted", c1, tokMgrA2)
		if attempts(c1) != 0 {
			t.Fatalf("a four-eyes refusal wrote %d receive_pin_attempts rows", attempts(c1))
		}
		if !strings.Contains(events("stock_count", c1), "updated") {
			t.Fatalf("line saves are not recorded: %s", events("stock_count", c1))
		}
		// The in-transaction check stands on its own: called directly for a user who took part, the
		// write refuses before it touches anything (the handler pre-read is not what catches it).
		direct := func(label string, fn func(tx pgx.Tx) error) {
			t.Helper()
			tx, err := pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(ctx)
			if err := fn(tx); !errors.Is(err, write.ErrApprovalSelf) {
				t.Fatalf("%s: err=%v want ErrApprovalSelf", label, err)
			}
		}
		direct("count: counter and creator", func(tx pgx.Tx) error { return wr.ApproveStockCountTx(ctx, tx, c1, mgrA, true, "") })
		direct("count: submitter", func(tx pgx.Tx) error { return wr.ApproveStockCountTx(ctx, tx, c1, mgrA2, true, "") })
		adj := newReq(tokMgrA, "outlet", outA, "S", stockA("S")+1)
		direct("adjustment: requester", func(tx pgx.Tx) error {
			_, err := wr.ApproveAdjustmentRequestTx(ctx, tx, adj, mgrA, "")
			return err
		})
		code, _, body = call("POST", "/inventory/adjustment-requests/"+adj+"/cancel", tokMgrA, nextKey(), nil)
		mustCode("cancel the probe request", 200, code, body)
		if status("stock_adjustment_requests", adj) != "cancelled" {
			t.Fatal("the probe request was left pending")
		}
		code, _, body = call("POST", "/stock-counts/"+c1+"/approve", tokAdmin, nextKey(), map[string]any{"note": "ok"})
		mustCode("a third person approves", 200, code, body)

		// A submits, A rejects their own, B resubmits: A still may not approve.
		c2 := newCountBy(tokMgrA, tokMgrA, "fe2", map[string]int{"M": stockA("M") + 3})
		code, _, body = call("POST", "/stock-counts/"+c2+"/submit", tokMgrA, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("A submits", 200, code, body)
		code, _, body = call("POST", "/stock-counts/"+c2+"/reject", tokMgrA, nextKey(), map[string]any{"note": "salah hitung"})
		mustCode("A rejects their own submission", 200, code, body)
		code, _, body = call("POST", "/stock-counts/"+c2+"/submit", tokMgrA2, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("B resubmits", 200, code, body)
		refused("A approves after B's resubmission", c2, tokMgrA)
		code, _, body = call("POST", "/stock-counts/"+c2+"/approve", tokAdmin, nextKey(), map[string]any{"note": "ok"})
		mustCode("a third person approves the resubmission", 200, code, body)

		// C (here mgrA2) only saved the counted lines; the creator submits. C may not approve.
		c3 := newCountBy(tokMgrA, tokMgrA2, "fe3", map[string]int{"M": stockA("M") + 1})
		code, _, body = call("POST", "/stock-counts/"+c3+"/submit", tokMgrA, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("creator submits", 200, code, body)
		refused("the person who only saved the lines approves", c3, tokMgrA2)
		code, _, body = call("POST", "/stock-counts/"+c3+"/approve", tokAdmin, nextKey(), map[string]any{"note": "ok"})
		mustCode("a person who took no part approves", 200, code, body)
		ledgerOK()
	})

	t.Run("queue: filtered by permission, paged, with the pending count", func(t *testing.T) {
		a1 := newReq(tokMgrA, "outlet", outA, "M", stockA("M")+5)
		cnt := newCount("queue", map[string]int{"S": 30})
		code, _, body := call("POST", "/stock-counts/"+cnt+"/submit", tokMgrA, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("submit", 200, code, body)
		type queue struct {
			Data []struct {
				Type string `json:"type"`
				ID   string `json:"id"`
			} `json:"data"`
			PendingCount int `json:"pendingCount"`
		}
		get := func(tok, q string) (int, queue) {
			code, _, body := call("GET", "/inventory/approvals"+q, tok, "", nil)
			var o queue
			if code == 200 {
				if err := json.Unmarshal([]byte(body), &o); err != nil {
					t.Fatalf("queue body %s", body)
				}
			}
			return code, o
		}
		kinds := func(q queue) string {
			var s []string
			for _, d := range q.Data {
				s = append(s, d.Type)
			}
			return strings.Join(s, ",")
		}
		code, q := get(tokAdmin, "")
		if code != 200 || q.PendingCount != 2 || kinds(q) != "adjustment,count" {
			t.Fatalf("admin queue %d %+v", code, q)
		}
		code, q = get(tokCountOnly, "")
		if code != 200 || q.PendingCount != 1 || kinds(q) != "count" {
			t.Fatalf("count-only user must see no adjustment: %d %+v", code, q)
		}
		code, q = get(tokInvOnly, "")
		if code != 200 || q.PendingCount != 1 || kinds(q) != "adjustment" || q.Data[0].ID != a1 {
			t.Fatalf("inventory-only queue %d %+v", code, q)
		}
		if code, _ = get(tokNone, ""); code != 403 {
			t.Fatalf("no permission: %d", code)
		}
		code, q = get(tokAdmin, "?limit=1&page=2")
		if code != 200 || len(q.Data) != 1 || q.PendingCount != 2 || q.Data[0].ID != cnt {
			t.Fatalf("page 2 %d %+v", code, q)
		}
		if code, _ = get(tokAdmin, "?status=done"); code != 400 {
			t.Fatalf("bad status: %d", code)
		}
		// another outlet's manager sees neither of outlet A's documents
		code, q = get(tokMgrB, "")
		if code != 200 || q.PendingCount != 0 {
			t.Fatalf("outlet scope leak: %d %+v", code, q)
		}
		call("POST", "/inventory/adjustment-requests/"+a1+"/cancel", tokMgrA, nextKey(), nil)
		call("POST", "/stock-counts/"+cnt+"/reject", tokAdmin, nextKey(), map[string]any{"note": "bersih-bersih"})
		code, _, body = call("PUT", "/stock-counts/"+cnt, tokMgrA, "", map[string]any{"status": "cancelled"})
		mustCode("cancel count", 200, code, body)
	})

	t.Run("setting: absent field keeps the flag, explicit false turns it off", func(t *testing.T) {
		on, err := rd.AppSettings(ctx)
		if err != nil || on.InventoryApprovalRequired == nil || !*on.InventoryApprovalRequired {
			t.Fatalf("read flag: %+v %v", on.InventoryApprovalRequired, err)
		}
		raw := func(extra string) []byte {
			return []byte(`{"taxEnabled":false,"taxRate":0,"roundingEnabled":false,"roundingType":"none","autoOpenShift":false,"allowNegativeStock":true,"paymentMethods":[],"receipt":{}` + extra + `}`)
		}
		if err := wr.UpdateAppSettings(ctx, raw("")); err != nil {
			t.Fatal(err)
		}
		if num(`SELECT inventory_approval_required::int FROM app_settings WHERE id=1`) != 1 {
			t.Fatal("an update without the field switched approval off")
		}
		logRows := func() int {
			return num(`SELECT count(*) FROM inventory_doc_events WHERE doc_type='app_setting' AND doc_id=$1`, write.InventorySettingDocID)
		}
		if logRows() != 0 {
			t.Fatalf("a save without a change logged %d rows", logRows())
		}
		if err := wr.UpdateAppSettingsBy(ctx, adminU, true, raw(`,"inventoryApprovalRequired":false`)); err != nil {
			t.Fatal(err)
		}
		if num(`SELECT inventory_approval_required::int FROM app_settings WHERE id=1`) != 0 {
			t.Fatal("explicit false ignored")
		}
		last := func(col string) string {
			return str(`SELECT ` + col + ` FROM inventory_doc_events WHERE doc_type='app_setting' ORDER BY id DESC LIMIT 1`)
		}
		if logRows() != 1 || last(`actor_id::text`) != adminU || last(`data->>'from'`) != "true" || last(`data->>'to'`) != "false" {
			t.Fatal("switch-off not logged with actor and from/to")
		}
		if err := wr.UpdateAppSettingsBy(ctx, adminU, true, raw(`,"inventoryApprovalRequired":false`)); err != nil || logRows() != 1 {
			t.Fatalf("saving the same value again must not log (rows=%d, err=%v)", logRows(), err)
		}
		if err := wr.UpdateAppSettingsBy(ctx, admin2, true, raw(`,"inventoryApprovalRequired":true`)); err != nil || logRows() != 2 ||
			last(`actor_id::text`) != admin2 || last(`data->>'to'`) != "true" {
			t.Fatalf("switch-on not logged (rows=%d, err=%v)", logRows(), err)
		}
		if err := wr.UpdateAppSettingsBy(ctx, adminU, true, raw(`,"inventoryApprovalRequired":false`)); err != nil {
			t.Fatal(err)
		}
		code, _, body := call("POST", "/inventory/adjust?kind=outlet&id="+outA, tokAdmin, nextKey(),
			map[string]any{"productId": product, "variantSize": "S", "newQty": 6, "reason": "again direct"})
		mustCode("direct adjust after the flag is off", 200, code, body)
		ledgerOK()
	})

	t.Run("warehouse counts need manage_inventory as well as manage_stock_count", func(t *testing.T) {
		exec(`UPDATE app_settings SET receive_approver_roles='{manager}' WHERE id=1`) // the settings subtest above rewrote it
		setFlag(true)
		defer setFlag(false)
		spv := issue(mgrA2, "manager", outA, "manage_stock_count") // the SPV preset: counts, no inventory right
		wideSpv, err := auth.IssueAccessCov(secret, time.Hour, mgrA2, "manager", "", []string{"manage_stock_count"}, 0, coverage.Coverage{All: true})
		if err != nil {
			t.Fatal(err)
		}
		whCountRows := func() int { return num(`SELECT count(*) FROM stock_counts WHERE warehouse_id=$1`, whW) }
		whStock := func() string {
			return str(`SELECT string_agg(variant_size||':'||stock, ',' ORDER BY variant_size) FROM warehouse_variant_stock WHERE warehouse_id=$1`, whW)
		}
		actualOf := func(id, sz string) string {
			return str(`SELECT COALESCE(actual_qty::text,'null') FROM stock_count_items WHERE stock_count_id=$1 AND variant_size=$2`, id, sz)
		}
		listIDs := func(tok string) map[string]bool {
			code, _, body := call("GET", "/stock-counts?limit=200", tok, "", nil)
			mustCode("list counts", 200, code, body)
			var o struct{ Data []struct{ ID string } }
			if err := json.Unmarshal([]byte(body), &o); err != nil {
				t.Fatal(err)
			}
			ids := map[string]bool{}
			for _, d := range o.Data {
				ids[d.ID] = true
			}
			return ids
		}
		pending := func(tok string) (int, map[string]bool) {
			code, _, body := call("GET", "/inventory/approvals", tok, "", nil)
			mustCode("queue", 200, code, body)
			var o struct {
				Data         []struct{ ID string }
				PendingCount int
			}
			if err := json.Unmarshal([]byte(body), &o); err != nil {
				t.Fatal(err)
			}
			ids := map[string]bool{}
			for _, d := range o.Data {
				ids[d.ID] = true
			}
			return o.PendingCount, ids
		}
		whItems := func() []map[string]any {
			var items []map[string]any
			for _, sz := range []string{"M", "L", "S"} {
				items = append(items, map[string]any{"productId": product, "productName": "AP product", "variantSize": sz, "sku": "AP-" + sz})
			}
			return items
		}
		whLines := func(delta int) []map[string]any {
			var lines []map[string]any
			for _, sz := range []string{"M", "L", "S"} {
				q := num(`SELECT stock FROM warehouse_variant_stock WHERE warehouse_id=$1 AND product_id=$2 AND variant_size=$3`, whW, product, sz)
				lines = append(lines, map[string]any{"productId": product, "variantSize": sz, "actualQty": q + delta})
			}
			return lines
		}
		notFound := func(label, method, path, tok, key string, body any) {
			t.Helper()
			code, _, out := call(method, path, tok, key, body)
			mustCode(label, 404, code, out)
		}

		// create: the SPV cannot, an inventory manager can
		rows := whCountRows()
		for label, tok := range map[string]string{"spv": spv, "wide spv": wideSpv} {
			code, _, body := call("POST", "/stock-counts", tok, nextKey(), map[string]any{"name": "wh " + label, "warehouseId": whW, "items": whItems()})
			mustCode(label+" creates a warehouse count", 403, code, body)
		}
		if whCountRows() != rows {
			t.Fatal("a refused create left a warehouse count behind")
		}
		code, _, body := call("POST", "/stock-counts", tokMgrA, nextKey(), map[string]any{"name": "wh1", "warehouseId": whW, "items": whItems()})
		mustCode("inventory manager creates", 201, code, body)
		w1 := dataID(body)

		// read: planned count is hidden from the SPV, visible to inventory managers and admins; an outlet count of
		// another outlet is the convention (404), the SPV's own outlet count stays readable
		for label, tok := range map[string]string{"spv": spv, "wide spv": wideSpv} {
			notFound(label+" gets a warehouse count", "GET", "/stock-counts/"+w1, tok, "", nil)
			if listIDs(tok)[w1] {
				t.Fatalf("%s: list shows the warehouse count", label)
			}
		}
		wideInv, err := auth.IssueAccessCov(secret, time.Hour, mgrA2, "manager", "", both, 0, coverage.Coverage{All: true})
		if err != nil {
			t.Fatal(err)
		}
		for label, tok := range map[string]string{"inventory manager": tokMgrA2, "wide inventory manager": wideInv, "admin": tokAdmin} {
			code, _, body = call("GET", "/stock-counts/"+w1, tok, "", nil)
			mustCode(label+" gets it", 200, code, body)
			// the list of a single-outlet scope never carries warehouse counts; the combined view does
			if tok != tokMgrA2 && !listIDs(tok)[w1] {
				t.Fatalf("%s: list misses the warehouse count", label)
			}
		}
		outCnt := func() string {
			code, _, body := call("POST", "/stock-counts", tokMgrA, nextKey(), map[string]any{"name": "outlet probe", "items": whItems()})
			mustCode("outlet count", 201, code, body)
			return dataID(body)
		}()
		code, _, body = call("GET", "/stock-counts/"+outCnt, spv, "", nil)
		mustCode("spv reads its own outlet's count", 200, code, body)
		if !listIDs(spv)[outCnt] || !listIDs(wideSpv)[outCnt] {
			t.Fatal("outlet counts must stay listed for a count-only manager")
		}
		code, _, body = call("GET", "/stock-counts/"+outCnt, wideSpv, "", nil)
		mustCode("wide spv reads an outlet's count", 200, code, body)
		notFound("another outlet's count", "GET", "/stock-counts/"+outCnt, tokMgrB, "", nil)
		code, _, body = call("PUT", "/stock-counts/"+outCnt, spv, "", map[string]any{"status": "cancelled"})
		mustCode("spv cancels its own outlet's count", 200, code, body)

		// changes on a planned count
		for label, tok := range map[string]string{"spv": spv, "wide spv": wideSpv} {
			notFound(label+" starts", "PUT", "/stock-counts/"+w1, tok, "", map[string]any{"status": "in_progress"})
			notFound(label+" cancels", "PUT", "/stock-counts/"+w1, tok, "", map[string]any{"status": "cancelled"})
			notFound(label+" replaces lines", "PUT", "/stock-counts/"+w1, tok, "", map[string]any{"items": whItems()[:1]})
		}
		if status("stock_counts", w1) != "planned" || num(`SELECT count(*) FROM stock_count_items WHERE stock_count_id=$1`, w1) != 3 {
			t.Fatal("a refused change touched the planned count")
		}
		code, _, body = call("PUT", "/stock-counts/"+w1, tokMgrA, "", map[string]any{"status": "in_progress"})
		mustCode("inventory manager starts", 200, code, body)
		code, _, body = call("PUT", "/stock-counts/"+w1, tokMgrA, "", map[string]any{"items": whLines(3)})
		mustCode("inventory manager counts", 200, code, body)

		// changes on a running count: lines, complete (keyed and not), submit
		stock0, m0 := whStock(), actualOf(w1, "M")
		for label, tok := range map[string]string{"spv": spv, "wide spv": wideSpv} {
			notFound(label+" saves lines", "PUT", "/stock-counts/"+w1, tok, "", map[string]any{"items": whLines(9)})
			notFound(label+" completes", "POST", "/stock-counts/"+w1+"/complete", tok, "", nil)
			notFound(label+" completes (keyed)", "POST", "/stock-counts/"+w1+"/complete", tok, nextKey(), nil)
			notFound(label+" submits", "POST", "/stock-counts/"+w1+"/submit", tok, nextKey(), map[string]any{"reasonCode": "count_variance"})
		}
		if status("stock_counts", w1) != "in_progress" || whStock() != stock0 || actualOf(w1, "M") != m0 {
			t.Fatal("a refused change moved the count or its stock")
		}

		// submit, then the queue and the badge
		spv0, _ := pending(spv)
		wide0, _ := pending(wideSpv)
		both0, _ := pending(tokMgrA2)
		admin0, _ := pending(tokAdmin)
		code, _, body = call("POST", "/stock-counts/"+w1+"/submit", tokMgrA, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("inventory manager submits", 200, code, body)
		if n, ids := pending(spv); n != spv0 || ids[w1] {
			t.Fatalf("spv queue shows the warehouse count (%d -> %d)", spv0, n)
		}
		if n, ids := pending(wideSpv); n != wide0 || ids[w1] {
			t.Fatalf("wide spv queue shows the warehouse count (%d -> %d)", wide0, n)
		}
		if n, ids := pending(tokMgrA2); n != both0+1 || !ids[w1] {
			t.Fatalf("inventory manager queue misses it (%d -> %d)", both0, n)
		}
		if n, ids := pending(tokAdmin); n != admin0+1 || !ids[w1] {
			t.Fatalf("admin queue misses it (%d -> %d)", admin0, n)
		}

		// decide
		for label, tok := range map[string]string{"spv": spv, "wide spv": wideSpv} {
			notFound(label+" approves", "POST", "/stock-counts/"+w1+"/approve", tok, nextKey(), map[string]any{"note": "ok"})
			notFound(label+" rejects", "POST", "/stock-counts/"+w1+"/reject", tok, nextKey(), map[string]any{"note": "no"})
		}
		if status("stock_counts", w1) != "pending_approval" || whStock() != stock0 {
			t.Fatal("a refused decision changed the count or its stock")
		}
		// the approval write itself refuses, whatever the handler did first
		for label, decide := range map[string]func(tx pgx.Tx) error{
			"approve": func(tx pgx.Tx) error { return wr.ApproveStockCountTx(ctx, tx, w1, mgrA2, false, "") },
			"reject":  func(tx pgx.Tx) error { return wr.RejectStockCountTx(ctx, tx, w1, mgrA2, false, "no") },
		} {
			tx, err := pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if err := decide(tx); !errors.Is(err, write.ErrNotFound) {
				t.Fatalf("direct %s: err=%v want ErrNotFound", label, err)
			}
			tx.Rollback(ctx)
		}
		// both rights keep four-eyes: the creator cannot approve, a third manager can
		code, _, body = call("POST", "/stock-counts/"+w1+"/approve", tokMgrA, nextKey(), map[string]any{"note": "ok"})
		mustCode("creator approves own warehouse count", 409, code, body)
		akey := nextKey()
		code, _, first := call("POST", "/stock-counts/"+w1+"/approve", tokMgrA2, akey, map[string]any{"note": "ok"})
		mustCode("third manager approves", 200, code, first)
		if status("stock_counts", w1) != "completed" || whStock() == stock0 {
			t.Fatal("the approved warehouse count did not apply")
		}
		// replay of that stored success by the same user after the inventory right is gone: the handler's
		// visibility pre-read answers 404, as for a count outside the caller's outlet scope
		stock1 := whStock()
		notFound("approve replay without the right", "POST", "/stock-counts/"+w1+"/approve", spv, akey, map[string]any{"note": "ok"})
		code, _, again := call("POST", "/stock-counts/"+w1+"/approve", tokMgrA2, akey, map[string]any{"note": "ok"})
		if code != 200 || again != first || whStock() != stock1 {
			t.Fatalf("replay with the right: %d %s", code, again)
		}

		// admin: create, count, submit; an inventory manager approves
		code, _, body = call("POST", "/stock-counts", tokAdmin, nextKey(), map[string]any{"name": "wh admin", "warehouseId": whW, "items": whItems()})
		mustCode("admin creates", 201, code, body)
		w2 := dataID(body)
		code, _, body = call("PUT", "/stock-counts/"+w2, tokAdmin, "", map[string]any{"status": "in_progress"})
		mustCode("admin starts", 200, code, body)
		code, _, body = call("PUT", "/stock-counts/"+w2, tokAdmin, "", map[string]any{"items": whLines(1)})
		mustCode("admin counts", 200, code, body)
		code, _, body = call("POST", "/stock-counts/"+w2+"/submit", tokAdmin, nextKey(), map[string]any{"reasonCode": "count_variance"})
		mustCode("admin submits", 200, code, body)
		code, _, body = call("POST", "/stock-counts/"+w2+"/approve", tokMgrA2, nextKey(), map[string]any{"note": "ok"})
		mustCode("inventory manager approves the admin's count", 200, code, body)

		// replay of a stored keyed completion by a user who no longer has the right: no re-check, no second effect
		code, _, body = call("POST", "/stock-counts", tokMgrA2, nextKey(), map[string]any{"name": "wh zero", "warehouseId": whW, "items": whItems()})
		mustCode("create zero-difference count", 201, code, body)
		w3 := dataID(body)
		code, _, body = call("PUT", "/stock-counts/"+w3, tokMgrA2, "", map[string]any{"status": "in_progress"})
		mustCode("start", 200, code, body)
		code, _, body = call("PUT", "/stock-counts/"+w3, tokMgrA2, "", map[string]any{"items": whLines(0)})
		mustCode("count", 200, code, body)
		ckey := nextKey()
		code, _, first = call("POST", "/stock-counts/"+w3+"/complete", tokMgrA2, ckey, nil)
		mustCode("complete", 200, code, first)
		stock2 := whStock()
		code, _, again = call("POST", "/stock-counts/"+w3+"/complete", spv, ckey, nil)
		if code != 200 || again != first || whStock() != stock2 {
			t.Fatalf("keyed completion replay: %d %s", code, again)
		}
		ledgerOK()
	})
}

var _ = (*pgxpool.Pool)(nil)
