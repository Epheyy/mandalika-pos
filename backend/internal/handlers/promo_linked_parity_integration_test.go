package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	"github.com/mandalika/pos-backend/internal/db"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/service"
	syncpkg "github.com/mandalika/pos-backend/internal/sync"
	"github.com/mandalika/pos-backend/internal/write"
)

// A23: the server path (resolvePromos/loadPromoSpec) must price a promotion the
// same whether it arrives directly (promotionIds) or through a linked discount
// code. Fresh opt-in cluster only, same isolation contract as the LF gate.
func TestPromoLinkedParityPostgres(t *testing.T) {
	dsn := os.Getenv("MANDALIKA_PL_TEST_DSN")
	if dsn == "" {
		t.Skip("isolated promo-linked-parity PostgreSQL fixture not configured")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.ConnConfig.Host != "127.0.0.1" || cfg.ConnConfig.Port != 26460 || cfg.ConnConfig.Database != "mandalika_pl_synthetic" || cfg.ConnConfig.User != "pl_test" {
		t.Fatal("refusing non-fixture target")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var dir string
	if err = pool.QueryRow(ctx, "SHOW data_directory").Scan(&dir); err != nil {
		t.Fatal(err)
	}
	expected := os.Getenv("MANDALIKA_PL_TEST_DATA_DIR")
	if expected == "" || filepath.Clean(dir) != filepath.Clean(expected) {
		t.Fatal("fixture directory mismatch")
	}
	var tables int
	if err = pool.QueryRow(ctx, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'").Scan(&tables); err != nil || tables != 0 {
		t.Fatalf("fixture must be empty: tables=%d err=%v", tables, err)
	}
	if err = (&db.DB{Pool: pool}).Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	exec := func(t testing.TB, sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	const outlet = "00000000-0000-4000-8500-000000000090"
	const cashier = "00000000-0000-4000-8500-000000000091"
	const p1, p2 = "00000000-0000-4000-8500-000000000001", "00000000-0000-4000-8500-000000000002"
	exec(t, `INSERT INTO outlets(id,name) VALUES($1,'PL synthetic outlet')`, outlet)
	exec(t, `INSERT INTO users(id,email,password_hash,display_name,role,outlet_id) VALUES($1,'pl@example.invalid','not-a-login-hash','PL synthetic cashier','cashier',$2)`, cashier, outlet)
	prices := map[string]float64{p1: 100000, p2: 50000}
	for id, price := range prices {
		exec(t, `INSERT INTO products(id,name) VALUES($1::uuid,$1::text)`, id)
		exec(t, `INSERT INTO product_variants(product_id,size,price,stock,sku) VALUES($1,'M',$2,1000,$3)`, id, price, "SKU-"+id[len(id)-3:])
		exec(t, `INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,'M',1000)`, outlet, id)
	}
	// A second size of p1, and two products this outlet sells at its own price.
	const p3, p4 = "00000000-0000-4000-8500-000000000003", "00000000-0000-4000-8500-000000000004"
	exec(t, `INSERT INTO product_variants(product_id,size,price,stock,sku) VALUES($1,'L',150000,1000,'SKU-001L')`, p1)
	exec(t, `INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,'L',1000)`, outlet, p1)
	for id, price := range map[string][2]float64{p3: {100000, 90000}, p4: {50000, 40000}} {
		exec(t, `INSERT INTO products(id,name) VALUES($1::uuid,$1::text)`, id)
		exec(t, `INSERT INTO product_variants(product_id,size,price,stock,sku) VALUES($1,'M',$2,1000,$3)`, id, price[0], "SKU-"+id[len(id)-3:])
		exec(t, `INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,'M',1000)`, outlet, id)
		exec(t, `INSERT INTO outlet_variant_price(outlet_id,product_id,variant_size,price) VALUES($1,$2,'M',$3)`, outlet, id, price[1])
		prices[id] = price[1]
	}
	exec(t, `UPDATE loyalty_settings SET enabled=false`)
	exec(t, `UPDATE app_settings SET tax_enabled=false,rounding_enabled=false`)

	// A reward line carries the promotion's net price (Net) and is stamped with the promotion, as the POS does.
	// A Gift line is only marked as a gift (isReward), also priced Net. Size defaults to "M" and Price to prices[ID].
	type line struct {
		ID     string
		Qty    int
		Reward bool
		Net    float64
		Size   string
		Price  float64
		Gift   bool
	}
	cases := []struct {
		Name, PromoID, Type, Code, Scope, BXGY, Tiered, Bundle string
		Value                                                  float64
		Cart                                                   []line
		Total, Discount                                        float64
		Grants                                                 int
		RewardNet                                              float64
		VariantKeys                                            string
		GrantFull                                              float64 // sum of the grants' full price; 0 = not checked
	}{
		{Name: "tiered", PromoID: "00000000-0000-4000-8500-000000000101", Type: "tiered", Code: "Raw-PL-tiered",
			Tiered: `{"tiers":[{"minSubtotal":50000,"kind":"percentage","value":10}]}`,
			Cart:   []line{{ID: p1, Qty: 1}}, Total: 90000, Discount: 10000},
		{Name: "scoped_percentage", PromoID: "00000000-0000-4000-8500-000000000102", Type: "percentage", Code: "Raw-PL-pct", Value: 20,
			Scope: `["` + p1 + `"]`, Cart: []line{{ID: p1, Qty: 1}, {ID: p2, Qty: 1}}, Total: 130000, Discount: 20000},
		{Name: "bogo", PromoID: "00000000-0000-4000-8500-000000000103", Type: "bogo", Code: "Raw-PL-bogo",
			Cart: []line{{ID: p2, Qty: 2}}, Total: 50000, Discount: 50000},
		{Name: "bxgy_same_set", PromoID: "00000000-0000-4000-8500-000000000104", Type: "buy_x_get_y", Code: "Raw-PL-bxgy",
			BXGY: `{"buyQuantity":1,"getQuantity":1,"buyProductIds":["` + p2 + `"],"getProductIds":[],"getDiscountKind":"percentage","getDiscountValue":100,"maxApplications":0}`,
			Cart: []line{{ID: p2, Qty: 4}}, Total: 100000, Discount: 100000},
		{Name: "fixed_amount", PromoID: "00000000-0000-4000-8500-000000000105", Type: "fixed", Code: "Raw-PL-fixed", Value: 7000,
			Cart: []line{{ID: p1, Qty: 1}, {ID: p2, Qty: 1}}, Total: 143000, Discount: 7000},
		{Name: "unscoped_percentage", PromoID: "00000000-0000-4000-8500-000000000106", Type: "percentage", Code: "Raw-PL-unscoped", Value: 10,
			Cart: []line{{ID: p1, Qty: 1}, {ID: p2, Qty: 1}}, Total: 135000, Discount: 15000},
		// Separate-set BXGY and bundle price physically: the reward line already carries the net price.
		{Name: "bxgy_separate_set", PromoID: "00000000-0000-4000-8500-000000000107", Type: "buy_x_get_y", Code: "Raw-PL-bxgy-sep",
			BXGY: `{"buyQuantity":1,"getQuantity":1,"buyProductIds":["` + p1 + `"],"getProductIds":["` + p2 + `"],"getDiscountKind":"percentage","getDiscountValue":50}`,
			Cart: []line{{ID: p1, Qty: 1}, {ID: p2, Qty: 1, Reward: true, Net: 25000}}, Total: 125000, Grants: 1, RewardNet: 25000},
		{Name: "bundle", PromoID: "00000000-0000-4000-8500-000000000108", Type: "bundle", Code: "Raw-PL-bundle",
			Bundle: `{"slots":[{"productKeys":["` + p1 + `"],"quantity":1},{"productKeys":["` + p2 + `"],"quantity":1}],"bundlePrice":120000}`,
			Cart:   []line{{ID: p1, Qty: 1}, {ID: p2, Qty: 1, Reward: true, Net: 20000}}, Total: 120000, Grants: 1, RewardNet: 20000},
		// Listed sizes win over listed products.
		{Name: "size_limited_percentage", PromoID: "00000000-0000-4000-8500-000000000109", Type: "percentage", Code: "Raw-PL-size", Value: 20,
			Scope: `["` + p2 + `"]`, VariantKeys: `["` + p1 + `::M"]`,
			Cart: []line{{ID: p1, Qty: 1}, {ID: p1, Qty: 1, Size: "L", Price: 150000}, {ID: p2, Qty: 1}}, Total: 280000, Discount: 20000},
		{Name: "bogo_next_to_gift", PromoID: "00000000-0000-4000-8500-00000000010a", Type: "bogo", Code: "Raw-PL-bogo-gift",
			Cart: []line{{ID: p2, Qty: 2}, {ID: p1, Qty: 1, Gift: true}}, Total: 50000, Discount: 50000},
		{Name: "bxgy_outlet_price", PromoID: "00000000-0000-4000-8500-00000000010b", Type: "buy_x_get_y", Code: "Raw-PL-bxgy-outlet",
			BXGY: `{"buyQuantity":1,"getQuantity":1,"buyProductIds":["` + p1 + `"],"getProductIds":["` + p4 + `"],"getDiscountKind":"percentage","getDiscountValue":50}`,
			Cart: []line{{ID: p1, Qty: 1}, {ID: p4, Qty: 1, Reward: true, Net: 20000}}, Total: 120000, Grants: 1, RewardNet: 20000, GrantFull: 40000},
		{Name: "bundle_outlet_price", PromoID: "00000000-0000-4000-8500-00000000010c", Type: "bundle", Code: "Raw-PL-bundle-outlet",
			Bundle: `{"slots":[{"productKeys":["` + p3 + `"],"quantity":2}],"bundlePrice":150000}`,
			Cart:   []line{{ID: p3, Qty: 1}, {ID: p3, Qty: 1, Reward: true, Net: 60000}}, Total: 150000, Grants: 1, RewardNet: 60000, GrantFull: 90000},
	}
	for _, c := range cases {
		scope := c.Scope
		if scope == "" {
			scope = "[]"
		}
		exec(t, `INSERT INTO promotions(id,name,type,value,combinable,code_only,applicable_product_ids,bxgy_config,tiered_config,bundle_config,applicable_variant_keys)
		      VALUES($1,$2,$3,$4,true,false,$5::jsonb,NULLIF($6,'')::jsonb,NULLIF($7,'')::jsonb,NULLIF($8,'')::jsonb,NULLIF($9,'')::jsonb)`, c.PromoID, c.Name, c.Type, c.Value, scope, c.BXGY, c.Tiered, c.Bundle, c.VariantKeys)
		// The code's own flat value is a decoy: a linked code must price from the promotion.
		exec(t, `INSERT INTO discount_codes(code,promotion_id,type,value,combinable) VALUES($1,$2,'fixed',987,true)`, c.Code, c.PromoID)
	}

	rd, wr, svc := read.New(pool), write.New(pool), service.NewOrderService(pool)
	h := New(rd, nil, auth.NewStore(pool), wr, svc, syncpkg.New(pool, rd, svc, wr), nil)
	secret := []byte("PL-SYNTHETIC-TEST-KEY")
	token, err := auth.IssueAccess(secret, time.Hour, cashier, "cashier", outlet, []string{"create_order"})
	if err != nil {
		t.Fatal(err)
	}
	wrap := mw.RequireAuth(&config.Config{AccessSecret: secret})
	direct := wrap(mw.RequirePermission("create_order")(http.HandlerFunc(h.CreateOrder)))

	seq := 0
	type outcome struct {
		status          int
		total, discount float64
		warning         bool
		appliedCodes    []string
		body, key       string
		grants          int
		rewardNet       float64
		grantFull       float64
		stampedLines    int    // order_items rows carrying a reward_promotion_id
		stampedPromos   int    // ... of which name a promotion other than the case's
		rewardGroup     string // refund_group of the stamped line
	}
	place := func(t *testing.T, c int, promoIDs, codes []string, fullPay bool) outcome {
		t.Helper()
		seq++
		uuid := fmt.Sprintf("00000000-0000-4000-8501-%012d", seq)
		var items []map[string]any
		var subtotal float64
		for _, l := range cases[c].Cart {
			size, price := l.Size, l.Price
			if size == "" {
				size = "M"
			}
			if price == 0 {
				price = prices[l.ID]
			}
			if l.Reward || l.Gift {
				price = l.Net
			}
			sub := price * float64(l.Qty)
			subtotal += sub
			item := map[string]any{"productId": l.ID, "productName": l.ID, "variantSize": size, "price": price, "quantity": l.Qty, "subtotal": sub}
			if l.Reward {
				item["isReward"], item["rewardPromotionId"] = true, cases[c].PromoID
			}
			if l.Gift {
				item["isReward"] = true
			}
			items = append(items, item)
		}
		// Tender is the hand-computed expected total. The tender rule rejects only
		// underpayment, so a server total above it fails loudly here; fullPay tenders
		// the whole subtotal so that only a discount rule can reject the order.
		payload := map[string]any{"items": items, "paymentMethod": "cash", "amountPaid": subtotal - map[bool]float64{true: 0, false: cases[c].Discount}[fullPay],
			"promotionIds": promoIDs, "discountCodes": codes, "orderUuid": uuid}
		raw, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("POST", "/orders", strings.NewReader(string(raw)))
		r.Header.Set("Authorization", "Bearer "+token)
		r.Header.Set("Idempotency-Key", uuid)
		w := httptest.NewRecorder()
		direct.ServeHTTP(w, r)
		o := outcome{status: w.Code, body: w.Body.String(), key: uuid}
		if w.Code != 201 {
			return o
		}
		var applied []byte
		if err = pool.QueryRow(ctx, `SELECT total,discount_amount,discount_warning,COALESCE(applied_discount_codes,'[]'::jsonb) FROM orders WHERE idempotency_key=$1`, uuid).Scan(&o.total, &o.discount, &o.warning, &applied); err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal(applied, &o.appliedCodes); err != nil {
			t.Fatal(err)
		}
		if err = pool.QueryRow(ctx, `SELECT count(*),COALESCE(sum(reward_price),0),COALESCE(sum(full_price),0) FROM promo_reward_grants WHERE order_id=(SELECT id FROM orders WHERE idempotency_key=$1)`, uuid).Scan(&o.grants, &o.rewardNet, &o.grantFull); err != nil {
			t.Fatal(err)
		}
		if err = pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE reward_promotion_id IS NOT NULL),
			count(*) FILTER (WHERE reward_promotion_id IS NOT NULL AND reward_promotion_id::text <> $2),
			COALESCE(max(refund_group) FILTER (WHERE reward_promotion_id IS NOT NULL),'')
			FROM order_items WHERE order_id=(SELECT id FROM orders WHERE idempotency_key=$1)`, uuid, cases[c].PromoID).Scan(&o.stampedLines, &o.stampedPromos, &o.rewardGroup); err != nil {
			t.Fatal(err)
		}
		return o
	}
	usage := func(t *testing.T, code string) (n int) {
		if err := pool.QueryRow(ctx, `SELECT usage_count FROM discount_codes WHERE code=$1`, code).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return
	}

	for i, c := range cases {
		t.Run("direct-equals-linked/"+c.Name, func(t *testing.T) {
			d := place(t, i, []string{c.PromoID}, []string{}, false)
			l := place(t, i, []string{}, []string{c.Code}, false)
			if d.status != 201 || l.status != 201 {
				t.Fatalf("direct=%d %s linked=%d %s", d.status, d.body, l.status, l.body)
			}
			if d.total != c.Total || d.discount != c.Discount || d.warning {
				t.Fatalf("direct total=%v discount=%v warning=%v want %v/%v", d.total, d.discount, d.warning, c.Total, c.Discount)
			}
			if l.total != d.total || l.discount != d.discount || l.warning {
				t.Fatalf("linked total=%v discount=%v warning=%v differs from direct %v/%v", l.total, l.discount, l.warning, d.total, d.discount)
			}
			// Reward and bundle lines: the same grants and net price whether the promotion came directly or by code.
			if d.grants != c.Grants || d.rewardNet != c.RewardNet || l.grants != d.grants || l.rewardNet != d.rewardNet {
				t.Fatalf("reward lines direct=%d/%v linked=%d/%v want %d/%v", d.grants, d.rewardNet, l.grants, l.rewardNet, c.Grants, c.RewardNet)
			}
			if c.GrantFull != 0 && (d.grantFull != c.GrantFull || l.grantFull != c.GrantFull) {
				t.Fatalf("grant full price direct=%v linked=%v want %v", d.grantFull, l.grantFull, c.GrantFull)
			}
			// A honoured reward/bundle-freed line stores its promotion id and joins the refund group of
			// its kind; every other line, and every non-reward promo, stores NULL.
			wantGroup := ""
			if c.Grants > 0 {
				wantGroup = map[string]string{"buy_x_get_y": "bxgy", "bundle": "bundle"}[c.Type] + ":" + c.PromoID + ":1"
			}
			for _, o := range []outcome{d, l} {
				if o.stampedLines != c.Grants || o.stampedPromos != 0 || o.rewardGroup != wantGroup {
					t.Fatalf("reward_promotion_id lines=%d other=%d group=%q, want %d/0/%q", o.stampedLines, o.stampedPromos, o.rewardGroup, c.Grants, wantGroup)
				}
			}
			if len(d.appliedCodes) != 0 || len(l.appliedCodes) != 1 || l.appliedCodes[0] != c.Code {
				t.Fatalf("code provenance direct=%v linked=%v", d.appliedCodes, l.appliedCodes)
			}
		})
	}

	t.Run("direct-and-linked-same-promotion-discounts-once", func(t *testing.T) {
		c := cases[0]
		before := usage(t, c.Code)
		o := place(t, 0, []string{c.PromoID}, []string{c.Code}, false)
		if o.status != 201 || o.total != c.Total || o.discount != c.Discount || o.warning {
			t.Fatalf("status=%d total=%v discount=%v warning=%v body=%s", o.status, o.total, o.discount, o.warning, o.body)
		}
		// The redundant code is skipped, so it is neither recorded nor consumed.
		if len(o.appliedCodes) != 0 || usage(t, c.Code) != before {
			t.Fatalf("redundant code consumed: applied=%v usage=%d before=%d", o.appliedCodes, usage(t, c.Code), before)
		}
	})

	t.Run("code-only-promotion-rejected-directly-priced-via-code", func(t *testing.T) {
		c := cases[0]
		exec(t, `UPDATE promotions SET code_only=true WHERE id=$1`, c.PromoID)
		defer exec(t, `UPDATE promotions SET code_only=false WHERE id=$1`, c.PromoID)
		d := place(t, 0, []string{c.PromoID}, []string{}, true)
		if d.status != http.StatusUnprocessableEntity || !strings.Contains(d.body, "Promo ini hanya bisa dipakai lewat kode") {
			t.Fatalf("direct code_only status=%d body=%s", d.status, d.body)
		}
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM orders WHERE idempotency_key=$1`, d.key).Scan(&n); err != nil || n != 0 {
			t.Fatalf("rejected order was persisted: n=%d err=%v", n, err)
		}
		l := place(t, 0, []string{}, []string{c.Code}, false)
		if l.status != 201 || l.total != c.Total || l.discount != c.Discount || l.warning {
			t.Fatalf("linked code_only status=%d total=%v discount=%v warning=%v body=%s", l.status, l.total, l.discount, l.warning, l.body)
		}
	})

	// A28 Phase B: gating runs on the ORDER OUTLET's local clock. The vectors are the same
	// file the TS twin (promoValidate.test.ts) and the Go unit test read; an online order is
	// accepted exactly when the twin returns no violation, else rejected with those codes.
	t.Run("outlet-local-clock-vectors", func(t *testing.T) {
		raw, err := os.ReadFile(filepath.Join("..", "service", "testdata", "promo_timezone_vectors.json"))
		if err != nil {
			t.Fatal(err)
		}
		var vectors []struct {
			Name, Kind, Tz, At string
			Row                struct {
				StartDate, EndDate, ActiveFromHour, ActiveToHour string
				ActiveDays                                       []int
			}
			Want []string
		}
		if err = json.Unmarshal(raw, &vectors); err != nil {
			t.Fatal(err)
		}
		zoneOutlet := map[string]string{
			"": outlet, "Asia/Jakarta": outlet,
			"Asia/Makassar": "00000000-0000-4000-8500-0000000000a1",
			"Asia/Jayapura": "00000000-0000-4000-8500-0000000000a2",
		}
		for tz, id := range zoneOutlet {
			if tz == "" || tz == "Asia/Jakarta" {
				continue
			}
			exec(t, `INSERT INTO outlets(id,name,timezone) VALUES($1,$2,$3)`, id, "PL zone "+tz, tz)
			exec(t, `INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,'M',1000)`, id, p2)
		}
		// B2: the pull bundle carries the outlet's zone to the POS twin (Jakarta outlet = Jakarta, omitted never).
		eng := syncpkg.New(pool, rd, svc, wr)
		for tz, id := range zoneOutlet {
			b, perr := eng.Pull(ctx, read.Scope{OutletID: id}, id)
			want := tz
			if want == "" {
				want = "Asia/Jakarta"
			}
			if perr != nil || b.OutletTimezone != want {
				t.Fatalf("pull outletTimezone for %q = %q err=%v want %q", tz, b.OutletTimezone, perr, want)
			}
		}
		for i, v := range vectors {
			t.Run(v.Name, func(t *testing.T) {
				id := fmt.Sprintf("00000000-0000-4000-8502-%012d", i)
				code := ""
				if v.Kind == "promo" {
					exec(t, `INSERT INTO promotions(id,name,type,value,combinable,code_only,start_date,end_date,active_from_hour,active_to_hour,active_days)
					      VALUES($1,$2,'percentage',10,true,false,NULLIF($3,'')::date,NULLIF($4,'')::date,NULLIF($5,''),NULLIF($6,''),NULLIF($7,'')::jsonb)`,
						id, "tz "+v.Name, v.Row.StartDate, v.Row.EndDate, v.Row.ActiveFromHour, v.Row.ActiveToHour, activeDaysJSON(v.Row.ActiveDays))
				} else {
					code = fmt.Sprintf("TZ-VEC-%d", i)
					exec(t, `INSERT INTO discount_codes(code,type,value,combinable,start_date,end_date) VALUES($1,'percentage',10,true,NULLIF($2,'')::date,NULLIF($3,'')::date)`,
						code, v.Row.StartDate, v.Row.EndDate)
				}
				at, err := time.Parse(time.RFC3339, v.At)
				if err != nil {
					t.Fatal(err)
				}
				in := service.CreateOrderInput{
					IdempotencyKey: id, OrderUUID: id, OutletID: zoneOutlet[v.Tz], CashierID: cashier, CashierName: "PL",
					Items:         []service.OrderItem{{ProductID: p2, ProductName: p2, VariantSize: "M", Price: 50000, Quantity: 1, Subtotal: 50000}},
					PaymentMethod: "cash", AmountPaid: 50000, ClientCreated: &at,
				}
				if v.Kind == "promo" {
					in.PromotionIDs = []string{id}
				} else {
					in.DiscountCodes = []string{code}
				}
				_, _, _, err = svc.CreateOrder(ctx, in)
				var rej *service.ErrDiscountRejected
				switch {
				case len(v.Want) == 0 && err != nil:
					t.Fatalf("want accepted, got %v", err)
				case len(v.Want) > 0 && !errors.As(err, &rej):
					t.Fatalf("want rejected %v, got %v", v.Want, err)
				case len(v.Want) > 0:
					got := make([]string, len(rej.Violations))
					for k, x := range rej.Violations {
						got[k] = string(x)
					}
					if strings.Join(got, ",") != strings.Join(v.Want, ",") {
						t.Fatalf("violations %v want %v", got, v.Want)
					}
				}
			})
		}
	})

	// A28 Phase B: loyalty date triggers use the order outlet's local day, on both the order
	// commit path (orders.points_earned) and the checkout preview (PreviewRewards). Birthday is
	// 10-19: 15:30Z is 23:30 WITA on 10-19 (match) and 16:30Z is 00:30 WITA on 10-20 (no match)
	// while the same 16:30Z is still 23:30 WIB on 10-19 at a Jakarta outlet (match).
	t.Run("loyalty-outlet-local-date", func(t *testing.T) {
		const outletM = "00000000-0000-4000-8500-0000000000a1"
		exec(t, `UPDATE loyalty_settings SET enabled=true, points_per_thousand=0`)
		defer exec(t, `UPDATE loyalty_settings SET enabled=false`)
		const cust = "00000000-0000-4000-8503-000000000001"
		exec(t, `INSERT INTO customers(id,name,phone,birthday) VALUES($1,'Bday','0800000001','1990-10-19')`, cust)
		exec(t, `INSERT INTO loyalty_conditions(name,type,trigger,reward_type,reward_value) VALUES('bday pts','always_on','birthday','set_points',777)`)
		seq := 0
		earned := func(outletID, atStr string) int {
			t.Helper()
			seq++
			id := fmt.Sprintf("00000000-0000-4000-8503-1%011d", seq)
			at, err := time.Parse(time.RFC3339, atStr)
			if err != nil {
				t.Fatal(err)
			}
			oid, _, _, err := svc.CreateOrder(ctx, service.CreateOrderInput{
				IdempotencyKey: id, OrderUUID: id, OutletID: outletID, CashierID: cashier, CashierName: "PL", CustomerID: cust,
				Items:         []service.OrderItem{{ProductID: p2, ProductName: p2, VariantSize: "M", Price: 50000, Quantity: 1, Subtotal: 50000}},
				PaymentMethod: "cash", AmountPaid: 50000, ClientCreated: &at,
			})
			if err != nil {
				t.Fatal(err)
			}
			var n int
			if err = pool.QueryRow(ctx, `SELECT points_earned FROM orders WHERE id=$1`, oid).Scan(&n); err != nil {
				t.Fatal(err)
			}
			return n
		}
		for _, c := range []struct {
			name, outlet, at string
			want             int
		}{
			{"commit WITA 23:30 same day matches", outletM, "2026-10-19T15:30:00Z", 777},
			{"commit WITA 00:30 next day does not match", outletM, "2026-10-19T16:30:00Z", 0},
			{"commit WIB 23:30 same day matches", outlet, "2026-10-19T16:30:00Z", 777},
		} {
			if got := earned(c.outlet, c.at); got != c.want {
				t.Errorf("%s: points_earned=%d want %d", c.name, got, c.want)
			}
		}
		exec(t, `INSERT INTO loyalty_conditions(name,type,trigger,reward_type,reward_product_ids) VALUES('bday gift','always_on','birthday','product_reward',$1::jsonb)`, `["`+p1+`"]`)
		items := []service.OrderItem{{ProductID: p2, ProductName: p2, VariantSize: "M", Price: 50000, Quantity: 1, Subtotal: 50000}}
		for _, c := range []struct {
			name, outlet, at string
			want             bool
		}{
			{"preview WITA 23:30 same day offers the gift", outletM, "2026-10-19T15:30:00Z", true},
			{"preview WITA 00:30 next day offers nothing", outletM, "2026-10-19T16:30:00Z", false},
			{"preview WIB 23:30 same day offers the gift", outlet, "2026-10-19T16:30:00Z", true},
			{"preview with no outlet defaults to WIB", "", "2026-10-19T16:30:00Z", true},
		} {
			at, _ := time.Parse(time.RFC3339, c.at)
			rw, err := svc.PreviewRewards(ctx, cust, items, 50000, &at, c.outlet)
			if err != nil {
				t.Fatal(err)
			}
			if (len(rw) > 0) != c.want {
				t.Errorf("%s: rewards=%d want offered=%v", c.name, len(rw), c.want)
			}
		}
	})
}

// activeDaysJSON renders active_days for the fixture insert; empty means no constraint.
func activeDaysJSON(days []int) string {
	if len(days) == 0 {
		return ""
	}
	b, _ := json.Marshal(days)
	return string(b)
}
