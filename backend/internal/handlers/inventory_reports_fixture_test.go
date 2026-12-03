package handlers

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/mandalika/pos-backend/internal/bizday"
	"github.com/mandalika/pos-backend/internal/ledger"
)

// irEnv seeds the fixtures of the inventory reports gate. Every case builds its own outlet, so
// cases never see each other's rows. Ledger rows go in through ledger.Record in chronological
// order (the stock health probes follow seq, and a row's occurred_at never reorders it). Orders,
// refunds and voids are plain rows: the reads only look at the ledger and at these tables.
type irEnv struct {
	t    *testing.T
	ctx  context.Context
	pool *pgxpool.Pool
	n    int
	user string
	bal  map[string]int // running on-hand per outlet|product, the qty_before of the next ledger row
}

func newIREnv(t *testing.T, ctx context.Context, pool *pgxpool.Pool) *irEnv {
	e := &irEnv{t: t, ctx: ctx, pool: pool, bal: map[string]int{}}
	e.user = e.id()
	e.exec(`INSERT INTO users(id,email,password_hash,display_name,role) VALUES($1,'ir-cashier@example.invalid','x','IR Kasir','cashier')`, e.user)
	return e
}

func (e *irEnv) id() string {
	e.n++
	return fmt.Sprintf("00000000-0000-4000-9200-%012d", e.n)
}

func (e *irEnv) exec(sql string, args ...any) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, sql, args...); err != nil {
		e.t.Fatalf("%v: %s", err, sql)
	}
}

// outlet inserts an active outlet in the given zone ("" = the default zone).
func (e *irEnv) outlet(tz string) string {
	id := e.id()
	if tz == "" {
		tz = "Asia/Jakarta"
	}
	e.exec(`INSERT INTO outlets(id,name,timezone) VALUES($1,$2,$3)`, id, "IR outlet "+id[len(id)-4:], tz)
	return id
}

// product inserts a product with one variant, size "std".
func (e *irEnv) product() string {
	id := e.id()
	e.exec(`INSERT INTO products(id,name) VALUES($1,$2)`, id, "IR product "+id[len(id)-4:])
	e.exec(`INSERT INTO product_variants(product_id,size,price,stock,sku) VALUES($1,'std',1000,0,$2)`, id, "IRSKU"+id[len(id)-4:])
	return id
}

// day is 00:00 of the outlet-zone day n days before the day of now.
func irDay(tz string, now time.Time, n int) time.Time {
	z := bizday.Zone(tz)
	y, m, d := now.In(z).Date()
	return time.Date(y, m, d-n, 0, 0, 0, 0, z)
}

// move appends one ledger row of the variant at the outlet; before/after follow the running balance.
func (e *irEnv) move(outlet, pid string, kind ledger.Kind, refType, refID, dedupe string, qty int, at time.Time) {
	e.t.Helper()
	k := outlet + "|" + pid
	before := e.bal[k]
	e.bal[k] = before + qty
	tx, err := e.pool.Begin(e.ctx)
	if err != nil {
		e.t.Fatal(err)
	}
	defer tx.Rollback(e.ctx)
	if _, err := ledger.Record(e.ctx, tx, ledger.Document{
		Key: dedupe, Kind: kind, LocationType: ledger.LocOutlet, LocationID: outlet,
		RefType: refType, RefID: refID, OccurredAt: at,
		Lines: []ledger.Line{{ProductID: pid, VariantSize: "std", Qty: qty, QtyBefore: before, QtyAfter: before + qty, DedupeKey: dedupe}},
	}); err != nil {
		e.t.Fatalf("ledger %s: %v", dedupe, err)
	}
	if err := tx.Commit(e.ctx); err != nil {
		e.t.Fatal(err)
	}
}

// deliver puts qty on hand (a goods receipt) at the given time.
func (e *irEnv) deliver(outlet, pid string, qty int, at time.Time) {
	e.t.Helper()
	e.move(outlet, pid, ledger.KindReceipt, "goods_receipt", e.id(), "ir-receipt:"+e.id(), qty, at)
}

// opening writes an opening row (a go-live count or a backfill) with the given ref type.
func (e *irEnv) opening(outlet, pid, refType string, qty int, at time.Time) {
	e.t.Helper()
	e.move(outlet, pid, ledger.KindOpening, refType, e.id(), "ir-opening:"+e.id(), qty, at)
}

// settle writes the running balance of the variant as the outlet's live stock.
func (e *irEnv) settle(outlet, pid string) {
	e.t.Helper()
	e.setStock(outlet, pid, e.bal[outlet+"|"+pid])
}

func (e *irEnv) setStock(outlet, pid string, qty int) {
	e.t.Helper()
	e.exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,'std',$3)
	        ON CONFLICT (outlet_id,product_id,variant_size) DO UPDATE SET stock=EXCLUDED.stock`, outlet, pid, qty)
}

// sale makes a completed order of one line and its sale ledger row, and returns the order and line ids.
func (e *irEnv) sale(outlet, pid string, qty int, at time.Time) (orderID, itemID string) {
	e.t.Helper()
	orderID, itemID = e.id(), e.id()
	e.exec(`INSERT INTO orders(id,order_number,order_uuid,idempotency_key,outlet_id,cashier_id,cashier_name,subtotal,total,payment_method,amount_paid,status)
	        VALUES($1,$2,gen_random_uuid(),$2,$3,$4,'IR Kasir',1000,1000,'cash',1000,'completed')`, orderID, "IR-"+orderID, outlet, e.user)
	e.exec(`INSERT INTO order_items(id,order_id,product_id,product_name,variant_size,price,quantity,subtotal) VALUES($1,$2,$3,'IR',$4,1000,$5,1000)`,
		itemID, orderID, pid, "std", qty)
	e.move(outlet, pid, ledger.KindSale, "order", orderID, "sale:"+itemID, -qty, at)
	return orderID, itemID
}

// giveaway writes the one-unit giveaway row of a completed sale: like the real one it shares the
// sale's order id as ref_id and is keyed giveaway:<order id>.
func (e *irEnv) giveaway(outlet, pid, orderID string, at time.Time) {
	e.t.Helper()
	e.move(outlet, pid, ledger.KindSale, "order", orderID, "giveaway:"+orderID, -1, at)
}

// voidGiveaway is the restock of a voided order's giveaway unit (VoidOrder restocks it too).
func (e *irEnv) voidGiveaway(outlet, pid, orderID string, at time.Time) {
	e.t.Helper()
	e.move(outlet, pid, ledger.KindVoid, "order", orderID, "void:"+orderID+":giveaway:"+orderID, 1, at)
}

// void records the audit row of a voided order; restock also writes the void ledger row that
// returns the stock (a skip_counted choice leaves the stock where it is).
func (e *irEnv) void(outlet, pid, orderID, itemID string, qty int, restock bool, at time.Time) {
	e.t.Helper()
	e.exec(`INSERT INTO order_voids(order_id,outlet_id,business_date,after_close,counted_in_close,source,authority,mode,reason_code,
	          original_total,original_payment_method,original_tenders,visit_reversed,erp_document_key)
	        VALUES($1,$2,current_date,false,false,'pos','own_shift','none','salah_barang',1000,'cash','[]'::jsonb,false,$3)`, orderID, outlet, "void:"+orderID)
	if restock {
		e.move(outlet, pid, ledger.KindVoid, "order", orderID, "void:"+orderID+":"+itemID, qty, at)
	}
}

// refund records a refund of qty units of an order line, paid at returnOutlet (A18 when it is
// not the selling outlet) and restocked there.
func (e *irEnv) refund(returnOutlet, pid, orderID, itemID string, qty int, at time.Time) {
	e.t.Helper()
	id := e.id()
	e.exec(`INSERT INTO order_refunds(id,order_id,outlet_id,seq,scope,amount,computed_amount,payment_method,reason,ledger_document_key,refunded_at)
	        VALUES($1,$2,$3,(SELECT count(*)+1 FROM order_refunds WHERE order_id=$2),'partial',1000,1000,'cash','IR',$4,$5)`, id, orderID, returnOutlet, "refund:"+id, at)
	e.exec(`INSERT INTO order_refund_items(refund_id,order_item_id,quantity,amount,restocked) VALUES($1,$2,$3,1000,true)`, id, itemID, qty)
	e.move(returnOutlet, pid, ledger.KindRefund, "order", orderID, "refund:"+id, qty, at)
}

// transfer inserts a transfer of qty units into dest (an outlet or warehouse id) with the given status.
func (e *irEnv) transfer(destKind, dest, sourceWarehouse, pid, status string, qty int) {
	e.t.Helper()
	id := e.id()
	col := "dest_outlet_id"
	if destKind == "warehouse" {
		col = "dest_warehouse_id"
	}
	e.exec(`INSERT INTO transfers(id,status,source_warehouse_id,`+col+`) VALUES($1,$2,$3,$4)`, id, status, sourceWarehouse, dest)
	e.exec(`INSERT INTO transfer_items(transfer_id,product_id,variant_size,sent_qty) VALUES($1,$2,'std',$3)`, id, pid, qty)
}
