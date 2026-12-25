package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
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

// spinWheelSaleSubtests: the server sale path for Spin Wheel prize lines (online 422, offline
// keep-and-flag, Rp0 pricing, grants, order_items.reward_promotion_id). Runs inside TestBundlesPostgres
// after bundleSaleSubtests, reusing its cashier, swap atomizer and bundle prices; sets its own stock.
func spinWheelSaleSubtests(t *testing.T, e bundleEnv) {
	const (
		cashier = "00000000-0000-4000-8f00-000000000021"
		swapP   = "00000000-0000-4000-8f00-0000000000c3"
		device  = "00000000-0000-4000-8f00-0000000000d1"
		p1      = "00000000-0000-4000-8f00-0000000000f1"
		p2      = "00000000-0000-4000-8f00-0000000000f2"
		extFull = "120ml EXTRAIT DE PARFUM"
		atom    = "10ml ATOMIZER"
		vialEXT = "2ml EXTRAIT DE PARFUM"
		p1Size  = "30ml"
		p2Size  = "50ml"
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
	exec(`INSERT INTO products(id,name) VALUES($1,'SPIN P1'),($2,'SPIN P2')`, p1, p2)
	exec(`INSERT INTO product_variants(product_id,size,price,stock,sku,erp_slug,erp_category)
	      VALUES($1,$2,100000,0,'BNSPIN1','bn-spin-1','OTHER'),($3,$4,150000,0,'BNSPIN2','bn-spin-2','OTHER')`, p1, p1Size, p2, p2Size)
	exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock)
	      VALUES($1,$2,$3,5),($1,$4,$5,5)`, e.outlet, p1, p1Size, p2, p2Size)
	// Leave the shared BN database as found: later subtests rely on the earlier bundle prices and stock.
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
	type stockRow struct {
		pid, size string
		stock     int
	}
	var savedStock []stockRow
	rows, err = e.pool.Query(e.ctx, `SELECT product_id::text, variant_size, stock FROM outlet_variant_stock WHERE outlet_id=$1`, e.outlet)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var r stockRow
		if err := rows.Scan(&r.pid, &r.size, &r.stock); err != nil {
			t.Fatal(err)
		}
		savedStock = append(savedStock, r)
	}
	rows.Close()
	t.Cleanup(func() {
		q := func(sql string, args ...any) {
			if _, err := e.pool.Exec(e.ctx, sql, args...); err != nil {
				t.Errorf("cleanup %q: %v", sql, err)
			}
		}
		q(`DELETE FROM bundle_prices`)
		for _, r := range savedPrices {
			q(`INSERT INTO bundle_prices(group_id,line,size,price) VALUES($1::uuid,$2,$3,$4)`, r.group, r.line, r.size, r.price)
		}
		for _, r := range savedStock {
			q(`UPDATE outlet_variant_stock SET stock=$4 WHERE outlet_id=$1 AND product_id=$2 AND variant_size=$3`, e.outlet, r.pid, r.size, r.stock)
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

	seq := 0
	setStock := func() {
		exec(`UPDATE outlet_variant_stock SET stock=100 WHERE outlet_id=$1 AND product_id<>ALL($2)`, e.outlet, []string{p1, p2})
		exec(`UPDATE outlet_variant_stock SET stock=5 WHERE outlet_id=$1 AND product_id=ANY($2)`, e.outlet, []string{p1, p2})
	}
	stock := func(pid, size string) string {
		return str(`SELECT stock::text FROM outlet_variant_stock WHERE outlet_id=$1 AND product_id=$2 AND variant_size=$3`, e.outlet, pid, size)
	}
	piece := func(group int, role, pid, name, size string, price, basis float64) map[string]any {
		return map[string]any{
			"productId": pid, "productName": name, "variantSize": size, "price": price, "quantity": 1,
			"subtotal": price, "bundleGroup": group, "bundleRole": role,
			"bundlePrice": 850000.0, "bundleBasisPrice": basis,
		}
	}
	// n Champion bundles (EXT 120ml + swap atomizer + EXT 2ml), groups 1..n, sold at 850000 each.
	bundleLines := func(n int) []map[string]any {
		var out []map[string]any
		for g := 1; g <= n; g++ {
			out = append(out,
				piece(g, "large", e.champ, "CHAMPION", extFull, 675498, 1200000),
				piece(g, "atomizer", swapP, "ATOMIZER", atom, 140728, 300000),
				piece(g, "vial", e.champ, "CHAMPION", vialEXT, 33774, 60000))
		}
		return out
	}
	prize := func(pid, size string, qty int, price float64, promo string) map[string]any {
		return map[string]any{
			"productId": pid, "productName": "SPIN", "variantSize": size, "price": price, "quantity": qty,
			"subtotal": price * float64(qty), "isReward": true, "rewardPromotionId": promo,
		}
	}
	sale := func(items []map[string]any, total float64) map[string]any {
		seq++
		return map[string]any{
			"orderUuid": fmt.Sprintf("00000000-0000-4000-8f04-%012d", seq), "deviceId": device,
			"paymentMethod": "cash", "amountPaid": total, "items": items,
		}
	}
	online := func(p map[string]any) (int, string) {
		code, _, raw := call("/orders", map[string]string{"Idempotency-Key": "bn-spin-" + p["orderUuid"].(string)}, p)
		return code, raw
	}
	syncSale := func(p map[string]any) {
		t.Helper()
		env := map[string]any{"v": 1, "outletId": e.outlet, "userId": cashier, "deviceId": device,
			"capturedAt": time.Now().UTC().Format(time.RFC3339Nano), "offlineMs": time.Hour.Milliseconds()}
		item := map[string]any{"type": "order", "idempotencyKey": device + ":" + p["orderUuid"].(string), "payload": p, "envelope": env}
		code, out, raw := call("/sync/batch", nil, map[string]any{"items": []any{item}})
		if code != 200 {
			t.Fatalf("batch %d %s", code, raw)
		}
		if res := out["data"].(map[string]any)["results"].([]any)[0].(map[string]any); res["status"] != "ok" {
			t.Fatalf("sale not ok: %v", res)
		}
	}
	orderID := func(p map[string]any) string {
		return str(`SELECT id::text FROM orders WHERE order_uuid=$1`, p["orderUuid"].(string))
	}
	orders := func(p map[string]any) string {
		return str(`SELECT count(*)::text FROM orders WHERE order_uuid=$1`, p["orderUuid"].(string))
	}
	grants := func(promo string) string {
		return str(`SELECT count(*)::text FROM promo_reward_grants WHERE promotion_id=$1`, promo)
	}
	newSpin := func(min *float64, prizes ...write.SpinWheelPrizeInput) string {
		t.Helper()
		id, err := e.wr.CreatePromotion(e.ctx, write.Promotion{Name: "BN spin " + fmt.Sprint(seq), Type: "spin_wheel", MinPurchase: min, IsActive: true,
			SpinWheelConfig: &write.SpinWheelConfigInput{BundlesPerSpin: 2, Prizes: prizes}})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	p1Prize := write.SpinWheelPrizeInput{ProductID: p1, VariantSize: p1Size}
	const rewardInvalid = "Hadiah promo tidak valid"

	t.Run("spin_online_ok", func(t *testing.T) {
		setStock()
		s := newSpin(nil, p1Prize)
		p := sale(append(bundleLines(2), prize(p1, p1Size, 1, 0, s)), 1700000)
		if code, raw := online(p); code != 201 {
			t.Fatalf("got %d %s", code, raw)
		}
		oid := orderID(p)
		if got := str(`SELECT price::text||'/'||subtotal::text||'/'||reward_promotion_id::text FROM order_items WHERE order_id=$1 AND product_id=$2`, oid, p1); got != "0.00/0.00/"+s {
			t.Errorf("prize line = %s", got)
		}
		if got := str(`SELECT count(*)::text||'/'||min(reward_price)::text||'/'||min(reward_value)::text FROM promo_reward_grants WHERE order_id=$1 AND promotion_id=$2`, oid, s); got != "1/0.00/100000.00" {
			t.Errorf("grants = %s", got)
		}
		if got := stock(p1, p1Size); got != "4" {
			t.Errorf("prize stock = %s, want 4", got)
		}
		if got := str(`SELECT discount_warning::text FROM orders WHERE id=$1`, oid); got != "false" {
			t.Errorf("discount_warning = %s", got)
		}
		if got := str(`SELECT count(*)::text FROM order_items WHERE order_id=$1 AND reward_promotion_id IS NOT NULL`, oid); got != "1" {
			t.Errorf("%s lines carry a reward_promotion_id, want only the prize", got)
		}
	})

	t.Run("spin_prize_value_uses_outlet_price", func(t *testing.T) {
		setStock()
		exec(`INSERT INTO outlet_variant_price(outlet_id,product_id,variant_size,price) VALUES($1,$2,$3,90000)`, e.outlet, p1, p1Size)
		defer exec(`DELETE FROM outlet_variant_price WHERE outlet_id=$1 AND product_id=$2 AND variant_size=$3`, e.outlet, p1, p1Size)
		s := newSpin(nil, p1Prize)
		p := sale(append(bundleLines(2), prize(p1, p1Size, 1, 0, s)), 1700000)
		if code, raw := online(p); code != 201 {
			t.Fatalf("got %d %s", code, raw)
		}
		if got := str(`SELECT full_price::text||'/'||reward_price::text FROM promo_reward_grants WHERE order_id=$1 AND promotion_id=$2`, orderID(p), s); got != "90000.00/0.00" {
			t.Errorf("grant full/reward price = %s, want the outlet price and Rp0", got)
		}
	})

	t.Run("spin_online_client_price_forced_zero", func(t *testing.T) {
		setStock()
		s := newSpin(nil, p1Prize)
		p := sale(append(bundleLines(2), prize(p1, p1Size, 1, 5000, s)), 1700000)
		if code, raw := online(p); code != 201 {
			t.Fatalf("got %d %s", code, raw)
		}
		oid := orderID(p)
		if got := str(`SELECT price::text||'/'||subtotal::text FROM order_items WHERE order_id=$1 AND product_id=$2`, oid, p1); got != "0.00/0.00" {
			t.Errorf("prize line = %s", got)
		}
		if got := str(`SELECT total::text FROM orders WHERE id=$1`, oid); got != "1700000.00" {
			t.Errorf("total = %s, want the sale without the prize", got)
		}
	})

	reject := func(t *testing.T, p map[string]any) {
		t.Helper()
		code, raw := online(p)
		if code != 422 || !strings.Contains(raw, rewardInvalid) {
			t.Fatalf("got %d %s", code, raw)
		}
		if orders(p) != "0" || stock(p1, p1Size) != "5" || stock(p2, p2Size) != "5" {
			t.Errorf("a refused sale left effects: orders=%s p1=%s p2=%s", orders(p), stock(p1, p1Size), stock(p2, p2Size))
		}
	}

	t.Run("spin_online_too_many_prizes_422", func(t *testing.T) {
		setStock()
		s := newSpin(nil, p1Prize)
		reject(t, sale(append(bundleLines(2), prize(p1, p1Size, 2, 0, s)), 1700000))
		if grants(s) != "0" {
			t.Errorf("grants = %s, want 0", grants(s))
		}
	})

	t.Run("spin_online_not_on_list_422", func(t *testing.T) {
		setStock()
		s := newSpin(nil, p1Prize)
		reject(t, sale(append(bundleLines(2), prize(p2, p2Size, 1, 0, s)), 1700000))
	})

	t.Run("spin_online_below_min_422", func(t *testing.T) {
		setStock()
		min := 10000000.0
		s := newSpin(&min, p1Prize)
		reject(t, sale(append(bundleLines(2), prize(p1, p1Size, 1, 0, s)), 1700000))
	})

	t.Run("spin_online_prize_price_cannot_meet_min", func(t *testing.T) {
		// 2 bundles = 1,700,000. A prize sent at 300000 lifts the client subtotal to 2,000,000, but only
		// the paid part counts toward the spin minimum.
		setStock()
		min := 1900000.0
		s := newSpin(&min, p1Prize)
		reject(t, sale(append(bundleLines(2), prize(p1, p1Size, 1, 300000, s)), 1700000))
		// control: the same minimum met by the bundles alone is honoured
		min = 1700000.0
		s = newSpin(&min, p1Prize)
		p := sale(append(bundleLines(2), prize(p1, p1Size, 1, 0, s)), 1700000)
		if code, raw := online(p); code != 201 {
			t.Fatalf("control sale: %d %s", code, raw)
		}
	})

	keptAndFlagged := func(t *testing.T, p map[string]any, s string) {
		t.Helper()
		syncSale(p)
		oid := orderID(p)
		if got := str(`SELECT count(*)::text FROM order_items WHERE order_id=$1 AND product_id=$2 AND reward_promotion_id=$3`, oid, p1, s); got != "1" {
			t.Errorf("prize line kept = %s, want 1", got)
		}
		if got := grants(s); got != "1" {
			t.Errorf("grants = %s, want 1", got)
		}
		if got := stock(p1, p1Size); got != "4" {
			t.Errorf("prize stock = %s, want 4", got)
		}
		if got := str(`SELECT discount_warning_reason FROM orders WHERE id=$1`, oid); !strings.Contains(got, "spin_wheel_invalid") {
			t.Errorf("reason = %s", got)
		}
	}

	t.Run("spin_offline_zero_spins_keeps_prize", func(t *testing.T) {
		setStock()
		s := newSpin(nil, p1Prize)
		keptAndFlagged(t, sale(append(bundleLines(1), prize(p1, p1Size, 1, 0, s)), 850000), s)
	})

	t.Run("spin_offline_inactive_keeps_prize", func(t *testing.T) {
		setStock()
		s := newSpin(nil, p1Prize)
		exec(`UPDATE promotions SET is_active=false WHERE id=$1`, s)
		keptAndFlagged(t, sale(append(bundleLines(2), prize(p1, p1Size, 1, 0, s)), 1700000), s)
	})

	t.Run("spin_offline_stripped_bundles_zero_spins", func(t *testing.T) {
		setStock()
		s := newSpin(nil, p1Prize)
		items := bundleLines(2)
		items[0]["bundleRole"] = "nonsense" // structurally invalid: the bundle fields are stripped
		keptAndFlagged(t, sale(append(items, prize(p1, p1Size, 1, 0, s)), 1700000), s)
	})

	t.Run("bxgy_line_stores_reward_promotion_id", func(t *testing.T) {
		setStock()
		id, err := e.wr.CreatePromotion(e.ctx, write.Promotion{Name: "BN BXGY", Type: "buy_x_get_y", IsActive: true,
			BXGYConfig: &write.BXGYConfigInput{BuyQuantity: 1, GetQuantity: 1, BuyProductIDs: []string{e.champ}, GetProductIDs: []string{p2},
				GetDiscountKind: "percentage", GetDiscountValue: 50}})
		if err != nil {
			t.Fatal(err)
		}
		reward := prize(p2, p2Size, 1, 75000, id)
		paid := map[string]any{"productId": e.champ, "productName": "CHAMPION", "variantSize": extFull, "price": 1200000, "quantity": 1, "subtotal": 1200000}
		p := sale([]map[string]any{paid, reward}, 1275000)
		p["promotionId"] = id
		if code, raw := online(p); code != 201 {
			t.Fatalf("got %d %s", code, raw)
		}
		oid := orderID(p)
		if got := str(`SELECT reward_promotion_id::text FROM order_items WHERE order_id=$1 AND product_id=$2`, oid, p2); got != id {
			t.Errorf("reward line reward_promotion_id = %s, want %s", got, id)
		}
		if got := str(`SELECT count(*)::text FROM order_items WHERE order_id=$1 AND reward_promotion_id IS NULL`, oid); got != "1" {
			t.Errorf("paid line must keep a NULL reward_promotion_id (%s null lines)", got)
		}
		if got := str(`SELECT o.total::text||'/'||i.refund_group FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.order_id=$1 AND i.product_id=$2`, oid, p2); got != "1275000.00/bxgy:"+id+":1" {
			t.Errorf("total/refund group = %s", got)
		}
		if got := grants(id); got != "1" {
			t.Errorf("grants = %s, want 1", got)
		}
	})
}
