package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// srLists is what the list subtests borrow from TestStoreReturnsPostgres.
type srLists struct {
	pool *pgxpool.Pool
	ctx  context.Context

	outA, outB, whW, p1, p2                                     string
	tokAdmin, tokMgrAll, tokMgrA, tokMgrB, tokMgrBReq, tokClerk string
	tokNoPerm                                                   string

	exec       func(sql string, args ...any)
	str        func(sql string, args ...any) string
	call       func(method, path, token, key string, body any) (int, http.Header, string)
	srApproved func(prefix string, lines ...map[string]any) string
	srSend     func(token, key, id string) (int, string)
	resetA     func()
}

// srListSubtests: Task 7, the Retur lists, the detail and the Persetujuan Stok queue entry.
func srListSubtests(t *testing.T, e srLists) {
	type row struct {
		ID, Number, Status, OutletID string
		LineCount, TotalQty          int
		Lines                        []json.RawMessage
		Events                       []json.RawMessage
	}
	type listOut struct {
		Data []row `json:"data"`
		Meta struct{ Total int }
	}
	list := func(token, query string) (int, listOut, string) {
		t.Helper()
		code, _, out := e.call("GET", "/inventory/store-returns"+query, token, "", nil)
		var l listOut
		if code == http.StatusOK {
			if err := json.Unmarshal([]byte(out), &l); err != nil {
				t.Fatalf("decode %q: %v", out, err)
			}
		}
		return code, l, out
	}
	ids := func(l listOut) map[string]string {
		m := map[string]string{}
		for _, r := range l.Data {
			m[r.ID] = r.Status
		}
		return m
	}
	line := func(pid, size string, qty int, reason string) map[string]any {
		return map[string]any{"productId": pid, "variantSize": size, "qty": qty, "reasonCode": reason}
	}
	body := func(lines ...map[string]any) map[string]any {
		return map[string]any{"warehouseId": e.whW, "note": "retur daftar", "lines": lines}
	}
	post := func(path, token, key string, b any) (int, string) {
		code, _, out := e.call("POST", path, token, key, b)
		return code, out
	}
	create := func(token, key string, lines ...map[string]any) string {
		t.Helper()
		code, out := post("/inventory/store-returns", token, key, body(lines...))
		if code != http.StatusCreated {
			t.Fatalf("create: %d %s", code, out)
		}
		var env struct{ Data struct{ ID string } }
		_ = json.Unmarshal([]byte(out), &env)
		return env.Data.ID
	}
	submit := func(token, key, id string) {
		t.Helper()
		if code, out := post("/inventory/store-returns/"+id+"/submit", token, key, nil); code != http.StatusOK {
			t.Fatalf("submit: %d %s", code, out)
		}
	}
	// Fixtures: A draft, A submitted (two lines), A sent, B draft, B sent.
	e.resetA()
	e.exec(`INSERT INTO outlet_variant_stock(outlet_id,product_id,variant_size,stock) VALUES($1,$2,'M',10)
		ON CONFLICT (outlet_id,product_id,variant_size) DO UPDATE SET stock=10`, e.outB, e.p1)
	damaged, other := line(e.p1, "M", 5, "damaged"), map[string]any{"productId": e.p2, "variantSize": "L", "qty": 2, "reasonCode": "other", "note": "tidak laku"}
	aDraft := create(e.tokClerk, "sr-ls-a-draft", damaged)
	aSubmitted := create(e.tokClerk, "sr-ls-a-sub", damaged, other)
	submit(e.tokClerk, "sr-ls-a-sub-s", aSubmitted)
	aSent := e.srApproved("sr-ls-a-sent", damaged)
	if code, out := e.srSend(e.tokClerk, "sr-ls-a-sent-send", aSent); code != http.StatusOK {
		t.Fatalf("send A: %d %s", code, out)
	}
	bDraft := create(e.tokMgrBReq, "sr-ls-b-draft", damaged)
	bSent := create(e.tokMgrBReq, "sr-ls-b-sent", damaged)
	submit(e.tokMgrBReq, "sr-ls-b-sent-s", bSent)
	if code, out := post("/inventory/store-returns/"+bSent+"/approve", e.tokAdmin, "sr-ls-b-sent-a", map[string]any{}); code != http.StatusOK {
		t.Fatalf("approve B: %d %s", code, out)
	}
	if code, out := e.srSend(e.tokMgrBReq, "sr-ls-b-sent-send", bSent); code != http.StatusOK {
		t.Fatalf("send B: %d %s", code, out)
	}

	t.Run("list_scope", func(t *testing.T) {
		code, l, out := list(e.tokAdmin, "?outletId=all&limit=200")
		if code != http.StatusOK {
			t.Fatalf("admin all: %d %s", code, out)
		}
		got := ids(l)
		for _, id := range []string{aDraft, aSubmitted, aSent, bDraft, bSent} {
			if _, ok := got[id]; !ok {
				t.Errorf("admin all misses %s", id)
			}
		}
		if got[aSent] != "sent" || got[aDraft] != "draft" {
			t.Errorf("statuses = %v", got)
		}
		for _, r := range l.Data {
			if r.Lines != nil || r.Events != nil {
				t.Fatalf("list row carries lines or events: %+v", r)
			}
		}
		for _, r := range l.Data {
			if r.ID == aSubmitted && (r.LineCount != 2 || r.TotalQty != 7) {
				t.Errorf("summary lineCount/totalQty = %d/%d, want 2/7", r.LineCount, r.TotalQty)
			}
		}
		// A restricted manager cannot widen to an uncovered outlet (the auth middleware refuses it)...
		if code, _, out := list(e.tokMgrA, "?outletId="+e.outB); code != http.StatusForbidden {
			t.Errorf("mgrA names B: %d %s, want 403", code, out)
		}
		// ...and, with outletId=all, scope() keeps them at their own outlet.
		code, l, out = list(e.tokMgrA, "?outletId=all&limit=200")
		if code != http.StatusOK {
			t.Fatalf("mgrA all: %d %s", code, out)
		}
		got = ids(l)
		if _, ok := got[aDraft]; !ok {
			t.Errorf("mgrA misses A's draft")
		}
		for _, id := range []string{bDraft, bSent} {
			if _, ok := got[id]; ok {
				t.Errorf("mgrA sees B's %s", id)
			}
		}
		// "Retur masuk" (sent, every outlet) is for an admin or a Semua Outlet manager only.
		for name, tok := range map[string]string{"admin": e.tokAdmin, "mgrAll": e.tokMgrAll} {
			code, l, out = list(tok, "?status=sent&outletId=all&limit=200")
			if code != http.StatusOK {
				t.Fatalf("%s incoming: %d %s", name, code, out)
			}
			got = ids(l)
			if _, ok := got[aSent]; !ok {
				t.Errorf("%s incoming misses A's sent", name)
			}
			if _, ok := got[bSent]; !ok {
				t.Errorf("%s incoming misses B's sent", name)
			}
			for id, st := range got {
				if st != "sent" {
					t.Errorf("%s incoming has %s with status %s", name, id, st)
				}
			}
		}
		for name, tok := range map[string]string{"mgrA": e.tokMgrA, "mgrB": e.tokMgrB, "clerk": e.tokClerk} {
			_, l, _ = list(tok, "?status=sent&outletId=all&limit=200")
			got = ids(l)
			if _, ok := got[aSent]; ok == (name == "mgrB") {
				t.Errorf("%s incoming: sees A's sent = %v", name, ok)
			}
			if _, ok := got[bSent]; ok == (name != "mgrB") {
				t.Errorf("%s incoming: sees B's sent = %v", name, ok)
			}
		}
		// q matches the number only.
		num := e.str(`SELECT number FROM store_returns WHERE id=$1`, aSubmitted)
		code, l, out = list(e.tokAdmin, "?outletId=all&q="+num)
		if code != http.StatusOK || len(l.Data) != 1 || l.Data[0].ID != aSubmitted || l.Meta.Total != 1 {
			t.Errorf("q=%s: %d %s", num, code, out)
		}
		if code, _, out := list(e.tokAdmin, "?status=x"); code != http.StatusBadRequest || !strings.Contains(out, "status tidak valid") {
			t.Errorf("status=x: %d %s, want 400", code, out)
		}
		if code, _, out := list(e.tokAdmin, "?outletId=junk"); code != http.StatusBadRequest || !strings.Contains(out, "outletId tidak valid") {
			t.Errorf("outletId=junk: %d %s, want 400", code, out)
		}
		if code, _, out := list(e.tokNoPerm, ""); code != http.StatusForbidden {
			t.Errorf("no permission: %d %s, want 403", code, out)
		}
		if code, l, _ := list(e.tokAdmin, "?outletId=all&limit=1"); code != http.StatusOK || len(l.Data) != 1 {
			t.Errorf("limit=1 returned %d rows", len(l.Data))
		}
	})

	t.Run("detail_visibility", func(t *testing.T) {
		get := func(token, id string) (int, string) {
			code, _, out := e.call("GET", "/inventory/store-returns/"+id, token, "", nil)
			return code, out
		}
		if code, out := get(e.tokClerk, aSubmitted); code != http.StatusOK || !strings.Contains(out, `"lines"`) || !strings.Contains(out, `"events"`) {
			t.Errorf("clerk A detail: %d %s", code, out)
		}
		if code, out := get(e.tokMgrA, bDraft); code != http.StatusNotFound {
			t.Errorf("mgrA reads B's: %d %s, want 404", code, out)
		}
		if code, out := get(e.tokMgrB, aDraft); code != http.StatusNotFound {
			t.Errorf("mgrB reads A's: %d %s, want 404", code, out)
		}
		if code, out := get(e.tokClerk, bDraft); code != http.StatusNotFound {
			t.Errorf("clerk A reads B's: %d %s, want 404", code, out)
		}
		for name, tok := range map[string]string{"admin": e.tokAdmin, "mgrAll": e.tokMgrAll} {
			if code, out := get(tok, bSent); code != http.StatusOK {
				t.Errorf("%s reads B's sent: %d %s, want 200", name, code, out)
			}
		}
		if code, out := get(e.tokNoPerm, aDraft); code != http.StatusForbidden {
			t.Errorf("no permission: %d %s, want 403", code, out)
		}
		if code, _ := get(e.tokAdmin, "00000000-0000-4000-8e09-0000000000ff"); code != http.StatusNotFound {
			t.Errorf("unknown id: %d, want 404", code)
		}
		if code, _ := get(e.tokAdmin, "not-a-uuid"); code != http.StatusNotFound {
			t.Errorf("junk id: %d, want 404", code)
		}
	})

	t.Run("queue_lists_store_return", func(t *testing.T) {
		type item struct {
			Type, ID, LocationType string
			Lines, NetDelta        int
		}
		type qOut struct {
			Data         []item
			PendingCount int
		}
		queue := func(token, query string) qOut {
			t.Helper()
			code, _, out := e.call("GET", "/inventory/approvals"+query, token, "", nil)
			if code != http.StatusOK {
				t.Fatalf("queue %s: %d %s", query, code, out)
			}
			var q qOut
			if err := json.Unmarshal([]byte(out), &q); err != nil {
				t.Fatal(err)
			}
			return q
		}
		find := func(q qOut, id string) *item {
			for i := range q.Data {
				if q.Data[i].ID == id {
					return &q.Data[i]
				}
			}
			return nil
		}
		q := queue(e.tokMgrA, "?limit=200")
		it := find(q, aSubmitted)
		if it == nil || it.Type != "store_return" || it.Lines != 2 || it.NetDelta != -7 || it.LocationType != "outlet" {
			t.Fatalf("queue item = %+v", it)
		}
		if find(q, aDraft) != nil || find(q, aSent) != nil {
			t.Errorf("queue lists a draft or sent Retur")
		}
		qk := queue(e.tokMgrA, "?kind=store_return&limit=200")
		for _, d := range qk.Data {
			if d.Type != "store_return" {
				t.Errorf("kind=store_return returned %s", d.Type)
			}
		}
		if find(qk, aSubmitted) == nil {
			t.Errorf("kind=store_return misses the Retur")
		}
		if qk.PendingCount < 1 || qk.PendingCount != q.PendingCount {
			t.Errorf("pendingCount = %d / %d, want the same and >= 1", qk.PendingCount, q.PendingCount)
		}
		if find(queue(e.tokMgrB, "?limit=200"), aSubmitted) != nil {
			t.Errorf("mgrB sees A's submitted Retur")
		}
		if code, _, out := e.call("GET", "/inventory/approvals?kind=nope", e.tokMgrA, "", nil); code != http.StatusBadRequest {
			t.Errorf("kind=nope: %d %s, want 400", code, out)
		}
		before := q.PendingCount
		if code, out := post("/inventory/store-returns/"+aSubmitted+"/approve", e.tokMgrA, "sr-ls-q-appr", map[string]any{}); code != http.StatusOK {
			t.Fatalf("approve: %d %s", code, out)
		}
		after := queue(e.tokMgrA, "?limit=200")
		if find(after, aSubmitted) != nil || after.PendingCount != before-1 {
			t.Errorf("after approve: still listed or pending %d, want %d", after.PendingCount, before-1)
		}
	})

	t.Run("list_no_money", func(t *testing.T) {
		var scan func(path string, v any)
		scan = func(path string, v any) {
			switch x := v.(type) {
			case map[string]any:
				for k, c := range x {
					lk := strings.ToLower(k)
					for _, bad := range []string{"cost", "value", "price", "margin"} {
						if strings.Contains(lk, bad) {
							t.Errorf("money-like key %s.%s", path, k)
						}
					}
					scan(path+"."+k, c)
				}
			case []any:
				for _, c := range x {
					scan(path+"[]", c)
				}
			}
		}
		for _, p := range []string{"/inventory/store-returns?outletId=all", "/inventory/store-returns/" + aSent} {
			code, _, out := e.call("GET", p, e.tokAdmin, "", nil)
			var v any
			if code != http.StatusOK || json.Unmarshal([]byte(out), &v) != nil {
				t.Fatalf("%s: %d %s", p, code, out)
			}
			scan(p, v)
		}
	})
}
