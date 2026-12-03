package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/mandalika/pos-backend/internal/integration/erp"
)

// srCheckIn is what the check-in subtests borrow from TestStoreReturnsPostgres: its fixture ids,
// tokens and the helpers that drive and read the shared database.
type srCheckIn struct {
	pool *pgxpool.Pool
	ctx  context.Context

	outA, whW, adminU, admin2, mgrAll, mgrA, p1, p2               string
	tokAdmin, tokAdmin2, tokMgrAll, tokMgrAllA, tokMgrA, tokClerk string

	exec       func(sql string, args ...any)
	num        func(sql string, args ...any) int
	str        func(sql string, args ...any) string
	setStock   func(loc, id, pid, size string, qty int)
	call       func(method, path, token, key string, body any) (int, http.Header, string)
	srApproved func(prefix string, lines ...map[string]any) string
	srSend     func(token, key, id string) (int, string)
	srStatus   func(id string) string
	transferOf func(id string) string
	moveRow    func(kind, tid, pid, size string) [4]string
	aStock     func(pid, size string) int
	aSeq       func() int
	resetA     func()
}

const (
	msgCIRole = "Hanya admin atau Manajer Semua Outlet yang bisa menerima retur."
	msgCISelf = "Pembuat, penyetuju atau pengirim retur tidak boleh menerima retur ini."
)

// srCheckInSubtests: Task 6, the warehouse check-in (Baik / Rusak / Hilang).
func srCheckInSubtests(t *testing.T, e srCheckIn) {
	// Fixture of the counted-once table: A P1/M 10, P2/L 10; W P1/M 0, P2/L -5; Retur P1/M 5, P2/L 2.
	reset := func() {
		e.resetA()
		e.setStock("warehouse", e.whW, e.p2, "L", -5)
	}
	wStock := func(pid, size string) int {
		return e.num(`SELECT stock FROM warehouse_variant_stock WHERE warehouse_id=$1 AND product_id=$2 AND variant_size=$3`, e.whW, pid, size)
	}
	lineID := func(rid, pid, size string) string {
		return e.str(`SELECT id::text FROM store_return_lines WHERE return_id=$1 AND product_id=$2 AND variant_size=$3`, rid, pid, size)
	}
	// ciBody: P1/M Baik 3 Rusak 1 Hilang 1, P2/L Baik 1 Rusak 1 Hilang 0.
	ciBody := func(rid, note string) map[string]any {
		return map[string]any{"note": note, "lines": []map[string]any{
			{"lineId": lineID(rid, e.p1, "M"), "goodQty": 3, "damagedQty": 1, "missingQty": 1},
			{"lineId": lineID(rid, e.p2, "L"), "goodQty": 1, "damagedQty": 1, "missingQty": 0},
		}}
	}
	checkIn := func(token, key, rid string, body any) (int, string) {
		code, _, out := e.call("POST", "/inventory/store-returns/"+rid+"/check-in", token, key, body)
		return code, out
	}
	// sentRetur: an approved Retur (created by clerk, approved by mgrA) sent by the clerk.
	sentRetur := func(prefix string) string {
		t.Helper()
		reset()
		id := e.srApproved(prefix)
		if code, out := e.srSend(e.tokClerk, prefix+"-send", id); code != http.StatusOK {
			t.Fatalf("send: %d %s", code, out)
		}
		return id
	}
	// approvedBy: a Retur created and submitted by creatorTok (active outlet A) and approved by approverTok.
	approvedBy := func(prefix, creatorTok, approverTok string) string {
		t.Helper()
		lines := []map[string]any{
			{"productId": e.p1, "variantSize": "M", "qty": 5, "reasonCode": "damaged"},
			{"productId": e.p2, "variantSize": "L", "qty": 2, "reasonCode": "other", "note": "tidak laku"},
		}
		code, _, out := e.call("POST", "/inventory/store-returns", creatorTok, prefix+"-create",
			map[string]any{"warehouseId": e.whW, "note": "retur uji", "lines": lines})
		if code != http.StatusCreated {
			t.Fatalf("create: %d %s", code, out)
		}
		var env struct{ Data struct{ ID string } }
		if err := json.Unmarshal([]byte(out), &env); err != nil {
			t.Fatal(err)
		}
		id := env.Data.ID
		if code, _, out := e.call("POST", "/inventory/store-returns/"+id+"/submit", creatorTok, prefix+"-submit", nil); code != http.StatusOK {
			t.Fatalf("submit: %d %s", code, out)
		}
		if code, _, out := e.call("POST", "/inventory/store-returns/"+id+"/approve", approverTok, prefix+"-approve", map[string]any{}); code != http.StatusOK {
			t.Fatalf("approve: %d %s", code, out)
		}
		return id
	}
	movs := func(tid string) int { return e.num(`SELECT count(*)::int FROM stock_movements WHERE ref_id=$1`, tid) }
	untouched := func(t *testing.T, id string) {
		t.Helper()
		if got := e.srStatus(id); got != "sent" {
			t.Errorf("status = %s, want sent", got)
		}
		if got := e.str(`SELECT status FROM transfers WHERE id=$1`, e.transferOf(id)); got != "in_transit" {
			t.Errorf("transfer = %s, want in_transit", got)
		}
		if g1, g2 := wStock(e.p1, "M"), wStock(e.p2, "L"); g1 != 0 || g2 != -5 {
			t.Errorf("W = %d / %d, want 0 / -5", g1, g2)
		}
	}

	t.Run("checkin_counted_once", func(t *testing.T) {
		id := sentRetur("ci-co")
		tid := e.transferOf(id)
		if a1, a2 := e.aStock(e.p1, "M"), e.aStock(e.p2, "L"); a1 != 5 || a2 != 8 {
			t.Fatalf("after send A = %d / %d, want 5 / 8", a1, a2)
		}
		if movs(tid) != 2 {
			t.Fatalf("movements after send = %d, want 2", movs(tid))
		}
		seq := e.aSeq()
		code, out := checkIn(e.tokAdmin, "ci-co-1", id, ciBody(id, "satu hilang, dua rusak"))
		if code != http.StatusOK {
			t.Fatalf("check-in: %d %s", code, out)
		}
		if g1, g2 := wStock(e.p1, "M"), wStock(e.p2, "L"); g1 != 3 || g2 != -4 {
			t.Errorf("W = %d / %d, want 3 / -4", g1, g2)
		}
		if a1, a2 := e.aStock(e.p1, "M"), e.aStock(e.p2, "L"); a1 != 5 || a2 != 8 {
			t.Errorf("A = %d / %d, want unchanged 5 / 8", a1, a2)
		}
		if e.aSeq() != seq {
			t.Errorf("check-in moved A's seq")
		}
		tt := e.str(`SELECT coalesce(tanda_terima_no,'') FROM transfers WHERE id=$1`, tid)
		if !strings.HasPrefix(tt, "TT-") {
			t.Errorf("tanda terima = %q", tt)
		}
		// transfer_in then write_off per key, before/after chain continuous.
		if got := e.moveRow("transfer_in", tid, e.p1, "M"); got != [4]string{"4", "0", "4", tt} {
			t.Errorf("P1/M transfer_in = %v", got)
		}
		if got := e.moveRow("transfer_in", tid, e.p2, "L"); got != [4]string{"2", "-5", "-3", tt} {
			t.Errorf("P2/L transfer_in = %v", got)
		}
		if got := e.moveRow("write_off", tid, e.p1, "M"); got != [4]string{"-1", "4", "3", tt} {
			t.Errorf("P1/M write_off = %v", got)
		}
		if got := e.moveRow("write_off", tid, e.p2, "L"); got != [4]string{"-1", "-3", "-4", tt} {
			t.Errorf("P2/L write_off = %v", got)
		}
		if got := e.num(`SELECT count(*)::int FROM stock_movements WHERE kind='transfer_in' AND ref_id=$1 AND 'variance'=ANY(flags) AND 'sent:5'=ANY(flags)`, tid); got != 1 {
			t.Errorf("variance/sent:5 flagged transfer_in rows = %d, want 1", got)
		}
		// Sum of the transfer's movements per key = -(Rusak + Hilang).
		for _, k := range []struct {
			pid, size string
			want      int
		}{{e.p1, "M", -2}, {e.p2, "L", -1}} {
			if got := e.num(`SELECT sum(qty)::int FROM stock_movements WHERE ref_id=$1 AND product_id=$2 AND variant_size=$3`, tid, k.pid, k.size); got != k.want {
				t.Errorf("movements of %s/%s sum %d, want %d", k.pid[len(k.pid)-1:], k.size, got, k.want)
			}
		}
		if movs(tid) != 6 {
			t.Errorf("movements = %d, want 6 (2 out, 2 in, 2 write-off)", movs(tid))
		}
		if got := e.str(`SELECT received_qty||'/'||difference FROM transfer_items WHERE transfer_id=$1 AND product_id=$2`, tid, e.p1); got != "4/-1" {
			t.Errorf("P1 item received/difference = %s, want 4/-1", got)
		}
		if got := e.str(`SELECT received_qty||'/'||difference FROM transfer_items WHERE transfer_id=$1 AND product_id=$2`, tid, e.p2); got != "2/0" {
			t.Errorf("P2 item received/difference = %s, want 2/0", got)
		}
		if got := e.str(`SELECT discrepancy_reason FROM transfers WHERE id=$1`, tid); got != "Hilang (retur)" {
			t.Errorf("discrepancy_reason = %q", got)
		}
		if got := e.str(`SELECT status||'|'||check_in_note||'|'||checked_in_by FROM store_returns WHERE id=$1`, id); got != "checked_in|satu hilang, dua rusak|"+e.adminU {
			t.Errorf("Retur row = %q", got)
		}
		if got := e.str(`SELECT string_agg(good_qty||'/'||damaged_qty||'/'||missing_qty, ' ' ORDER BY product_id) FROM store_return_lines WHERE return_id=$1`, id); got != "3/1/1 1/1/0" {
			t.Errorf("line counts = %q", got)
		}
		if got := e.str(`SELECT string_agg(action, ',' ORDER BY id) FROM inventory_doc_events WHERE doc_type='store_return' AND doc_id=$1 AND action IN ('sent','checked_in')`, id); got != "sent,checked_in" {
			t.Errorf("events = %q", got)
		}
		if got := e.num(`SELECT count(*)::int FROM transfers WHERE dest_warehouse_id=$1 AND status='in_transit' AND id=$2`, e.whW, tid); got != 0 {
			t.Errorf("transfer still in transit")
		}
	})

	t.Run("checkin_negative_warehouse", func(t *testing.T) {
		reset()
		id := e.srApproved("ci-neg", map[string]any{"productId": e.p2, "variantSize": "L", "qty": 2, "reasonCode": "damaged"})
		if code, out := e.srSend(e.tokClerk, "ci-neg-send", id); code != http.StatusOK {
			t.Fatalf("send: %d %s", code, out)
		}
		body := map[string]any{"note": "satu rusak", "lines": []map[string]any{
			{"lineId": lineID(id, e.p2, "L"), "goodQty": 1, "damagedQty": 1, "missingQty": 0}}}
		if code, out := checkIn(e.tokAdmin, "ci-neg-1", id, body); code != http.StatusOK {
			t.Fatalf("check-in on a negative warehouse: %d %s", code, out)
		}
		if got := wStock(e.p2, "L"); got != -4 {
			t.Errorf("W P2/L = %d, want -4", got)
		}
	})

	t.Run("checkin_outbox_held", func(t *testing.T) {
		id := sentRetur("ci-ob")
		tid := e.transferOf(id)
		if code, out := checkIn(e.tokAdmin, "ci-ob-1", id, ciBody(id, "n")); code != http.StatusOK {
			t.Fatalf("check-in: %d %s", code, out)
		}
		for _, key := range []string{"transfer_in:" + tid, "write_off:return:" + id} {
			if got := e.num(`SELECT count(*)::int FROM erp_outbox WHERE doc_key=$1 AND location_type='warehouse'`, key); got != 1 {
				t.Errorf("warehouse outbox rows for %s = %d, want 1", key, got)
				continue
			}
			var hd erp.OutboxHeader
			if err := e.pool.QueryRow(e.ctx, `SELECT id::text, document_id::text, kind, location_type, location_id::text, ref_type, ref_id::text,
			    coalesce(ref_number,''), part, part_count, created_at FROM erp_outbox WHERE doc_key=$1`, key).Scan(
				&hd.ID, &hd.DocumentID, &hd.Kind, &hd.LocationType, &hd.LocationID, &hd.RefType, &hd.RefID, &hd.RefNumber, &hd.Part, &hd.PartCount, &hd.CreatedAt); err != nil {
				t.Fatal(err)
			}
			in, err := erp.LoadBuildInput(e.ctx, e.pool, hd, "mandalika")
			if err != nil {
				t.Fatal(err)
			}
			if _, hold, err := erp.BuildDocument(in); err != nil || !strings.Contains(hold, "ERP belum menerima dokumen gudang") {
				t.Errorf("%s: hold=%q err=%v, want the warehouse hold", key, hold, err)
			}
		}
		if got := e.num(`SELECT count(*)::int FROM erp_outbox WHERE ref_id=$1 AND location_type='outlet'`, tid); got != 1 {
			t.Errorf("outlet outbox rows of the transfer = %d, want only the send's transfer_out", got)
		}
	})

	t.Run("checkin_eligibility", func(t *testing.T) {
		id := sentRetur("ci-el")
		tid := e.transferOf(id)
		n0 := movs(tid)
		for name, tok := range map[string]string{"mgrA": e.tokMgrA, "clerk": e.tokClerk} {
			code, out := checkIn(tok, "ci-el-"+name, id, ciBody(id, "n"))
			if code != http.StatusForbidden {
				t.Errorf("%s: %d %s, want 403", name, code, out)
			}
			if name == "mgrA" && !strings.Contains(out, msgCIRole) {
				t.Errorf("mgrA message: %s", out)
			}
			untouched(t, id)
		}
		// all_outlets revoked after the token was issued: the DB wins.
		e.exec(`UPDATE users SET all_outlets=false WHERE id=$1`, e.mgrAll)
		t.Cleanup(func() { e.exec(`UPDATE users SET all_outlets=true WHERE id=$1`, e.mgrAll) })
		code, out := checkIn(e.tokMgrAll, "ci-el-all", id, ciBody(id, "n"))
		if code != http.StatusForbidden || !strings.Contains(out, msgCIRole) {
			t.Errorf("revoked mgrAll: %d %s, want 403", code, out)
		}
		untouched(t, id)
		if movs(tid) != n0 {
			t.Errorf("refusals wrote movements")
		}
		// Eligibility comes before state: a refused caller learns nothing about a non-sent Retur.
		draft := e.srApproved("ci-el-ap")
		if code, _ := checkIn(e.tokMgrA, "ci-el-ap-1", draft, ciBody(draft, "n")); code != http.StatusForbidden {
			t.Errorf("restricted manager on an approved Retur: %d, want 403 (not 409)", code)
		}
	})

	t.Run("checkin_four_eyes", func(t *testing.T) {
		// X: approved by adminU, sent by admin2.
		reset()
		x := approvedBy("ci-x", e.tokClerk, e.tokAdmin)
		if code, out := e.srSend(e.tokAdmin2, "ci-x-send", x); code != http.StatusOK {
			t.Fatalf("send: %d %s", code, out)
		}
		for name, tok := range map[string]string{"approver adminU": e.tokAdmin, "sender admin2": e.tokAdmin2} {
			code, out := checkIn(tok, "ci-x-"+name, x, ciBody(x, "n"))
			if code != http.StatusConflict || !strings.Contains(out, msgCISelf) {
				t.Errorf("%s: %d %s, want 409 four-eyes", name, code, out)
			}
			untouched(t, x)
		}
		if code, out := checkIn(e.tokMgrAll, "ci-x-ok", x, ciBody(x, "n")); code != http.StatusOK {
			t.Errorf("mgrAll: %d %s, want 200", code, out)
		}
		// Y: created by mgrAll.
		reset()
		y := approvedBy("ci-y", e.tokMgrAllA, e.tokAdmin)
		if code, out := e.srSend(e.tokAdmin, "ci-y-send", y); code != http.StatusOK {
			t.Fatalf("send: %d %s", code, out)
		}
		if code, out := checkIn(e.tokMgrAll, "ci-y-1", y, ciBody(y, "n")); code != http.StatusConflict || !strings.Contains(out, msgCISelf) {
			t.Errorf("creator mgrAll: %d %s, want 409", code, out)
		}
	})

	t.Run("checkin_sum_enforced", func(t *testing.T) {
		id := sentRetur("ci-sum")
		tid := e.transferOf(id)
		l1, l2 := lineID(id, e.p1, "M"), lineID(id, e.p2, "L")
		ln := func(lid string, g, d, m int) map[string]any {
			return map[string]any{"lineId": lid, "goodQty": g, "damagedQty": d, "missingQty": m}
		}
		n0 := movs(tid)
		cases := []struct {
			name, want string
			body       map[string]any
		}{
			{"short", "Baik + Rusak + Hilang harus sama dengan jumlah dikirim", map[string]any{"note": "n", "lines": []map[string]any{ln(l1, 2, 1, 1), ln(l2, 2, 0, 0)}}},
			{"missing line", "Setiap baris retur harus diisi tepat satu kali.", map[string]any{"note": "n", "lines": []map[string]any{ln(l1, 5, 0, 0)}}},
			{"negative", "Jumlah Baik, Rusak dan Hilang tidak boleh negatif.", map[string]any{"note": "n", "lines": []map[string]any{ln(l1, 6, -1, 0), ln(l2, 2, 0, 0)}}},
			{"blank note", "Catatan wajib diisi bila ada barang Rusak atau Hilang.", map[string]any{"note": "  ", "lines": []map[string]any{ln(l1, 4, 1, 0), ln(l2, 2, 0, 0)}}},
		}
		for i, c := range cases {
			code, out := checkIn(e.tokAdmin, "ci-sum-"+string(rune('a'+i)), id, c.body)
			if code != http.StatusBadRequest || !strings.Contains(out, c.want) {
				t.Errorf("%s: %d %s, want 400 %q", c.name, code, out, c.want)
			}
			untouched(t, id)
			if movs(tid) != n0 {
				t.Errorf("%s: wrote movements", c.name)
			}
		}
		// Everything good needs no note.
		okBody := map[string]any{"lines": []map[string]any{ln(l1, 5, 0, 0), ln(l2, 2, 0, 0)}}
		if code, out := checkIn(e.tokAdmin, "ci-sum-ok", id, okBody); code != http.StatusOK {
			t.Fatalf("all good: %d %s", code, out)
		}
		if got := e.num(`SELECT count(*)::int FROM stock_movements WHERE ref_id=$1 AND kind='write_off'`, tid); got != 0 {
			t.Errorf("write_off rows for an all-Baik check-in = %d, want 0", got)
		}
		if got := e.str(`SELECT coalesce(discrepancy_reason,'') FROM transfers WHERE id=$1`, tid); got != "" {
			t.Errorf("discrepancy_reason = %q, want empty", got)
		}
		// A second check-in with a different key: state guard, nothing written off twice.
		n1 := movs(tid)
		code, out := checkIn(e.tokAdmin2, "ci-sum-again", id, okBody)
		if code != http.StatusConflict || !strings.Contains(out, "checked_in") {
			t.Errorf("second check-in: %d %s, want 409 'checked_in'", code, out)
		}
		if movs(tid) != n1 {
			t.Errorf("second check-in wrote movements")
		}
		// The generic receive stays refused.
		code, _, out = e.call("POST", "/transfers/"+tid+"/receive", e.tokAdmin, "ci-sum-gen", map[string]any{})
		if code != http.StatusConflict && code != http.StatusNotFound {
			t.Errorf("generic receive: %d %s", code, out)
		}
	})

	t.Run("checkin_double_different_key_no_double_writeoff", func(t *testing.T) {
		id := sentRetur("ci-dbl")
		tid := e.transferOf(id)
		if code, out := checkIn(e.tokAdmin, "ci-dbl-1", id, ciBody(id, "n")); code != http.StatusOK {
			t.Fatalf("check-in: %d %s", code, out)
		}
		w1, w2, n := wStock(e.p1, "M"), wStock(e.p2, "L"), movs(tid)
		if code, _ := checkIn(e.tokAdmin2, "ci-dbl-2", id, ciBody(id, "n")); code != http.StatusConflict {
			t.Errorf("double check-in: %d, want 409", code)
		}
		if wStock(e.p1, "M") != w1 || wStock(e.p2, "L") != w2 || movs(tid) != n {
			t.Errorf("a second check-in changed stock or the ledger")
		}
	})

	t.Run("checkin_rollback_window", func(t *testing.T) {
		id := sentRetur("ci-rw")
		e.exec(`UPDATE transfers SET status='completed' WHERE id=$1`, e.transferOf(id))
		code, out := checkIn(e.tokAdmin, "ci-rw-1", id, ciBody(id, "n"))
		if code != http.StatusConflict || !strings.Contains(out, "Transfer retur ini sudah tidak dalam perjalanan (status 'completed'); periksa di Transfer.") {
			t.Errorf("check-in: %d %s, want 409 rollback message", code, out)
		}
		if got := e.srStatus(id); got != "sent" {
			t.Errorf("status = %s, want sent", got)
		}
	})

	t.Run("checkin_keyed_replay", func(t *testing.T) {
		id := sentRetur("ci-rp")
		tid := e.transferOf(id)
		code, out := checkIn(e.tokAdmin, "ci-rp-1", id, ciBody(id, "n"))
		if code != http.StatusOK {
			t.Fatalf("check-in: %d %s", code, out)
		}
		n, w1 := movs(tid), wStock(e.p1, "M")
		code2, out2 := checkIn(e.tokAdmin, "ci-rp-1", id, ciBody(id, "n"))
		if code2 != http.StatusOK || out2 != out {
			t.Errorf("replay: %d, body equal=%v", code2, out2 == out)
		}
		if movs(tid) != n || wStock(e.p1, "M") != w1 {
			t.Errorf("replay changed stock or the ledger")
		}
		if got := e.num(`SELECT count(*)::int FROM transfers WHERE id=$1 AND tanda_terima_no IS NOT NULL`, tid); got != 1 {
			t.Errorf("TT numbers = %d", got)
		}
	})
}
