package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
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

// spinWheelReportSubtests: the Hadiah Promo report reads prize units net of returned units, carries the
// promo type and filters on it. Sales and refunds go through the real /orders and /sync/batch refund
// routes; only order G (the proportional 1-of-2 case, which the refund path refuses to split) and the
// scope outlet R2 are SQL-built. Runs before spinWheelSaleSubtests: it sets its own bundle prices and
// stock, and switches its two promotions off again before returning so later subtests see them inactive.
func spinWheelReportSubtests(t *testing.T, e bundleEnv) {
	const (
		cashier = "00000000-0000-4000-8f00-000000000021"
		swapP   = "00000000-0000-4000-8f00-0000000000c3"
		device  = "00000000-0000-4000-8f00-0000000000d1"
		outR2   = "00000000-0000-4000-8f06-0000000000a2"
		prizeP  = "00000000-0000-4000-8f06-0000000000e1"
		buyP    = "00000000-0000-4000-8f06-0000000000e2"
		getP    = "00000000-0000-4000-8f06-0000000000e3"
		looseP  = "00000000-0000-4000-8f06-0000000000e4"
		bxgy    = "00000000-0000-4000-8f06-0000000000b1"
		extFull = "120ml EXTRAIT DE PARFUM"
		atom    = "10ml ATOMIZER"
		vialEXT = "2ml EXTRAIT DE PARFUM"
		prizeSz = "30ml"
		buySz   = "100ml"
		getSz   = "110ml"
		looseSz = "50ml"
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
	flt := func(q string, args ...any) float64 {
		t.Helper()
		var f float64
		if err := e.pool.QueryRow(e.ctx, q, args...).Scan(&f); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
		return f
	}

	// Products, bundle prices and stock of this fixture. Prices are saved and put back at the end of
	// TestBundlesPostgres, like the other spin subtests.
	for _, p := range []struct {
		id, name, size, sku string
		price               int
	}{
		{prizeP, "RPT PRIZE", prizeSz, "BNRPTP", 100000}, {buyP, "RPT BUY", buySz, "BNRPTB", 100000},
		{getP, "RPT GET", getSz, "BNRPTG", 110000}, {looseP, "RPT LOOSE", looseSz, "BNRPTL", 40000},
	} {
		exec(`INSERT INTO products(id,name) VALUES($1,$2)`, p.id, p.name)
		exec(`INSERT INTO product_variants(product_id,size,price,stock,sku,erp_slug,erp_category) VALUES($1,$2,$3,0,$4,$5,'OTHER')`,
			p.id, p.size, p.price, p.sku, "bn-"+p.sku)
		exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,$3,100)`, e.outlet, p.id, p.size)
	}
	exec(`UPDATE outlet_variant_stock SET stock=100 WHERE outlet_id=$1`, e.outlet)
	type priceRow struct {
		group, line, size string
		price             float64
	}
	var savedPrices []priceRow
	prow, err := e.pool.Query(e.ctx, `SELECT group_id::text, line, size, price::float8 FROM bundle_prices`)
	if err != nil {
		t.Fatal(err)
	}
	for prow.Next() {
		var r priceRow
		if err := prow.Scan(&r.group, &r.line, &r.size, &r.price); err != nil {
			t.Fatal(err)
		}
		savedPrices = append(savedPrices, r)
	}
	prow.Close()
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

	spin, err := e.wr.CreatePromotion(e.ctx, write.Promotion{Name: "BN report spin", Type: "spin_wheel", IsActive: true,
		SpinWheelConfig: &write.SpinWheelConfigInput{BundlesPerSpin: 2, Prizes: []write.SpinWheelPrizeInput{{ProductID: prizeP, VariantSize: prizeSz}}}})
	if err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO promotions(id,name,type,value,bxgy_config) VALUES($1,'BN report bxgy','buy_x_get_y',0,$2::jsonb)`, bxgy,
		fmt.Sprintf(`{"buyQuantity":1,"getQuantity":1,"buyProductIds":["%s"],"getProductIds":["%s"],"getDiscountKind":"percentage","getDiscountValue":50}`, buyP, getP))
	// Both promotions stay active for spinWheelSaleSubtests otherwise: switch them off when this
	// function returns (a t.Cleanup on the parent would only run when the whole test ends).
	defer func() {
		if _, err := e.pool.Exec(e.ctx, `UPDATE promotions SET is_active=false WHERE id IN ($1,$2)`, spin, bxgy); err != nil {
			t.Errorf("deactivate report promotions: %v", err)
		}
	}()

	// The real sale and refund routes.
	svc := service.NewOrderService(e.pool)
	eng := syncpkg.New(e.pool, e.rd, svc, e.wr)
	eng.ContactKey = syncpkg.DeriveContactKey(e.key)
	h := New(e.rd, nil, auth.NewStore(e.pool), e.wr, svc, eng, nil)
	tok, err := auth.IssueAccess(e.key, time.Hour, cashier, "cashier", e.outlet, []string{"create_order", "process_refund"})
	if err != nil {
		t.Fatal(err)
	}
	mk := func(role, outlet string) string {
		t.Helper()
		tk, err := auth.IssueAccess(e.key, time.Hour, cashier, role, outlet, []string{"view_reports"})
		if err != nil {
			t.Fatal(err)
		}
		return tk
	}
	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: e.key}))
	router.Post("/sync/batch", h.SyncBatch)
	router.Post("/orders", h.CreateOrder)
	router.Get("/promo-reward-grants", h.PromoRewardGrants)
	serve := func(method, path, token string, headers map[string]string, body any) (int, map[string]any, string) {
		t.Helper()
		var raw []byte
		if body != nil {
			var err error
			if raw, err = json.Marshal(body); err != nil {
				t.Fatal(err)
			}
		}
		r := httptest.NewRequest(method, path, bytes.NewReader(raw))
		r.Header.Set("Authorization", "Bearer "+token)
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
	bundles := func(n int) []map[string]any {
		var items []map[string]any
		for g := 1; g <= n; g++ {
			items = append(items,
				piece(g, "large", e.champ, "CHAMPION", extFull, 675498, 1200000),
				piece(g, "atomizer", swapP, "ATOMIZER", atom, 140728, 300000),
				piece(g, "vial", e.champ, "CHAMPION", vialEXT, 33774, 60000))
		}
		return items
	}
	paid := func(pid, size string, price float64) map[string]any {
		return map[string]any{"productId": pid, "productName": "RPT", "variantSize": size, "price": price, "quantity": 1, "subtotal": price}
	}
	reward := func(pid, size string, qty int, price float64, promo string) map[string]any {
		return map[string]any{"productId": pid, "productName": "RPT", "variantSize": size, "price": price, "quantity": qty,
			"subtotal": price * float64(qty), "isReward": true, "rewardPromotionId": promo}
	}
	saleN := 0
	// sell posts a real sale and returns the order id. spin prize lines are Rp0; amountPaid = the total.
	sell := func(total float64, extra map[string]any, items ...[]map[string]any) string {
		t.Helper()
		saleN++
		var all []map[string]any
		for _, it := range items {
			all = append(all, it...)
		}
		uid := fmt.Sprintf("00000000-0000-4000-8f06-0000000001%02d", saleN)
		body := map[string]any{"orderUuid": uid, "deviceId": device, "paymentMethod": "cash", "amountPaid": total, "items": all}
		for k, v := range extra {
			body[k] = v
		}
		code, _, raw := serve(http.MethodPost, "/orders", tok, map[string]string{"Idempotency-Key": fmt.Sprintf("bn-report-sale-%d", saleN)}, body)
		if code != 201 {
			t.Fatalf("sale %d: %d %s", saleN, code, raw)
		}
		return str(`SELECT id::text FROM orders WHERE order_uuid=$1`, uid)
	}
	refundN := 0
	// refund returns the listed order lines (lineNo -> quantity) through the real sync refund route.
	refund := func(oid string, lines map[int]int) map[string]any {
		t.Helper()
		refundN++
		its := []any{}
		for l, q := range lines {
			its = append(its, map[string]any{"lineNo": l, "quantity": q})
		}
		p := map[string]any{"orderId": oid, "reason": "rusak", "deviceId": device,
			"orderUuid": fmt.Sprintf("00000000-0000-4000-8f06-2000000000%02d", refundN), "items": its}
		env := map[string]any{"v": 1, "outletId": e.outlet, "userId": cashier, "deviceId": device,
			"capturedAt": time.Now().UTC().Format(time.RFC3339Nano), "offlineMs": time.Hour.Milliseconds()}
		item := map[string]any{"type": "refund", "idempotencyKey": fmt.Sprintf("%s:report-refund-%d", device, refundN), "payload": p, "envelope": env}
		code, out, raw := serve(http.MethodPost, "/sync/batch", tok, nil, map[string]any{"items": []any{item}})
		if code != 200 {
			t.Fatalf("batch %d %s", code, raw)
		}
		res := out["data"].(map[string]any)["results"].([]any)[0].(map[string]any)
		if res["status"] != "ok" {
			t.Fatalf("refund of %s: %v", oid, res)
		}
		return res
	}
	lines := func(from, to int) map[int]int {
		m := map[int]int{}
		for l := from; l <= to; l++ {
			m[l] = 1
		}
		return m
	}
	status := func(oid string) string { return str(`SELECT status FROM orders WHERE id=$1`, oid) }
	num := func(v any) float64 { f, _ := v.(float64); return f }

	admin := mk("admin", "")
	get := func(tk, path string) (int, map[string]any) {
		t.Helper()
		code, out, _ := serve(http.MethodGet, path, tk, nil, nil)
		return code, out
	}
	report := func(query string) map[string]any {
		t.Helper()
		code, out := get(admin, "/promo-reward-grants?outletId="+e.outlet+query)
		if code != 200 {
			t.Fatalf("report %q: %d", query, code)
		}
		return out
	}
	// The outlet already holds grants from earlier subtests: read the report first and compare deltas.
	base, baseSpin := report("")["summary"].(map[string]any), report("&promotionType=spin_wheel")["summary"].(map[string]any)

	// A: 4 bundles + 2 spin prizes on one line (lines 0-12) + a BXGY buy and reward (13, 14). Refund the spin group.
	aID := sell(4*850000+100000+55000, map[string]any{"promotionId": bxgy},
		bundles(4), []map[string]any{reward(prizeP, prizeSz, 2, 0, spin), paid(buyP, buySz, 100000), reward(getP, getSz, 1, 55000, bxgy)})
	aSpin := lines(0, 11)
	aSpin[12] = 2
	refund(aID, aSpin)
	// B: 2 bundles + 1 prize, never refunded. C: 4 bundles + 2 prizes, never refunded.
	bID := sell(2*850000, nil, bundles(2), []map[string]any{reward(prizeP, prizeSz, 1, 0, spin)})
	cID := sell(4*850000, nil, bundles(4), []map[string]any{reward(prizeP, prizeSz, 2, 0, spin)})
	// D: a BXGY group (lines 0, 1) + one loose paid line (2). Refund the whole group.
	dID := sell(100000+55000+40000, map[string]any{"promotionId": bxgy},
		[]map[string]any{paid(buyP, buySz, 100000), reward(getP, getSz, 1, 55000, bxgy), paid(looseP, looseSz, 40000)})
	refund(dID, lines(0, 1))
	// E: 2 bundles + 1 prize + a loose paid line (7). Refund the spin group, then make the prize line look
	// like a pre-0115 one (no reward_promotion_id): its return can no longer be matched and counts gross.
	eID := sell(2*850000+40000, nil, bundles(2), []map[string]any{reward(prizeP, prizeSz, 1, 0, spin), paid(looseP, looseSz, 40000)})
	refund(eID, lines(0, 6))
	exec(`UPDATE order_items SET reward_promotion_id=NULL WHERE order_id=$1 AND reward_promotion_id IS NOT NULL`, eID)
	// F: 2 bundles + 1 prize + a PAID line of the very same variant as the prize (7). Return the paid line:
	// it must never be taken off the prize.
	fID := sell(2*850000+100000, nil, bundles(2), []map[string]any{reward(prizeP, prizeSz, 1, 0, spin), paid(prizeP, prizeSz, 100000)})
	refund(fID, map[int]int{7: 1})
	for name, want := range map[string]struct{ id, status string }{"A": {aID, "partially_refunded"}, "B": {bID, "completed"}, "C": {cID, "completed"},
		"D": {dID, "partially_refunded"}, "E": {eID, "partially_refunded"}, "F": {fID, "partially_refunded"}} {
		if got := status(want.id); got != want.status {
			t.Fatalf("order %s status = %s, want %s", name, got, want.status)
		}
	}

	// G: SQL-built, proportional coverage only. The real refund path refuses to return 1 of 2 units of a
	// grouped line, so this one hand-inserts the order_refund_items row: 2 BXGY units of 60000 each, 1 returned.
	var user string
	if err := e.pool.QueryRow(e.ctx, `SELECT id::text FROM users LIMIT 1`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	sqlOrder := func(outlet string, seq int, status string, promo, size string, qty int, value float64) (id, itemID string) {
		t.Helper()
		id = fmt.Sprintf("00000000-0000-4000-8f06-0000000002%02d", seq)
		num := fmt.Sprintf("BNRPT-%d", seq)
		exec(`INSERT INTO orders(id,order_uuid,order_number,idempotency_key,outlet_id,cashier_id,cashier_name,subtotal,total,payment_method,status,created_at)
			VALUES($1,$1,$2,$2,$3,$4,'BN',1000,1000,'cash',$5,now())`, id, num, outlet, user, status)
		if err := e.pool.QueryRow(e.ctx, `INSERT INTO order_items(order_id,product_id,product_name,variant_size,price,quantity,subtotal,reward_promotion_id)
			VALUES($1,$2,'RPT',$3,0,$4,0,$5) RETURNING id::text`, id, getP, size, qty, promo).Scan(&itemID); err != nil {
			t.Fatal(err)
		}
		for i := 0; i < qty; i++ {
			exec(`INSERT INTO promo_reward_grants(order_id,promotion_id,product_id,product_name,variant_size,full_price,reward_price,reward_value)
				VALUES($1,$2,$3,'RPT',$4,$5,0,$5)`, id, promo, getP, size, value)
		}
		return id, itemID
	}
	gID, gItem := sqlOrder(e.outlet, 1, "partially_refunded", bxgy, getSz, 2, 60000)
	var rid string
	if err := e.pool.QueryRow(e.ctx, `INSERT INTO order_refunds(order_id,outlet_id,seq,scope,amount,computed_amount,payment_method,reason,ledger_document_key)
		VALUES($1,$2,1,'partial',0,0,'cash','rusak','bn-report-refund-g') RETURNING id::text`, gID, e.outlet).Scan(&rid); err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO order_refund_items(refund_id,order_item_id,quantity,amount,restocked) VALUES($1,$2,1,0,true)`, rid, gItem)
	// Two statuses the report must keep out, whatever their grants: fully refunded and cancelled (voided).
	sqlOrder(e.outlet, 2, "refunded", spin, prizeSz, 3, 100000)
	sqlOrder(e.outlet, 3, "cancelled", spin, prizeSz, 3, 100000)

	// What the report must show. Expected values come from the grants themselves, not from the report.
	spinVal := flt(`SELECT COALESCE(sum(reward_value),0)::float8 FROM promo_reward_grants WHERE promotion_id=$1 AND order_id = ANY($2::uuid[])`,
		spin, []string{bID, cID, eID, fID})
	aBxgyVal := flt(`SELECT sum(reward_value)::float8 FROM promo_reward_grants WHERE promotion_id=$1 AND order_id=$2`, bxgy, aID)
	bxgyVal := aBxgyVal + 60000 // A's one reward unit + G's remaining unit at half of 120000
	// S: B 1 + C 2 + E 1 (legacy, gross) + F 1 (paid return ignored) = 5; A's 2 returned units are gone.
	const spinUnits = 5
	const bxgyUnits = 2 // A's reward + G's remaining unit; D's group was returned whole

	delta := func(now, before map[string]any, key string) float64 { return num(now[key]) - num(before[key]) }

	t.Run("spin_report_net_of_returns", func(t *testing.T) {
		out := report("")
		sum := out["summary"].(map[string]any)
		if d := delta(sum, base, "totalItems"); d != spinUnits+bxgyUnits {
			t.Errorf("totalItems delta %v, want %d", d, spinUnits+bxgyUnits)
		}
		if d := delta(sum, base, "totalOrders"); d != 6 { // B C E F (spin) + A G (BXGY)
			t.Errorf("totalOrders delta %v, want 6", d)
		}
		if d := delta(sum, base, "totalValue"); d != spinVal+bxgyVal {
			t.Errorf("totalValue delta %v, want %v", d, spinVal+bxgyVal)
		}
		byType := map[string]map[string]any{}
		for _, b := range sum["byPromotion"].([]any) {
			m := b.(map[string]any)
			byType[m["promotionId"].(string)] = m
		}
		if m := byType[spin]; num(m["items"]) != spinUnits || num(m["value"]) != spinVal || m["promotionType"] != "spin_wheel" {
			t.Errorf("byPromotion spin %v, want items %d value %v spin_wheel", m, spinUnits, spinVal)
		}
		if m := byType[bxgy]; num(m["items"]) != bxgyUnits || num(m["value"]) != bxgyVal || m["promotionType"] != "buy_x_get_y" {
			t.Errorf("byPromotion bxgy %v, want items %d value %v buy_x_get_y", m, bxgyUnits, bxgyVal)
		}
		for _, b := range sum["byProduct"].([]any) {
			if _, has := b.(map[string]any)["promotionType"]; has {
				t.Errorf("product breakdown carries a promo type: %v", b)
			}
		}

		// Rows of the two promotions, keyed by order and promo.
		type rowKey struct{ order, promo string }
		rows := map[rowKey]map[string]any{}
		all, _ := json.Marshal(out["data"])
		var list []map[string]any
		_ = json.Unmarshal(all, &list)
		for _, m := range list {
			if p := m["promotionId"]; p == spin || p == bxgy {
				rows[rowKey{m["orderId"].(string), p.(string)}] = m
			}
		}
		want := map[rowKey]struct {
			qty   float64
			value float64
		}{
			{bID, spin}: {1, 100000}, {cID, spin}: {2, 200000}, {eID, spin}: {1, 100000}, {fID, spin}: {1, 100000},
			{aID, bxgy}: {1, aBxgyVal}, {gID, bxgy}: {1, 60000},
		}
		if len(rows) != len(want) {
			t.Errorf("rows of the two promotions = %d, want %d: %v", len(rows), len(want), rows)
		}
		for k, w := range want {
			m := rows[k]
			if m == nil {
				t.Errorf("row %v missing", k)
				continue
			}
			if num(m["quantity"]) != w.qty || num(m["valueGivenAway"]) != w.value {
				t.Errorf("row %v = quantity %v value %v, want %v / %v", k, m["quantity"], m["valueGivenAway"], w.qty, w.value)
			}
		}
		if _, still := rows[rowKey{aID, spin}]; still {
			t.Error("A's returned spin row is still listed")
		}
		if _, still := rows[rowKey{dID, bxgy}]; still {
			t.Error("D's BXGY group was returned whole but its row is still listed")
		}
	})

	t.Run("spin_report_type_filter", func(t *testing.T) {
		out := report("&promotionType=spin_wheel")
		sum := out["summary"].(map[string]any)
		if d := delta(sum, baseSpin, "totalItems"); d != spinUnits {
			t.Errorf("spin_wheel totalItems delta %v, want %d", d, spinUnits)
		}
		if d := delta(sum, baseSpin, "totalOrders"); d != 4 {
			t.Errorf("spin_wheel totalOrders delta %v, want 4", d)
		}
		if d := delta(sum, baseSpin, "totalValue"); d != spinVal {
			t.Errorf("spin_wheel totalValue delta %v, want %v", d, spinVal)
		}
		// byPromotion: only spin promotions, ours at 5 units. byProduct: the prize variant carries them; no BXGY product.
		for _, b := range sum["byPromotion"].([]any) {
			m := b.(map[string]any)
			if m["promotionType"] != "spin_wheel" || m["promotionId"] == bxgy {
				t.Errorf("non-spin promotion under the spin filter: %v", m)
			}
			if m["promotionId"] == spin && (num(m["items"]) != spinUnits || num(m["value"]) != spinVal) {
				t.Errorf("spin promotion breakdown %v, want items %d value %v", m, spinUnits, spinVal)
			}
		}
		sawPrize := false
		for _, b := range sum["byProduct"].([]any) {
			m := b.(map[string]any)
			if m["productId"] == getP {
				t.Errorf("BXGY product under the spin filter: %v", m)
			}
			if m["productId"] == prizeP && m["variantSize"] == prizeSz {
				sawPrize = true
				if num(m["items"]) != spinUnits || num(m["value"]) != spinVal {
					t.Errorf("prize product breakdown %v, want items %d value %v", m, spinUnits, spinVal)
				}
			}
		}
		if !sawPrize {
			t.Error("prize product missing from byProduct")
		}
		rowsRaw, _ := json.Marshal(out["data"])
		var list []map[string]any
		_ = json.Unmarshal(rowsRaw, &list)
		for _, m := range list {
			if m["promotionType"] != "spin_wheel" {
				t.Errorf("non-spin row under the spin filter: %v", m)
			}
		}
		if code, _ := get(admin, "/promo-reward-grants?promotionType=nope"); code != http.StatusBadRequest {
			t.Errorf("promotionType=nope: %d, want 400", code)
		}
	})

	t.Run("spin_report_scope_unchanged", func(t *testing.T) {
		// A cashier cannot widen to another outlet; an admin's ?outletId= picks the outlet.
		exec(`INSERT INTO outlets(id,name) VALUES($1,'BN report R2')`, outR2)
		sqlOrder(outR2, 4, "completed", spin, prizeSz, 1, 100000)
		_, own := get(mk("cashier", outR2), "/promo-reward-grants?outletId="+e.outlet)
		if n := num(own["meta"].(map[string]any)["total"]); n != 1 {
			t.Errorf("cashier at R2 asking for the BN outlet: total %v, want 1 (R2's own row)", n)
		}
		_, adm := get(admin, "/promo-reward-grants?outletId="+outR2+"&promotionType=spin_wheel")
		if n := num(adm["meta"].(map[string]any)["total"]); n != 1 {
			t.Errorf("admin ?outletId=R2: total %v, want 1", n)
		}
	})

	t.Run("spin_report_same_variant_two_names", func(t *testing.T) {
		// Two grants of one promo+variant in one order whose product_name differs (a rename between the
		// grants) must still net one returned unit once, not once per name group.
		const outR3 = "00000000-0000-4000-8f06-0000000000a3"
		exec(`INSERT INTO outlets(id,name) VALUES($1,'BN report R3')`, outR3)
		hID, hItem := sqlOrder(outR3, 5, "partially_refunded", bxgy, getSz, 2, 60000)
		exec(`UPDATE promo_reward_grants SET product_name='RPT renamed'
			WHERE id = (SELECT id FROM promo_reward_grants WHERE order_id=$1 ORDER BY id LIMIT 1)`, hID)
		var hRef string
		if err := e.pool.QueryRow(e.ctx, `INSERT INTO order_refunds(order_id,outlet_id,seq,scope,amount,computed_amount,payment_method,reason,ledger_document_key)
			VALUES($1,$2,1,'partial',0,0,'cash','rusak','bn-report-refund-h') RETURNING id::text`, hID, outR3).Scan(&hRef); err != nil {
			t.Fatal(err)
		}
		exec(`INSERT INTO order_refund_items(refund_id,order_item_id,quantity,amount,restocked) VALUES($1,$2,1,0,true)`, hRef, hItem)
		code, out := get(admin, "/promo-reward-grants?outletId="+outR3)
		if code != 200 {
			t.Fatalf("report: %d", code)
		}
		sum := out["summary"].(map[string]any)
		if n := num(sum["totalItems"]); n != 1 {
			t.Errorf("totalItems %v, want 1 (2 granted, 1 returned)", n)
		}
		if v := num(sum["totalValue"]); v != 60000 {
			t.Errorf("totalValue %v, want 60000", v)
		}
	})
}
