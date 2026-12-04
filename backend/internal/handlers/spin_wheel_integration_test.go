package handlers

import (
	"encoding/json"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/mandalika/pos-backend/internal/write"
)

// spinWheelSubtests: the Spin Wheel promo config and the order_items.reward_promotion_id column (migration 0115).
// Called from TestBundlesPostgres after the bundle subtests.
func spinWheelSubtests(t *testing.T, e bundleEnv) {
	t.Run("spin_promo_roundtrip", func(t *testing.T) {
		min := 500000.0
		no := false
		cfg := &write.SpinWheelConfigInput{BundlesPerSpin: 2, Prizes: []write.SpinWheelPrizeInput{
			{ProductID: "P1", VariantSize: "30ml"}, {ProductID: "P2", VariantSize: "50ml"}}}
		body := write.Promotion{Name: "Spin test", Type: "spin_wheel", MinPurchase: &min, IsActive: true,
			Combinable: &no, SpinWheelConfig: cfg}
		id, err := e.wr.CreatePromotion(e.ctx, body)
		if err != nil {
			t.Fatal(err)
		}
		find := func() map[string]any {
			t.Helper()
			list, _, err := e.rd.Promotions(e.ctx)
			if err != nil {
				t.Fatal(err)
			}
			raw, _ := json.Marshal(list)
			var got []map[string]any
			_ = json.Unmarshal(raw, &got)
			for _, p := range got {
				if p["id"] == id {
					return p
				}
			}
			t.Fatal("promotion not listed")
			return nil
		}
		check := func(p map[string]any) {
			t.Helper()
			if p["type"] != "spin_wheel" || p["combinable"] != true || p["minPurchase"] != float64(500000) {
				t.Fatalf("unexpected promo %v", p)
			}
			sc, _ := p["spinWheelConfig"].(map[string]any)
			prizes, _ := sc["prizes"].([]any)
			if sc["bundlesPerSpin"] != float64(2) || len(prizes) != 2 {
				t.Fatalf("config %v", sc)
			}
			first, _ := prizes[0].(map[string]any)
			second, _ := prizes[1].(map[string]any)
			if first["productId"] != "P1" || first["variantSize"] != "30ml" || second["productId"] != "P2" || second["variantSize"] != "50ml" {
				t.Fatalf("prize order %v", prizes)
			}
		}
		check(find())

		body.IsActive = false
		if err := e.wr.UpdatePromotion(e.ctx, id, body); err != nil {
			t.Fatal(err)
		}
		check(find())

		_, err = e.pool.Exec(e.ctx, `UPDATE promotions SET type='nope' WHERE id=$1`, id)
		var pgErr *pgconn.PgError
		if err == nil || !errors.As(err, &pgErr) || pgErr.Code != "23514" {
			t.Fatalf("want 23514, got %v", err)
		}
		if _, err := e.pool.Exec(e.ctx, `DELETE FROM promotions WHERE id=$1`, id); err != nil {
			t.Fatal(err)
		}

		var nullable string
		if err := e.pool.QueryRow(e.ctx, `SELECT is_nullable FROM information_schema.columns
		  WHERE table_name='order_items' AND column_name='reward_promotion_id'`).Scan(&nullable); err != nil {
			t.Fatal(err)
		}
		if nullable != "YES" {
			t.Fatalf("reward_promotion_id nullable=%s", nullable)
		}
	})
	t.Run("spin_promo_not_linkable_to_code", func(t *testing.T) {
		cfg := &write.SpinWheelConfigInput{BundlesPerSpin: 2, Prizes: []write.SpinWheelPrizeInput{{ProductID: "P1", VariantSize: "30ml"}}}
		spinID, err := e.wr.CreatePromotion(e.ctx, write.Promotion{Name: "Spin link test", Type: "spin_wheel", IsActive: false, SpinWheelConfig: cfg})
		if err != nil {
			t.Fatal(err)
		}
		plainID, err := e.wr.CreatePromotion(e.ctx, write.Promotion{Name: "Plain link test", Type: "percentage", Value: 5, IsActive: false})
		if err != nil {
			t.Fatal(err)
		}
		defer func() {
			_, _ = e.pool.Exec(e.ctx, `DELETE FROM discount_codes WHERE code LIKE 'SPINLINK%'`)
			_, _ = e.pool.Exec(e.ctx, `DELETE FROM promotions WHERE id IN ($1,$2)`, spinID, plainID)
		}()
		const msg = "Spin Wheel tidak bisa ditautkan ke kode"
		code := write.DiscountCode{Code: "SPINLINK1", PromotionID: spinID, Type: "percentage", Value: 5, IsActive: true}
		if _, err := e.wr.CreateDiscountCode(e.ctx, code); err == nil || err.Error() != msg {
			t.Fatalf("create: err=%v", err)
		}
		okCode := write.DiscountCode{Code: "SPINLINK2", PromotionID: plainID, Type: "percentage", Value: 5, IsActive: true}
		codeID, err := e.wr.CreateDiscountCode(e.ctx, okCode)
		if err != nil {
			t.Fatalf("linking a normal promotion must work: %v", err)
		}
		okCode.PromotionID = spinID
		if err := e.wr.UpdateDiscountCode(e.ctx, codeID, okCode); err == nil || err.Error() != msg {
			t.Fatalf("update: err=%v", err)
		}
		batch := write.DiscountCodeBatch{DiscountCode: write.DiscountCode{PromotionID: spinID, Type: "percentage", Value: 5, IsActive: true},
			Count: 2, Prefix: "SPINLINK", SuffixLength: 6}
		if _, err := e.wr.CreateDiscountCodeBatch(e.ctx, batch); err == nil || err.Error() != msg {
			t.Fatalf("batch: err=%v", err)
		}
	})
	spinWheelRefundSubtests(t, e)
	spinWheelReportSubtests(t, e)
	spinWheelSaleSubtests(t, e)
}
