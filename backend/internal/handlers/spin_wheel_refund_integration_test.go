package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/service"
	syncpkg "github.com/mandalika/pos-backend/internal/sync"
	"github.com/mandalika/pos-backend/internal/write"
)

// spinWheelRefundSubtests: a spin sale refunds all-or-nothing (one spin group holds the prize and every
// bundle line). Runs before spinWheelSaleSubtests, so it sets and restores its own bundle prices and stock.
func spinWheelRefundSubtests(t *testing.T, e bundleEnv) {
	const (
		cashier = "00000000-0000-4000-8f00-000000000021"
		swapP   = "00000000-0000-4000-8f00-0000000000c3"
		device  = "00000000-0000-4000-8f00-0000000000d1"
		prizeP  = "00000000-0000-4000-8f05-0000000000f1"
		extFull = "120ml EXTRAIT DE PARFUM"
		atom    = "10ml ATOMIZER"
		vialEXT = "2ml EXTRAIT DE PARFUM"
		prizeSz = "30ml"
	)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := e.pool.Exec(e.ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	str := func(q string, args ...any) string {
		t.Helper()
		var s *string
		if err := e.pool.QueryRow(e.ctx, q, args...).Scan(&s); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
		if s == nil {
			return "<null>"
		}
		return *s
	}
	exec(`INSERT INTO products(id,name) VALUES($1,'SPIN REFUND P1')`, prizeP)
	exec(`INSERT INTO product_variants(product_id,size,price,stock,sku,erp_slug,erp_category)
	      VALUES($1,$2,100000,0,'BNSPINR1','bn-spin-r1','OTHER')`, prizeP, prizeSz)
	exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,$3,5)`, e.outlet, prizeP, prizeSz)

	type priceRow struct {
		group, line, size string
		price             float64
	}
	var savedPrices []priceRow
	rows, err := e.pool.Query(e.ctx, `SELECT group_id::text, line, size, price::float8 FROM bundle_prices`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var r priceRow
		if err := rows.Scan(&r.group, &r.line, &r.size, &r.price); err != nil {
			t.Fatal(err)
		}
		savedPrices = append(savedPrices, r)
	}
	rows.Close()
	t.Cleanup(func() {
		if _, err := e.pool.Exec(e.ctx, `DELETE FROM bundle_prices`); err != nil {
			t.Errorf("cleanup: %v", err)
		}
		for _, r := range savedPrices {
			if _, err := e.pool.Exec(e.ctx, `INSERT INTO bundle_prices(group_id,line,size,price) VALUES($1::uuid,$2,$3,$4)`, r.group, r.line, r.size, r.price); err != nil {
				t.Errorf("cleanup: %v", err)
			}
		}
	})
	exec(`DELETE FROM bundle_prices`)
	exec(`INSERT INTO bundle_prices(line,size,price) VALUES('','120ml',795000),('EXTRAIT DE PARFUM','120ml',850000)`)

	svc := service.NewOrderService(e.pool)
	eng := syncpkg.New(e.pool, e.rd, svc, e.wr)
	eng.ContactKey = syncpkg.DeriveContactKey(e.key)
	h := New(e.rd, nil, auth.NewStore(e.pool), e.wr, svc, eng, nil)
	tok, err := auth.IssueAccess(e.key, time.Hour, cashier, "cashier", e.outlet, []string{"create_order", "process_refund"})
	if err != nil {
		t.Fatal(err)
	}
	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: e.key}))
	router.Post("/sync/batch", h.SyncBatch)
	router.Post("/orders", h.CreateOrder)
	call := func(path string, headers map[string]string, body any) (int, map[string]any, string) {
		t.Helper()
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("POST", path, bytes.NewReader(raw))
		r.Header.Set("Authorization", "Bearer "+tok)
		r.Header.Set("Content-Type", "application/json")
		for k, v := range headers {
			r.Header.Set(k, v)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		var out map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return w.Code, out, w.Body.String()
	}
	piece := func(group int, role, pid, name, size string, price, basis float64) map[string]any {
		return map[string]any{
			"productId": pid, "productName": name, "variantSize": size, "price": price, "quantity": 1,
			"subtotal": price, "bundleGroup": group, "bundleRole": role,
			"bundlePrice": 850000.0, "bundleBasisPrice": basis,
		}
	}
	var items []map[string]any
	for g := 1; g <= 3; g++ {
		items = append(items,
			piece(g, "large", e.champ, "CHAMPION", extFull, 675498, 1200000),
			piece(g, "atomizer", swapP, "ATOMIZER", atom, 140728, 300000),
			piece(g, "vial", e.champ, "CHAMPION", vialEXT, 33774, 60000))
	}

	exec(`UPDATE outlet_variant_stock SET stock=100 WHERE outlet_id=$1 AND product_id<>$2`, e.outlet, prizeP)
	spin, err := e.wr.CreatePromotion(e.ctx, write.Promotion{Name: "BN spin refund", Type: "spin_wheel", IsActive: true,
		SpinWheelConfig: &write.SpinWheelConfigInput{BundlesPerSpin: 2, Prizes: []write.SpinWheelPrizeInput{{ProductID: prizeP, VariantSize: prizeSz}}}})
	if err != nil {
		t.Fatal(err)
	}
	items = append(items, map[string]any{
		"productId": prizeP, "productName": "SPIN", "variantSize": prizeSz, "price": 0.0, "quantity": 1,
		"subtotal": 0.0, "isReward": true, "rewardPromotionId": spin,
	})
	orderUUID := "00000000-0000-4000-8f05-000000000001"
	code, _, raw := call("/orders", map[string]string{"Idempotency-Key": "bn-spin-refund-1"}, map[string]any{
		"orderUuid": orderUUID, "deviceId": device, "paymentMethod": "cash", "amountPaid": 2550000, "items": items,
	})
	if code != 201 {
		t.Fatalf("sale %d %s", code, raw)
	}
	oid := str(`SELECT id::text FROM orders WHERE order_uuid=$1`, orderUUID)
	if got := str(`SELECT count(DISTINCT refund_group)::text||'/'||min(refund_group) FROM order_items WHERE order_id=$1`, oid); got != "1/spin:"+spin+":1" {
		t.Fatalf("refund groups = %s, want one spin group", got)
	}
	stockOf := func() string {
		return str(`SELECT stock::text FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2 AND variant_size=$3`, e.outlet, prizeP, prizeSz)
	}
	stockBefore := stockOf()

	refundN := 0
	refund := func(lines ...int) map[string]any {
		t.Helper()
		refundN++
		its := []any{}
		for _, l := range lines {
			its = append(its, map[string]any{"lineNo": l, "quantity": 1})
		}
		p := map[string]any{"orderId": oid, "reason": "rusak", "deviceId": device,
			"orderUuid": fmt.Sprintf("00000000-0000-4000-8f05-1000000000%02d", refundN), "items": its}
		env := map[string]any{"v": 1, "outletId": e.outlet, "userId": cashier, "deviceId": device,
			"capturedAt": time.Now().UTC().Format(time.RFC3339Nano), "offlineMs": time.Hour.Milliseconds()}
		item := map[string]any{"type": "refund", "idempotencyKey": fmt.Sprintf("%s:spin-refund-%d", device, refundN), "payload": p, "envelope": env}
		code, out, raw := call("/sync/batch", nil, map[string]any{"items": []any{item}})
		if code != 200 {
			t.Fatalf("batch %d %s", code, raw)
		}
		return out["data"].(map[string]any)["results"].([]any)[0].(map[string]any)
	}
	wantSplit := func(name string, res map[string]any) {
		t.Helper()
		if res["status"] != "error" || res["code"] != "rejected" || res["retryable"] != false {
			t.Fatalf("%s: want a non-retryable rejection, got %v", name, res)
		}
	}

	t.Run("spin_refund_all_or_nothing", func(t *testing.T) {
		wantSplit("one bundle", refund(0, 1, 2))
		wantSplit("prize alone", refund(9))
		if got := str(`SELECT count(*)::text FROM order_refunds WHERE order_id=$1`, oid); got != "0" {
			t.Fatalf("refused refunds left %s refund rows", got)
		}
		if res := refund(0, 1, 2, 3, 4, 5, 6, 7, 8, 9); res["status"] != "ok" {
			t.Fatalf("full refund: %v", res)
		}
		var before, after int
		if _, err := fmt.Sscan(stockBefore, &before); err != nil {
			t.Fatal(err)
		}
		if _, err := fmt.Sscan(stockOf(), &after); err != nil {
			t.Fatal(err)
		}
		if after != before+1 {
			t.Errorf("prize stock = %d, want %d+1", after, before)
		}
		if got := str(`SELECT count(*)::text FROM stock_movements WHERE kind='refund' AND product_id=$1`, prizeP); got != "1" {
			t.Errorf("refund movements for the prize = %s, want 1", got)
		}
		if got := str(`SELECT count(*)::text FROM promo_reward_grants WHERE promotion_id=$1`, spin); got != "1" {
			t.Errorf("grants = %s, want 1 (unchanged by the refund)", got)
		}
	})
}
