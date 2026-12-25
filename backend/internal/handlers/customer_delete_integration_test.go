package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/mandalika/pos-backend/internal/csvimport"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/service"
	syncpkg "github.com/mandalika/pos-backend/internal/sync"
	"github.com/mandalika/pos-backend/internal/write"
)

// TestCustomerDeletePostgres: deleting a customer blanks the personal data of the whole merge
// chain and keeps the empty rows, deleted rows leave every read and refuse every write, and a
// sale that names a deleted customer is stored without it.
func TestCustomerDeletePostgres(t *testing.T) {
	pool, ctx := gatePool(t, "CD", 26499)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	scalar := func(dst any, sql string, args ...any) {
		t.Helper()
		if err := pool.QueryRow(ctx, sql, args...).Scan(dst); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	count := func(sql string, args ...any) int {
		t.Helper()
		var n int
		scalar(&n, sql, args...)
		return n
	}

	const outlet = "00000000-0000-4000-8000-000000000001"
	const user = "00000000-0000-4000-8000-000000000002"
	const product = "00000000-0000-4000-9000-000000000001"
	exec(`INSERT INTO outlets(id,name) VALUES($1,'Synthetic outlet')`, outlet)
	exec(`INSERT INTO users(id,email,password_hash,display_name,role,outlet_id) VALUES($1,'synthetic@example.invalid','not-a-login-hash','Synthetic cashier','cashier',$2)`, user, outlet)
	exec(`INSERT INTO products(id,name) VALUES($1,'p')`, product)
	exec(`INSERT INTO product_variants(product_id,size,price,stock,sku) VALUES($1,'110ml',100000,0,'CD-1')`, product)
	exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,'110ml',1000000)`, outlet, product)

	svc := service.NewOrderService(pool)
	wr := write.New(pool)
	rd := read.New(pool)
	engine := syncpkg.New(pool, rd, svc, wr)
	caller := syncpkg.Caller{OutletID: outlet, UserID: user, DisplayName: "c", Role: "cashier", HomeOutletID: outlet, CanRefund: true}

	var seq atomic.Int64
	uid := func(block int) string { return fmt.Sprintf("00000000-0000-4000-%04d-%012d", block, seq.Add(1)) }
	newCustomer := func(name, phone string) string {
		id := uid(8100)
		exec(`INSERT INTO customers(id,name,phone) VALUES($1,$2,$3)`, id, name, phone)
		return id
	}
	mergeInto := func(dup, keeper string) {
		exec(`UPDATE customers SET merged_into=$2, merged_at=now() WHERE id=$1`, dup, keeper)
	}
	saleInput := func(customer string) service.CreateOrderInput {
		n := seq.Add(1)
		return service.CreateOrderInput{
			IdempotencyKey: fmt.Sprintf("cd-key-%d", n), OrderUUID: fmt.Sprintf("00000000-0000-4000-8002-%012d", n),
			OutletID: outlet, CashierID: user, CashierName: "c", CustomerID: customer, CustomerName: "Sale name",
			Items:         []service.OrderItem{{ProductID: product, ProductName: "p", VariantSize: "110ml", Price: 100000, Quantity: 1, Subtotal: 100000}},
			PaymentMethod: "cash", AmountPaid: 100000,
		}
	}
	mustSale := func(customer string) string {
		t.Helper()
		id, _, _, err := svc.CreateOrder(ctx, saleInput(customer))
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	del := func(id string) {
		t.Helper()
		if err := wr.DeleteCustomer(ctx, id); err != nil {
			t.Fatalf("delete %s: %v", id, err)
		}
	}
	isDeleted := func(id string) bool {
		var d bool
		scalar(&d, `SELECT deleted_at IS NOT NULL FROM customers WHERE id=$1`, id)
		return d
	}
	loyalty := func(on bool) {
		if on {
			exec(`UPDATE loyalty_settings SET enabled=true, points_per_thousand=1, redemption_rate=100 WHERE id=1`)
		} else {
			exec(`UPDATE loyalty_settings SET enabled=false, points_per_thousand=0, redemption_rate=0 WHERE id=1`)
		}
	}
	// race runs both at once and returns their errors.
	race := func(a, b func() error) (error, error) {
		var wg sync.WaitGroup
		var ea, eb error
		start := make(chan struct{})
		wg.Add(2)
		go func() { defer wg.Done(); <-start; ea = a() }()
		go func() { defer wg.Done(); <-start; eb = b() }()
		close(start)
		wg.Wait()
		return ea, eb
	}
	cleanError := func(label string, err error) {
		t.Helper()
		if err != nil && !errors.Is(err, write.ErrBusy) && !errors.Is(err, write.ErrNotFound) {
			t.Errorf("%s: %v", label, err)
		}
	}

	t.Run("blanks_the_whole_merge_chain", func(t *testing.T) {
		tokens := []string{}
		token := func(s string) string { tokens = append(tokens, s); return s }
		ids := make([]string, 3)
		for i := range ids {
			ids[i] = uid(8100)
			exec(`INSERT INTO customers(id,name,phone,email,birthday,anniversary,notes,points,points_debt,total_spent,visit_count,last_visit)
				VALUES($1,$2,$3,$4,$5,$6,$7,7,2,500000,3,now())`,
				ids[i], token(fmt.Sprintf("Chainname%d", i)), token(fmt.Sprintf("+62811777000%d", i)),
				token(fmt.Sprintf("chain%d@example.invalid", i)), fmt.Sprintf("1990-03-1%d", i), "2015-07-20",
				token(fmt.Sprintf("Chainnote%d", i)))
		}
		keeper, mid, leaf := ids[0], ids[1], ids[2]
		mergeInto(mid, keeper)
		mergeInto(leaf, mid)
		exec(`INSERT INTO customer_merges(keeper_id,dup_id,field_choices,dup_snapshot) VALUES($1,$2,'{"name":"dup"}',$3::jsonb)`,
			keeper, mid, `{"name":"Chainname1","phone":"+628117770001","notes":"Chainnote1"}`)
		exec(`INSERT INTO customer_merges(keeper_id,dup_id,field_choices,dup_snapshot) VALUES($1,$2,'{}',$3::jsonb)`,
			mid, leaf, `{"name":"Chainname2","phone":"+628117770002"}`)
		var tagID string
		scalar(&tagID, `INSERT INTO tags(name,color) VALUES('cd-tag','#000000') RETURNING id::text`)
		other := newCustomer("Bystander", "+628119990000")
		for _, id := range ids {
			exec(`INSERT INTO customer_tags(customer_id,tag_id) VALUES($1,$2)`, id, tagID)
			exec(`INSERT INTO customer_interactions(customer_id,type,interaction_date,note) VALUES($1,'catatan',current_date,$2)`, id, token("Chainlog-"+id))
		}
		exec(`INSERT INTO customer_dup_candidates(new_customer_id,existing_customer_id,phone) VALUES($1,$2,'+628117770002')`, leaf, other)
		exec(`INSERT INTO discount_codes(code,type,value,is_active,customer_id) VALUES('CHAINNAME1-VIP','fixed',1000,true,$1)`, mid)
		exec(`INSERT INTO point_transactions(customer_id,type,points,balance_after,reason) VALUES($1,'adjust',1,8,'Gabung dari +628117770001 (Chainname1)')`, keeper)
		exec(`INSERT INTO sync_review_items(idempotency_key,outlet_id,op_type,payload,client_created_at,reported_by)
			VALUES('cd-parked',$1,'customer_create',$2::jsonb,now(),$3)`, outlet,
			fmt.Sprintf(`{"customerId":"%s","name":"Chainname2","phone":"+628117770002","email":"chain2@example.invalid"}`, strings.ToUpper(leaf)), user)
		in := saleInput(leaf)
		in.CustomerName = "Chainname2"
		quoted := 100000.0
		in.QuotedTotal, in.ReceiptSnapshot = &quoted, json.RawMessage(`{"customerName":"Chainname2"}`)
		orderID, _, _, err := svc.CreateOrder(ctx, in)
		if err != nil {
			t.Fatal(err)
		}

		const codeVersion = `SELECT COALESCE((SELECT (data_manifest->>'discountCodes')::int FROM content_versions WHERE outlet_id=$1),0)`
		before := count(codeVersion, outlet)

		del(keeper)

		if after := count(codeVersion, outlet); after <= before {
			t.Errorf("discount codes version not raised: %d -> %d", before, after)
		}
		if n := count(`SELECT count(*) FROM customer_merges WHERE (keeper_id=$1 OR keeper_id=$2) AND field_choices<>'{}'::jsonb`, keeper, mid); n != 0 {
			t.Errorf("merge choices kept: %d", n)
		}

		// Every base table is searched; only the name on the sale and its receipt may remain.
		rows, err := pool.Query(ctx, `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`)
		if err != nil {
			t.Fatal(err)
		}
		var tables []string
		for rows.Next() {
			var n string
			if err := rows.Scan(&n); err != nil {
				t.Fatal(err)
			}
			tables = append(tables, n)
		}
		rows.Close()
		for _, table := range tables {
			expr := "to_jsonb(x)::text"
			if table == "orders" {
				expr = "(to_jsonb(x) - 'customer_name' - 'receipt_snapshot')::text"
			}
			for _, tok := range tokens {
				if n := count(`SELECT count(*) FROM "`+table+`" x WHERE `+expr+` ILIKE '%' || $1 || '%'`, tok); n != 0 {
					t.Errorf("%s still holds %q in %d row(s)", table, tok, n)
				}
			}
		}
		for _, id := range ids {
			if !isDeleted(id) {
				t.Errorf("%s is not marked deleted", id)
			}
			if n := count(`SELECT count(*) FROM customers WHERE id=$1 AND phone='' AND email IS NULL AND birthday IS NULL
				AND anniversary IS NULL AND notes IS NULL AND points=0 AND points_debt=0 AND total_spent=0 AND visit_count=0 AND last_visit IS NULL`, id); n != 1 {
				t.Errorf("%s not blanked", id)
			}
		}
		if n := count(`SELECT count(*) FROM customers WHERE (id=$1 AND merged_into=$3) OR (id=$2 AND merged_into=$1)`, mid, leaf, keeper); n != 2 {
			t.Errorf("merged_into not kept: %d", n)
		}
		if n := count(`SELECT count(*) FROM orders WHERE id=$1 AND customer_id IS NULL AND customer_name='Chainname2' AND receipt_snapshot IS NOT NULL`, orderID); n != 1 {
			t.Errorf("sale was not unlinked with its name and receipt kept")
		}
		if isDeleted(other) {
			t.Error("another customer was deleted")
		}
		if n := count(`SELECT count(*) FROM sync_review_items WHERE idempotency_key='cd-parked' AND payload ? 'customerId'`); n != 1 {
			t.Error("parked item lost its customerId")
		}
	})

	t.Run("personal_code_does_not_become_public", func(t *testing.T) {
		c := newCustomer("Code owner", "+628110000101")
		exec(`INSERT INTO discount_codes(code,type,value,is_active,customer_id) VALUES('CD-OWN','fixed',1000,true,$1)`, c)
		del(c)
		if n := count(`SELECT count(*) FROM discount_codes WHERE code='CD-OWN'`); n != 0 {
			t.Fatalf("code rows=%d", n)
		}
	})

	t.Run("merged_or_deleted_id_is_not_found", func(t *testing.T) {
		keeper, dup := newCustomer("Keeper", "+628110000201"), newCustomer("Dup", "+628110000202")
		mergeInto(dup, keeper)
		if err := wr.DeleteCustomer(ctx, dup); !errors.Is(err, write.ErrNotFound) {
			t.Fatalf("delete of merged id: %v", err)
		}
		if isDeleted(keeper) || isDeleted(dup) {
			t.Fatal("something was deleted through a merged id")
		}
		del(keeper)
		if err := wr.DeleteCustomer(ctx, keeper); !errors.Is(err, write.ErrNotFound) {
			t.Fatalf("second delete: %v", err)
		}
		if err := wr.DeleteCustomer(ctx, uid(8199)); !errors.Is(err, write.ErrNotFound) {
			t.Fatalf("unknown id: %v", err)
		}
	})

	t.Run("refund_and_void_after_delete", func(t *testing.T) {
		loyalty(true)
		defer loyalty(false)
		c := newCustomer("Refunded", "+628110000301")
		a, b := mustSale(c), mustSale(c)
		del(c)
		ledger := count(`SELECT count(*) FROM point_transactions WHERE customer_id=$1`, c)
		if err := svc.Refund(ctx, service.RefundInput{OutletID: outlet, OrderID: a, Reason: "x", UserID: user, UserName: "c"}); err != nil {
			t.Fatalf("refund: %v", err)
		}
		if _, err := svc.VoidOrder(ctx, service.VoidInput{OutletID: outlet, OrderID: b, Reason: service.VoidReasonTest,
			Source: service.VoidSourceBackoffice, UserID: user, UserName: "c", DeviceID: "bo", ClientVoidUUID: uid(8200), CanVoidAny: true}); err != nil {
			t.Fatalf("void: %v", err)
		}
		if n := count(`SELECT count(*) FROM customers WHERE id=$1 AND points=0 AND points_debt=0 AND total_spent=0 AND visit_count=0`, c); n != 1 {
			t.Error("the empty record took points, debt or spend")
		}
		if got := count(`SELECT count(*) FROM point_transactions WHERE customer_id=$1`, c); got != ledger {
			t.Errorf("ledger rows %d want %d", got, ledger)
		}
	})

	t.Run("delete_vs_merge", func(t *testing.T) {
		for i := 0; i < 20; i++ {
			a, b := newCustomer("MergeA", fmt.Sprintf("+62812000%04d", i)), newCustomer("MergeB", fmt.Sprintf("+62812000%04d", i))
			var cand string
			scalar(&cand, `INSERT INTO customer_dup_candidates(new_customer_id,existing_customer_id,phone) VALUES($1,$2,'x') RETURNING id::text`, a, b)
			keeper, target := a, a
			if i%2 == 1 {
				target = b // delete the row that is being merged away
			}
			ed, em := race(
				func() error { return wr.DeleteCustomer(ctx, target) },
				func() error { return wr.MergeCustomers(ctx, cand, keeper, nil, user, "c") })
			cleanError("delete", ed)
			if em != nil && !errors.Is(em, write.ErrNotFound) && !strings.Contains(em.Error(), "deadlock") {
				t.Errorf("merge: %v", em)
			}
			if ed == nil {
				if !isDeleted(target) {
					t.Errorf("round %d: deleted row is live again", i)
				}
				// Nothing merged into a deleted row may stay live.
				if n := count(`SELECT count(*) FROM customers d JOIN customers k ON k.id=d.merged_into
					WHERE k.id=ANY($1::uuid[]) AND k.deleted_at IS NOT NULL AND d.deleted_at IS NULL`, []string{a, b}); n != 0 {
					t.Errorf("round %d: live row merged into a deleted one", i)
				}
			}
		}
	})

	t.Run("delete_vs_sale", func(t *testing.T) {
		for i := 0; i < 20; i++ {
			c := newCustomer("Buyer", fmt.Sprintf("+62813000%04d", i))
			target := c
			if i%2 == 1 {
				dup := newCustomer("Buyer old", fmt.Sprintf("+62814000%04d", i))
				mergeInto(dup, c)
				target = dup
			}
			var orderID string
			ed, es := race(
				func() error { return wr.DeleteCustomer(ctx, c) },
				func() (err error) { orderID, _, _, err = svc.CreateOrder(ctx, saleInput(target)); return })
			cleanError("delete", ed)
			cleanError("sale", es)
			if ed == nil && es == nil {
				if n := count(`SELECT count(*) FROM orders WHERE id=$1 AND customer_id IS NULL`, orderID); n != 1 {
					t.Errorf("round %d: sale still points at the deleted row", i)
				}
			}
		}
	})

	t.Run("hard_delete_is_recorded", func(t *testing.T) {
		c := newCustomer("Hard", "+628110000401")
		exec(`DELETE FROM customers WHERE id=$1`, c)
		if n := count(`SELECT count(*) FROM customer_deletions WHERE customer_id=$1`, c); n != 1 {
			t.Fatalf("deletion rows=%d", n)
		}
	})

	t.Run("receipt_backfill", func(t *testing.T) {
		gone, there := uid(8300), newCustomer("Still here", "+628110000501")
		for i, id := range []string{gone, there} {
			exec(`INSERT INTO operation_receipts(idempotency_key,op_type,scope,fingerprint,outcome)
				VALUES($1,'customer_create',$2,'f',jsonb_build_object('orderId',$3::text))`, fmt.Sprintf("cd-bf-%d", i), outlet, id)
		}
		raw, err := os.ReadFile("../db/migrations/0120_customer_soft_delete.sql")
		if err != nil {
			t.Fatal(err)
		}
		_, backfill, ok := strings.Cut(string(raw), "-- Backfill")
		if !ok {
			t.Fatal("backfill marker missing")
		}
		exec("-- Backfill" + backfill)
		if n := count(`SELECT count(*) FROM customer_deletions WHERE customer_id=$1`, gone); n != 1 {
			t.Errorf("missing customer recorded %d times", n)
		}
		if n := count(`SELECT count(*) FROM customer_deletions WHERE customer_id=$1`, there); n != 0 {
			t.Errorf("existing customer recorded")
		}
	})

	t.Run("deleted_customer_refuses_writes", func(t *testing.T) {
		c, live := newCustomer("Gone", "+628110000601"), newCustomer("Live", "+628110000602")
		var codeID string
		scalar(&codeID, `INSERT INTO discount_codes(code,type,value,is_active) VALUES('CD-FREE','fixed',1000,true) RETURNING id::text`)
		del(c)
		var cand string
		scalar(&cand, `INSERT INTO customer_dup_candidates(new_customer_id,existing_customer_id,phone) VALUES($1,$2,'x') RETURNING id::text`, c, live)
		var before string
		scalar(&before, `SELECT to_jsonb(c)::text FROM customers c WHERE id=$1`, c)
		var tagID string
		scalar(&tagID, `INSERT INTO tags(name,color) VALUES('cd-tag-2','#000000') RETURNING id::text`)
		notFound := func(label string, err error) {
			t.Helper()
			if !errors.Is(err, write.ErrNotFound) {
				t.Errorf("%s: %v", label, err)
			}
		}
		notFound("edit", wr.UpdateCustomer(ctx, c, write.Customer{Name: "Back", Phone: "+628110000601"}))
		notFound("tags", wr.SetCustomerTags(ctx, c, []string{tagID}))
		_, err := wr.CreateInteraction(ctx, c, write.Interaction{Type: "catatan", Note: "x"}, user, "c")
		notFound("note", err)
		_, err = wr.AdjustPoints(ctx, c, 5, "x", user, "c")
		notFound("points", err)
		notFound("merge into deleted", wr.MergeCustomers(ctx, cand, c, nil, user, "c"))
		notFound("merge of deleted", wr.MergeCustomers(ctx, cand, live, nil, user, "c"))
		_, err = wr.CreateDiscountCode(ctx, write.DiscountCode{Code: "CD-NEW", Type: "fixed", Value: 1, IsActive: true, CustomerID: c})
		notFound("new code", err)
		notFound("assign code", wr.UpdateDiscountCode(ctx, codeID, write.DiscountCode{Code: "CD-FREE", Type: "fixed", Value: 1000, IsActive: true, CustomerID: c}))
		var after string
		scalar(&after, `SELECT to_jsonb(c)::text FROM customers c WHERE id=$1`, c)
		if before != after {
			t.Errorf("row changed: %s -> %s", before, after)
		}
		if n := count(`SELECT (SELECT count(*) FROM customer_tags WHERE customer_id=$1) + (SELECT count(*) FROM customer_interactions WHERE customer_id=$1)
			+ (SELECT count(*) FROM discount_codes WHERE customer_id=$1)`, c); n != 0 {
			t.Errorf("child rows written: %d", n)
		}
		// A live customer still takes all of these.
		if err := wr.SetCustomerTags(ctx, live, []string{tagID}); err != nil {
			t.Error(err)
		}
		if _, err := wr.CreateInteraction(ctx, live, write.Interaction{Type: "catatan", Note: "x"}, user, "c"); err != nil {
			t.Error(err)
		}
		if err := wr.UpdateDiscountCode(ctx, codeID, write.DiscountCode{Code: "CD-FREE", Type: "fixed", Value: 1000, IsActive: true, CustomerID: live}); err != nil {
			t.Error(err)
		}
	})

	t.Run("tag_write_waiting_on_delete", func(t *testing.T) {
		c := newCustomer("Waiting", "+628110000701")
		var tagID string
		scalar(&tagID, `INSERT INTO tags(name,color) VALUES('cd-tag-3','#000000') RETURNING id::text`)
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		// Stands for a delete that holds the row and has not committed yet.
		if _, err := tx.Exec(ctx, `SELECT 1 FROM customers WHERE id=$1 FOR UPDATE`, c); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, `UPDATE customers SET deleted_at=now() WHERE id=$1`, c); err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 2)
		go func() { done <- wr.SetCustomerTags(ctx, c, []string{tagID}) }()
		go func() {
			_, err := wr.CreateInteraction(ctx, c, write.Interaction{Type: "catatan", Note: "x"}, user, "c")
			done <- err
		}()
		select {
		case err := <-done:
			t.Fatalf("write did not wait for the delete: %v", err)
		case <-time.After(500 * time.Millisecond):
		}
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		for i := 0; i < 2; i++ {
			if err := <-done; !errors.Is(err, write.ErrNotFound) {
				t.Errorf("waiting write: %v", err)
			}
		}
	})

	t.Run("late_create_of_deleted_customer_is_ok", func(t *testing.T) {
		blanked, removed := newCustomer("Late", "+628110000801"), newCustomer("Late hard", "+628110000802")
		del(blanked)
		exec(`DELETE FROM customers WHERE id=$1`, removed)
		for _, id := range []string{blanked, removed} {
			got, err := svc.CreateCustomer(ctx, service.CreateCustomerInput{ID: id, Name: "Late", Phone: "+628110000801"})
			if err != nil || got != id {
				t.Errorf("create %s: id=%s err=%v", id, got, err)
			}
		}
		if n := count(`SELECT count(*) FROM customers WHERE id=$1 AND phone=''`, blanked); n != 1 {
			t.Error("blanked row was written again")
		}
		if n := count(`SELECT count(*) FROM customers WHERE id=$1`, removed); n != 0 {
			t.Error("removed row came back")
		}
	})

	t.Run("deleted_customer_is_in_no_read", func(t *testing.T) {
		c, live := newCustomer("Unseen", "+628110000901"), newCustomer("Seen", "+628110000902")
		var segmentID string
		scalar(&segmentID, `INSERT INTO customer_segments(name,color,sort_order) VALUES('cd-all','#000000',-100) RETURNING id::text`)
		defer exec(`DELETE FROM customer_segments WHERE id=$1`, segmentID)
		del(c)
		var cand string
		scalar(&cand, `INSERT INTO customer_dup_candidates(new_customer_id,existing_customer_id,phone) VALUES($1,$2,'x') RETURNING id::text`, c, live)
		defer exec(`DELETE FROM customer_dup_candidates WHERE id=$1`, cand)
		absent := func(label string, v any, err error) {
			t.Helper()
			if err != nil {
				t.Errorf("%s: %v", label, err)
				return
			}
			raw, _ := json.Marshal(v)
			if strings.Contains(string(raw), c) {
				t.Errorf("%s shows the deleted customer", label)
			}
		}
		list, _, err := rd.Customers(ctx, 1, 100, "Pelanggan dihapus", "", "", "")
		if err == nil && len(list) != 0 {
			t.Errorf("list by placeholder name: %d rows", len(list))
		}
		list, total, err := rd.Customers(ctx, 1, 500, "", "", "", segmentID)
		absent("segment list", list, err)
		if total != count(`SELECT count(*) FROM customers WHERE merged_into IS NULL AND deleted_at IS NULL`) {
			t.Errorf("list total=%d counts deleted rows", total)
		}
		byPhone, err := rd.CustomerByPhone(ctx, "")
		absent("by phone", byPhone, err)
		lookup, err := rd.CustomerLookup(ctx, "Pelanggan dihapus", 20)
		absent("lookup", lookup, err)
		if _, err := rd.Customer(ctx, c); !errors.Is(err, read.ErrNotFound) {
			t.Errorf("detail: %v", err)
		}
		if _, err := rd.CustomerProfile(ctx, c, read.Scope{CrossAll: true}, true, ""); !errors.Is(err, read.ErrNotFound) {
			t.Errorf("profile: %v", err)
		}
		cands, n, err := rd.DupCandidates(ctx, "pending", 1, 100)
		absent("candidates", cands, err)
		if n != len(cands) {
			t.Errorf("candidate total=%d rows=%d", n, len(cands))
		}
		if _, err := rd.DupCandidate(ctx, cand); !errors.Is(err, read.ErrNotFound) {
			t.Errorf("candidate: %v", err)
		}
		// A reward every live customer earns, so an empty menu means the deleted one was skipped.
		loyalty(true)
		defer loyalty(false)
		var conditionID string
		scalar(&conditionID, `INSERT INTO loyalty_conditions(name,type,trigger,reward_type,reward_product_ids,minimum_spend)
			VALUES('cd-reward','always_on','spending_threshold','product_reward',jsonb_build_array($1::text),1) RETURNING id::text`, product)
		defer exec(`DELETE FROM loyalty_conditions WHERE id=$1`, conditionID)
		for id, want := range map[string]int{live: 1, c: 0} {
			got, err := svc.PreviewRewards(ctx, id, saleInput(id).Items, 100000, nil, outlet)
			if err != nil || len(got) != want {
				t.Errorf("reward preview of %s: %d rewards, want %d, err=%v", id, len(got), want, err)
			}
		}
	})

	t.Run("row_locks", func(t *testing.T) {
		// while holds the rows that hold selects, starts run, waits until it blocks on them,
		// calls check, then releases them and returns run's error.
		while := func(t *testing.T, hold, id string, run func() error, check func()) {
			t.Helper()
			tx, err := pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(ctx)
			if _, err := tx.Exec(ctx, hold, id); err != nil {
				t.Fatal(err)
			}
			done := make(chan error, 1)
			go func() { done <- run() }()
			deadline := time.Now().Add(5 * time.Second)
			for count(`SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'`) == 0 {
				select {
				case err := <-done:
					t.Fatalf("did not wait for the held row: %v", err)
				case <-time.After(20 * time.Millisecond):
				}
				if time.Now().After(deadline) {
					t.Fatal("never blocked on the held row")
				}
			}
			check()
			if err := tx.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if err := <-done; err != nil {
				t.Errorf("after release: %v", err)
			}
		}
		locked := func(sql, id string) bool {
			t.Helper()
			_, err := pool.Exec(ctx, sql+` FOR UPDATE NOWAIT`, id)
			var pgErr *pgconn.PgError
			if err != nil && (!errors.As(err, &pgErr) || pgErr.Code != "55P03") {
				t.Fatal(err)
			}
			return err != nil
		}

		t.Run("delete_waits_for_a_merged_record", func(t *testing.T) {
			keeper, dup := newCustomer("Lock keeper", "+628110002001"), newCustomer("Lock dup", "+628110002002")
			mergeInto(dup, keeper)
			while(t, `SELECT 1 FROM customers WHERE id=$1 FOR KEY SHARE`, dup,
				func() error { return wr.DeleteCustomer(ctx, keeper) }, func() {})
		})

		t.Run("delete_takes_the_candidate_before_the_customer", func(t *testing.T) {
			c, other := newCustomer("Lock cand", "+628110002003"), newCustomer("Lock other", "+628110002004")
			var cand string
			scalar(&cand, `INSERT INTO customer_dup_candidates(new_customer_id,existing_customer_id,phone) VALUES($1,$2,'x') RETURNING id::text`, c, other)
			while(t, `SELECT 1 FROM customer_dup_candidates WHERE id=$1 FOR UPDATE`, cand,
				func() error { return wr.DeleteCustomer(ctx, c) }, func() {
					if locked(`SELECT 1 FROM customers WHERE id=$1`, c) {
						t.Error("customer locked before the candidate")
					}
				})
		})

		t.Run("code_update_takes_the_code_before_the_customer", func(t *testing.T) {
			c := newCustomer("Lock code", "+628110002005")
			var codeID string
			scalar(&codeID, `INSERT INTO discount_codes(code,type,value,is_active) VALUES('CD-LOCK','fixed',1000,true) RETURNING id::text`)
			defer exec(`DELETE FROM discount_codes WHERE id=$1`, codeID)
			while(t, `SELECT 1 FROM customers WHERE id=$1 FOR UPDATE`, c, func() error {
				return wr.UpdateDiscountCode(ctx, codeID, write.DiscountCode{Code: "CD-LOCK", Type: "fixed", Value: 1000, IsActive: true, CustomerID: c})
			}, func() {
				if !locked(`SELECT 1 FROM discount_codes WHERE id=$1`, codeID) {
					t.Error("code not locked while waiting for the customer")
				}
			})
		})
	})

	t.Run("reminders_skip_merged_customers", func(t *testing.T) {
		keeper, dup := newCustomer("Rem keeper", "+628110001001"), newCustomer("Rem dup", "+628110001002")
		exec(`UPDATE customers SET birthday='1990-05-05', anniversary='2015-05-06' WHERE id = ANY($1::uuid[])`, []string{keeper, dup})
		mergeInto(dup, keeper)
		today := time.Date(2026, 5, 4, 0, 0, 0, 0, time.UTC)
		for _, kind := range []string{"birthday", "anniversary"} {
			rows, total, err := rd.Reminders(ctx, today, 7, kind, 1, 50)
			if err != nil || total != 1 || len(rows) != 1 {
				t.Errorf("%s: total=%d err=%v", kind, total, err)
			}
		}
		del(keeper)
		if _, total, err := rd.Reminders(ctx, today, 7, "all", 1, 50); err != nil || total != 0 {
			t.Errorf("after delete: total=%d err=%v", total, err)
		}
	})

	t.Run("phone_of_deleted_customer_is_free", func(t *testing.T) {
		old := newCustomer("Old owner", "+628110001101")
		del(old)
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		if err := write.ApplyCustomerImportCreates(ctx, tx, []csvimport.CustomerCreate{{Name: "Imported", Phone: "+628110001101"}}); err != nil {
			t.Fatal(err)
		}
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		if n := count(`SELECT count(*) FROM customers WHERE phone='+628110001101' AND deleted_at IS NULL`); n != 1 {
			t.Errorf("imported rows=%d", n)
		}
		made, err := wr.CreateCustomer(ctx, write.Customer{Name: "Typed", Phone: "+628110001102"})
		if err != nil {
			t.Fatal(err)
		}
		if n := count(`SELECT count(*) FROM customer_dup_candidates WHERE new_customer_id=$1 OR existing_customer_id=$1`, made); n != 0 {
			t.Errorf("candidate rows=%d", n)
		}
	})

	item := func(typ, key string, payload map[string]any) syncpkg.BatchItem {
		raw, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		return syncpkg.BatchItem{Type: typ, IdempotencyKey: key, Payload: raw}
	}
	orderItem := func(customer string) syncpkg.BatchItem {
		n := seq.Add(1)
		return item("order", fmt.Sprintf("cd-sale-%d", n), map[string]any{
			"orderUuid": fmt.Sprintf("00000000-0000-4000-8003-%012d", n), "orderNumber": fmt.Sprintf("CD-%d", n), "deviceId": "00000000-0000-4000-8000-0000000000cd",
			"customerId": customer, "customerName": "Sale name", "paymentMethod": "cash", "amountPaid": 100000,
			"items": []map[string]any{{"productId": product, "productName": "p", "variantSize": "110ml", "price": 100000, "quantity": 1, "subtotal": 100000}},
		})
	}
	send := func(t *testing.T, items ...syncpkg.BatchItem) []syncpkg.ItemResult {
		t.Helper()
		res, err := engine.ProcessBatch(ctx, caller, items)
		if err != nil {
			t.Fatal(err)
		}
		return res.Results
	}
	// without checks a stored sale that carries no customer and no points, with its mark.
	without := func(t *testing.T, r syncpkg.ItemResult, reason string) {
		t.Helper()
		if r.Status != "ok" {
			t.Fatalf("sale: status=%s code=%s err=%s", r.Status, r.Code, r.Error)
		}
		var cust, warn *string
		var name string
		var earned int
		var total, paid float64
		if err := pool.QueryRow(ctx, `SELECT customer_id::text, customer_name, points_earned, total::float8, amount_paid::float8, customer_warning_reason FROM orders WHERE id=$1`,
			r.OrderID).Scan(&cust, &name, &earned, &total, &paid, &warn); err != nil {
			t.Fatal(err)
		}
		if cust != nil || name != "Sale name" || earned != 0 || total != 100000 || paid != 100000 || warn == nil || *warn != reason {
			t.Errorf("customer=%v name=%q earned=%d total=%v paid=%v warn=%v", cust, name, earned, total, paid, warn)
		}
		if n := count(`SELECT count(*) FROM point_transactions WHERE order_id=$1`, r.OrderID); n != 0 {
			t.Errorf("ledger rows=%d", n)
		}
		o, err := rd.Order(ctx, read.Scope{CrossAll: true}, r.OrderID)
		if err != nil {
			t.Fatal(err)
		}
		if raw, _ := json.Marshal(o); !strings.Contains(string(raw), `"customerWarningReason":"`+reason+`"`) {
			t.Errorf("order read lacks the mark: %s", raw)
		}
	}

	for _, on := range []bool{false, true} {
		t.Run(fmt.Sprintf("sales_loyalty_%v", on), func(t *testing.T) {
			loyalty(on)
			defer loyalty(false)
			n := 0
			if on {
				n = 1
			}
			phone := func(i int) string { return fmt.Sprintf("+6281500%d%04d", n, i) }

			t.Run("sale_of_deleted_customer_arrives", func(t *testing.T) {
				c := newCustomer("Sold", phone(1))
				del(c)
				without(t, send(t, orderItem(c))[0], "customer_deleted")
			})

			t.Run("sale_of_merged_then_deleted_customer", func(t *testing.T) {
				keeper, dup := newCustomer("Sold", phone(2)), newCustomer("Sold old", phone(3))
				mergeInto(dup, keeper)
				del(keeper)
				without(t, send(t, orderItem(dup))[0], "customer_deleted")
			})

			t.Run("shift_close_after_that_sale", func(t *testing.T) {
				c := newCustomer("Sold", phone(4))
				del(c)
				shift := uid(8400)
				exec(`INSERT INTO shifts(id,outlet_id,cashier_id,cashier_name,status,opened_at,starting_cash) VALUES($1,$2,$3,'c','open',now(),0)`, shift, outlet, user)
				sale := orderItem(c)
				var p map[string]any
				if err := json.Unmarshal(sale.Payload, &p); err != nil {
					t.Fatal(err)
				}
				p["shiftId"] = shift
				res := send(t, item("order", sale.IdempotencyKey, p),
					item("shift_close", fmt.Sprintf("cd-close-%d", seq.Add(1)), map[string]any{"shiftId": shift, "closingCash": 100000}))
				without(t, res[0], "customer_deleted")
				if res[1].Status != "ok" {
					t.Errorf("close: %s %s", res[1].Code, res[1].Error)
				}
			})

			t.Run("sale_with_recorded_hard_delete", func(t *testing.T) {
				c := newCustomer("Sold", phone(5))
				exec(`DELETE FROM customers WHERE id=$1`, c)
				without(t, send(t, orderItem(c))[0], "customer_deleted")
			})

			t.Run("sale_with_refused_create", func(t *testing.T) {
				c := uid(8500)
				exec(`INSERT INTO sync_review_items(idempotency_key,outlet_id,op_type,payload,client_created_at,reported_by)
					VALUES($1,$2,'customer_create',jsonb_build_object('customerId',$3::text),now(),$4)`, "cd-refused-"+c, outlet, strings.ToUpper(c), user)
				without(t, send(t, orderItem(c))[0], "customer_not_created")
			})

			t.Run("sale_of_unknown_customer_still_retries", func(t *testing.T) {
				c := uid(8600)
				sale := orderItem(c)
				r := send(t, sale)[0]
				if r.Status != "error" || r.Retryable == nil || !*r.Retryable {
					t.Fatalf("status=%s retryable=%v", r.Status, r.Retryable)
				}
				res := send(t, item("customer_create", fmt.Sprintf("cd-create-%d", seq.Add(1)),
					map[string]any{"customerId": c, "name": "Late", "phone": phone(6)}), sale)
				if res[0].Status != "ok" || res[1].Status != "ok" {
					t.Fatalf("create=%s %s sale=%s %s", res[0].Status, res[0].Error, res[1].Status, res[1].Error)
				}
				if k := count(`SELECT count(*) FROM orders WHERE id=$1 AND customer_id=$2 AND customer_warning_reason IS NULL`, res[1].OrderID, c); k != 1 {
					t.Error("sale was stored without its customer")
				}
			})

			t.Run("per_customer_code_is_not_refused", func(t *testing.T) {
				c := newCustomer("Sold", phone(7))
				del(c)
				code := fmt.Sprintf("CD-LIMIT-%d", seq.Add(1))
				exec(`INSERT INTO discount_codes(code,type,value,is_active,per_customer_limit) VALUES($1,'fixed',10000,true,1)`, code)
				in := saleInput(c)
				in.DiscountCode, in.AmountPaid = code, 90000
				id, _, _, err := svc.CreateOrder(ctx, in)
				if err != nil {
					t.Fatalf("direct sale: %v", err)
				}
				var reason *string
				scalar(&reason, `SELECT discount_warning_reason FROM orders WHERE id=$1`, id)
				if reason != nil && strings.Contains(*reason, "requires_customer") {
					t.Errorf("warning %q", *reason)
				}
			})

			t.Run("sale_with_points_spent_arrives", func(t *testing.T) {
				c := newCustomer("Sold", phone(8))
				del(c)
				sale := orderItem(c)
				var p map[string]any
				if err := json.Unmarshal(sale.Payload, &p); err != nil {
					t.Fatal(err)
				}
				p["pointsRedeemed"], p["amountPaid"] = 10, 99000
				r := send(t, item("order", sale.IdempotencyKey, p))[0]
				if r.Status != "ok" {
					t.Fatalf("sale: %s %s", r.Code, r.Error)
				}
				// Nothing is taken from anybody's points; the shortfall is marked like any other.
				if k := count(`SELECT count(*) FROM orders WHERE id=$1 AND customer_id IS NULL AND points_redeemed=0
					AND total=100000 AND amount_paid=99000 AND tender_warning`, r.OrderID); k != 1 {
					t.Error("sale with points spent was not stored and marked")
				}
			})

			t.Run("replay_returns_same_order", func(t *testing.T) {
				c := newCustomer("Sold", phone(9))
				del(c)
				sale := orderItem(c)
				first := send(t, sale)[0]
				again := send(t, sale)[0]
				if again.Status != "duplicate" || again.OrderID != first.OrderID {
					t.Errorf("replay: %s %s want %s", again.Status, again.OrderID, first.OrderID)
				}
			})

			t.Run("void_replacement_with_deleted_customer", func(t *testing.T) {
				c := newCustomer("Sold", phone(10))
				old := mustSale(c)
				del(c)
				res, err := svc.VoidAndReplace(ctx, service.VoidInput{OutletID: outlet, OrderID: old, Reason: service.VoidReasonTest, Mode: service.VoidModeReplace,
					Source: service.VoidSourceBackoffice, UserID: user, UserName: "c", DeviceID: "bo", ClientVoidUUID: uid(8700), CanVoidAny: true}, saleInput(c))
				if err != nil {
					t.Fatal(err)
				}
				if k := count(`SELECT count(*) FROM orders WHERE id=$1 AND customer_id IS NULL AND total=100000 AND customer_warning_reason='customer_deleted'`, res.ReplacementOrderID); k != 1 {
					t.Errorf("replacement %q not stored without the customer", res.ReplacementOrderID)
				}
			})
		})
	}
}
