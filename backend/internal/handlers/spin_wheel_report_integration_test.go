package handlers

import (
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
	"github.com/mandalika/pos-backend/internal/write"
)

// spinWheelReportSubtests: the Hadiah Promo report reads prize units net of returned units, carries the
// promo type and filters on it. Runs before spinWheelSaleSubtests; the fixture is its own outlets, orders
// and promotions inserted with SQL, so it leaves bundle prices and stock alone.
func spinWheelReportSubtests(t *testing.T, e bundleEnv) {
	const (
		outR1   = "00000000-0000-4000-8f06-0000000000a1"
		outR2   = "00000000-0000-4000-8f06-0000000000a2"
		prizeSz = "2ml PARFUM INTENSE"
		giftSz  = "2ml EXTRAIT DE PARFUM"
	)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := e.pool.Exec(e.ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	var user string
	if err := e.pool.QueryRow(e.ctx, `SELECT id::text FROM users LIMIT 1`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO outlets(id,name) VALUES($1,'BN report R1'),($2,'BN report R2')`, outR1, outR2)
	spin, err := e.wr.CreatePromotion(e.ctx, write.Promotion{Name: "BN report spin", Type: "spin_wheel", IsActive: true,
		SpinWheelConfig: &write.SpinWheelConfigInput{BundlesPerSpin: 2, Prizes: []write.SpinWheelPrizeInput{{ProductID: e.champ, VariantSize: prizeSz}}}})
	if err != nil {
		t.Fatal(err)
	}
	const bxgy = "00000000-0000-4000-8f06-0000000000b1"
	exec(`INSERT INTO promotions(id,name,type,value) VALUES($1,'BN report bxgy','buy_x_get_y',0)`, bxgy)

	seq := 0
	// order inserts a sale; grants one promo_reward_grants row per unit and a prize order_items line for them.
	type prize struct {
		promo, size string
		qty         int
		value       float64
	}
	order := func(outlet, status string, prizes ...prize) (id string, lines map[string]string) {
		t.Helper()
		seq++
		id = fmt.Sprintf("00000000-0000-4000-8f06-%012d", 100+seq)
		num := fmt.Sprintf("BNRPT-%d", seq)
		exec(`INSERT INTO orders(id,order_uuid,order_number,idempotency_key,outlet_id,cashier_id,cashier_name,subtotal,total,payment_method,status,created_at)
			VALUES($1,$1,$2,$2,$3,$4,'BN',1000,1000,'cash',$5,now())`, id, num, outlet, user, status)
		lines = map[string]string{}
		for _, p := range prizes {
			var lineID string
			if err := e.pool.QueryRow(e.ctx, `INSERT INTO order_items(order_id,product_id,product_name,variant_size,price,quantity,subtotal,reward_promotion_id)
				VALUES($1,$2,'CHAMPION',$3,0,$4,0,$5) RETURNING id::text`, id, e.champ, p.size, p.qty, p.promo).Scan(&lineID); err != nil {
				t.Fatal(err)
			}
			lines[p.promo+"/"+p.size] = lineID
			for i := 0; i < p.qty; i++ {
				exec(`INSERT INTO promo_reward_grants(order_id,promotion_id,product_id,product_name,variant_size,full_price,reward_price,reward_value)
					VALUES($1,$2,$3,'CHAMPION',$4,$5,0,$5)`, id, p.promo, e.champ, p.size, p.value)
			}
		}
		return id, lines
	}
	refundN := 0
	// returned records qty returned units of one order line, as the refund path does.
	returned := func(orderID, outlet, itemID string, qty int) {
		t.Helper()
		refundN++
		var rid string
		if err := e.pool.QueryRow(e.ctx, `INSERT INTO order_refunds(order_id,outlet_id,seq,scope,amount,computed_amount,payment_method,reason,ledger_document_key)
			VALUES($1,$2,1,'partial',0,0,'cash','rusak',$3) RETURNING id::text`, orderID, outlet, fmt.Sprintf("bn-report-refund-%d", refundN)).Scan(&rid); err != nil {
			t.Fatal(err)
		}
		exec(`INSERT INTO order_refund_items(refund_id,order_item_id,quantity,amount,restocked) VALUES($1,$2,$3,0,true)`, rid, itemID, qty)
	}

	// A: 2 spin prizes + 1 BXGY prize; the spin group is refunded whole, so A is partially_refunded and its spin rows drop.
	aID, aLines := order(outR1, "partially_refunded", prize{spin, prizeSz, 2, 100000}, prize{bxgy, giftSz, 1, 60000})
	returned(aID, outR1, aLines[spin+"/"+prizeSz], 2)
	order(outR1, "completed", prize{spin, prizeSz, 1, 100000})                       // B
	order(outR1, "completed", prize{spin, prizeSz, 2, 100000})                       // C
	dID, dLines := order(outR1, "partially_refunded", prize{bxgy, giftSz, 2, 60000}) // D: 1 of 2 units returned
	returned(dID, outR1, dLines[bxgy+"/"+giftSz], 1)
	order(outR1, "refunded", prize{spin, prizeSz, 3, 100000})  // fully refunded: out
	order(outR1, "cancelled", prize{spin, prizeSz, 3, 100000}) // voided (cancelled): out
	order(outR2, "completed", prize{spin, prizeSz, 1, 100000})

	mk := func(role, outlet string) string {
		tok, err := auth.IssueAccess(e.key, time.Hour, user, role, outlet, []string{"view_reports"})
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}
	h := New(e.rd, nil, nil, e.wr, nil, nil, nil)
	router := chi.NewRouter()
	router.Use(mw.RequireAuth(&config.Config{AccessSecret: e.key}))
	router.Get("/promo-reward-grants", h.PromoRewardGrants)
	get := func(tok, path string) (int, map[string]any) {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Header.Set("Authorization", "Bearer "+tok)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		var out map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return w.Code, out
	}
	admin, cashR2 := mk("admin", ""), mk("cashier", outR2)
	num := func(v any) float64 { f, _ := v.(float64); return f }

	t.Run("spin_report_net_of_returns", func(t *testing.T) {
		code, out := get(admin, "/promo-reward-grants?outletId="+outR1)
		if code != 200 {
			t.Fatalf("all types: %d", code)
		}
		// S: B 1 + C 2 = 3 (A's 2 returned, refunded and voided orders out); BXGY: A 1 + D (2-1) 1 = 2.
		sum := out["summary"].(map[string]any)
		if num(sum["totalItems"]) != 5 || num(sum["totalOrders"]) != 4 || num(sum["totalValue"]) != 300000+60000+60000 {
			t.Errorf("summary %v, want items 5, orders 4, value 420000", sum)
		}
		byType := map[string]map[string]any{}
		for _, b := range sum["byPromotion"].([]any) {
			m := b.(map[string]any)
			byType[m["promotionType"].(string)] = m
		}
		if num(byType["spin_wheel"]["items"]) != 3 || num(byType["spin_wheel"]["value"]) != 300000 ||
			num(byType["buy_x_get_y"]["items"]) != 2 || num(byType["buy_x_get_y"]["value"]) != 120000 {
			t.Errorf("byPromotion %v", byType)
		}
		for _, b := range sum["byProduct"].([]any) {
			if _, has := b.(map[string]any)["promotionType"]; has {
				t.Errorf("product breakdown carries a promo type: %v", b)
			}
		}
		rows := out["data"].([]any)
		if len(rows) != 4 || num(out["meta"].(map[string]any)["total"]) != 4 {
			t.Fatalf("rows %d, want 4 (B, C, A's BXGY, D)", len(rows))
		}
		sawD := false
		for _, r := range rows {
			m := r.(map[string]any)
			if m["orderId"] == aID && m["promotionType"] == "spin_wheel" {
				t.Errorf("A's returned spin row still listed: %v", m)
			}
			if m["orderId"] == dID {
				sawD = true
				if num(m["quantity"]) != 1 || num(m["valueGivenAway"]) != 60000 || m["promotionType"] != "buy_x_get_y" {
					t.Errorf("D row %v, want quantity 1, value 60000 (halved from 120000), buy_x_get_y", m)
				}
			}
		}
		if !sawD {
			t.Error("D's row missing")
		}

		// The type filter keeps only that type, in the rows and every total.
		code, out = get(admin, "/promo-reward-grants?outletId="+outR1+"&promotionType=spin_wheel")
		if code != 200 {
			t.Fatalf("spin filter: %d", code)
		}
		sum = out["summary"].(map[string]any)
		if num(sum["totalItems"]) != 3 || num(sum["totalOrders"]) != 2 || len(out["data"].([]any)) != 2 {
			t.Errorf("spin_wheel: summary %v rows %d, want items 3, orders 2, rows 2", sum, len(out["data"].([]any)))
		}
		for _, r := range out["data"].([]any) {
			if r.(map[string]any)["promotionType"] != "spin_wheel" {
				t.Errorf("non-spin row under the spin filter: %v", r)
			}
		}
		if code, _ := get(admin, "/promo-reward-grants?promotionType=nope"); code != http.StatusBadRequest {
			t.Errorf("promotionType=nope: %d, want 400", code)
		}
	})

	t.Run("spin_report_scope_unchanged", func(t *testing.T) {
		// A cashier cannot widen to another outlet; an admin's ?outletId= picks the outlet.
		_, own := get(cashR2, "/promo-reward-grants?outletId="+outR1)
		if n := num(own["meta"].(map[string]any)["total"]); n != 1 {
			t.Errorf("cashier at R2 asking for R1: total %v, want 1 (R2's own row)", n)
		}
		_, adm := get(admin, "/promo-reward-grants?outletId="+outR2+"&promotionType=spin_wheel")
		if n := num(adm["meta"].(map[string]any)["total"]); n != 1 {
			t.Errorf("admin ?outletId=R2: total %v, want 1", n)
		}
	})
}
