package sync

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/mandalika/pos-backend/internal/apperr"
	"github.com/mandalika/pos-backend/internal/coverage"
	"github.com/mandalika/pos-backend/internal/service"
)

// Synthetic outlet ids: attribution only accepts a parseable uuid envelope outlet.
const (
	outX = "00000000-0000-4000-8000-00000000000a"
	outY = "00000000-0000-4000-8000-00000000000b"
	outZ = "00000000-0000-4000-8000-00000000000c"
	// shA is a synthetic shift id for the spelling tests.
	shA = "00000000-0000-4000-8000-0000000000a1"
)

type fakeLookup struct {
	outlets     map[string]bool
	shifts      map[string]shiftState
	err         error
	applied     map[string]string // key -> id
	refundState map[string]string // key -> stored refundState of an applied refund
	replacement map[string]string // key -> stored replacementOrderId of an applied void
	// appliedFP is the fingerprint stored with an applied key (receipt-backed types);
	// a key absent here carries no fingerprint check (orders).
	appliedFP map[string]string
	// opened maps a shift_open key to the shift its receipt created.
	opened   map[string]string
	outletQs int
	shiftQs  int
	// seen records every outlet id a lookup was asked about, in call order.
	seen []string
	// shiftIDs records every shift id Shift was asked about, in call order.
	shiftIDs []string
}

func (f *fakeLookup) OutletExists(_ context.Context, id string) (bool, error) {
	f.outletQs++
	f.seen = append(f.seen, id)
	return f.outlets[id], f.err
}

func (f *fakeLookup) Applied(_ context.Context, _, key, _, fp string) (appliedOutcome, bool, error) {
	id, ok := f.applied[key]
	if want, has := f.appliedFP[key]; ok && has && want != fp {
		return appliedOutcome{}, false, service.ErrReceiptKeyConflict
	}
	return appliedOutcome{ID: id, Status: "duplicate", RefundState: f.refundState[key], ReplacementOrderID: f.replacement[key]}, ok, f.err
}

func (f *fakeLookup) OpenedShift(_ context.Context, outletID, key string) (string, error) {
	f.seen = append(f.seen, outletID)
	return f.opened[key], f.err
}

func (f *fakeLookup) Shift(_ context.Context, outletID, id string) (shiftState, error) {
	f.shiftQs++
	f.seen = append(f.seen, outletID)
	f.shiftIDs = append(f.shiftIDs, id)
	return f.shifts[id], f.err
}

func env(mut func(*Envelope)) json.RawMessage {
	e := Envelope{V: 1, OutletID: outX, UserID: "u1", DeviceID: "dev", CapturedAt: time.Unix(1, 0).UTC()}
	if mut != nil {
		mut(&e)
	}
	b, _ := json.Marshal(e)
	return b
}

func cashier() Caller {
	return Caller{OutletID: "header-outlet", UserID: "u1", Role: "cashier", HomeOutletID: outX, Coverage: coverage.Coverage{OutletIDs: []string{outX}}}
}

func code(t *testing.T, err error) (apperr.Code, bool) {
	t.Helper()
	c, ok := apperr.CodeOf(err)
	if err != nil && !ok {
		t.Fatalf("uncoded error %v", err)
	}
	return c, ok
}

func TestAttributeLegacyNeverTouchesTheDatabase(t *testing.T) {
	// Engine{} has no pool: any lookup would panic.
	e := &Engine{}
	got, err := e.attribute(context.Background(), cashier(), BatchItem{Type: "order", IdempotencyKey: "dev:1"})
	if err != nil || got.OutletID != "header-outlet" {
		t.Fatalf("legacy: %+v %v", got, err)
	}
}

func TestAttributeLegacyCutoff(t *testing.T) {
	now := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	e := &Engine{Now: func() time.Time { return now }}
	for _, tc := range []struct {
		name  string
		until time.Time
		want  bool // refused
	}{
		{"unset", time.Time{}, false},
		{"future", now.Add(time.Second), false},
		{"exactly now", now, true},
		{"past", now.Add(-time.Second), true},
	} {
		e.LegacyEnvelopeUntil = tc.until
		_, err := e.attribute(context.Background(), cashier(), BatchItem{IdempotencyKey: "dev:1"})
		if c, _ := code(t, err); (err != nil) != tc.want || (tc.want && c != apperr.ActorMismatch) {
			t.Errorf("%s: err=%v", tc.name, err)
		}
	}
}

func TestAttributeEnvelopeRules(t *testing.T) {
	lk := &fakeLookup{outlets: map[string]bool{outX: true, outY: true}, shifts: map[string]shiftState{
		"open": shiftOpen, "closed": shiftClosed, "other": shiftOtherOutlet,
	}}
	e := &Engine{Lookup: lk}
	admin := Caller{OutletID: "header-outlet", UserID: "u1", Role: "admin", Coverage: coverage.Coverage{All: true}}
	manager := Caller{UserID: "u1", Role: "manager", HomeOutletID: outX, Coverage: coverage.Coverage{OutletIDs: []string{outX, outY}}}
	managerAll := Caller{UserID: "u1", Role: "manager", Coverage: coverage.Coverage{All: true}}
	for _, tc := range []struct {
		name     string
		c        Caller
		key      string
		env      json.RawMessage
		wantCode apperr.Code // "" = accepted
		wantOut  string
	}{
		{"cashier ok", cashier(), "dev:1", env(nil), "", outX},
		{"cashier home compare ignores case", Caller{UserID: "u1", Role: "cashier", HomeOutletID: strings.ToUpper(outX), Coverage: coverage.Coverage{OutletIDs: []string{strings.ToUpper(outX)}}}, "dev:1", env(nil), "", outX},
		{"cashier other outlet", cashier(), "dev:1", env(func(e *Envelope) { e.OutletID = outY }), apperr.ActorMismatch, ""},
		{"cashier without stored outlet", Caller{UserID: "u1", Role: "cashier"}, "dev:1", env(nil), apperr.ActorMismatch, ""},
		{"admin any existing outlet", admin, "dev:1", env(func(e *Envelope) { e.OutletID = outY }), "", outY},
		{"admin unknown outlet", admin, "dev:1", env(func(e *Envelope) { e.OutletID = outZ }), apperr.ActorMismatch, ""},
		{"manager covering a home outlet", manager, "dev:1", env(nil), "", outX},
		{"manager covering an extra outlet", manager, "dev:1", env(func(e *Envelope) { e.OutletID = outY }), "", outY},
		{"manager uncovered outlet", manager, "dev:1", env(func(e *Envelope) { e.OutletID = outZ }), apperr.ActorMismatch, ""},
		{"all-outlets manager any existing outlet", managerAll, "dev:1", env(func(e *Envelope) { e.OutletID = outY }), "", outY},
		{"all-outlets manager unknown outlet", managerAll, "dev:1", env(func(e *Envelope) { e.OutletID = outZ }), apperr.ActorMismatch, ""},
		{"other user", cashier(), "dev:1", env(func(e *Envelope) { e.UserID = "u2" }), apperr.ActorMismatch, ""},
		{"device prefix", cashier(), "other:1", env(nil), apperr.ActorMismatch, ""},
		{"device prefix needs the colon", cashier(), "devx:1", env(nil), apperr.ActorMismatch, ""},
		{"version", cashier(), "dev:1", env(func(e *Envelope) { e.V = 2 }), apperr.ActorMismatch, ""},
		{"missing outlet", cashier(), "dev:1", env(func(e *Envelope) { e.OutletID = "" }), apperr.ActorMismatch, ""},
		{"garbage", cashier(), "dev:1", json.RawMessage(`"x"`), apperr.ActorMismatch, ""},
		{"closed shift is accepted", cashier(), "dev:1", env(func(e *Envelope) { e.ShiftID = "closed" }), "", outX},
		{"open shift", cashier(), "dev:1", env(func(e *Envelope) { e.ShiftID = "open" }), "", outX},
		{"unknown shift is accepted", cashier(), "dev:1", env(func(e *Envelope) { e.ShiftID = "ghost" }), "", outX},
		{"shift of another outlet", cashier(), "dev:1", env(func(e *Envelope) { e.ShiftID = "other" }), apperr.ActorMismatch, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := e.attribute(context.Background(), tc.c, BatchItem{Type: "order", IdempotencyKey: tc.key, Envelope: tc.env})
			c, _ := code(t, err)
			if c != tc.wantCode {
				t.Fatalf("code=%q err=%v", c, err)
			}
			if tc.wantCode == "" && (got.OutletID != tc.wantOut || got.UserID != "u1") {
				t.Fatalf("attributed to %+v", got)
			}
			if tc.wantCode != "" && got.OutletID != tc.c.OutletID {
				t.Fatalf("a refused item must keep the request caller, got %+v", got)
			}
		})
	}
}

func TestAttributeFailsClosedButRetryable(t *testing.T) {
	// An unreadable users row (Role "") and a database error are both retryable
	// internal failures, never a non-retryable mismatch that would park the item.
	e := &Engine{Lookup: &fakeLookup{err: errors.New("connection reset")}}
	_, err := e.attribute(context.Background(), Caller{UserID: "u1", OutletID: "h"}, BatchItem{IdempotencyKey: "dev:1", Envelope: env(nil)})
	if c, _ := code(t, err); c != apperr.Internal {
		t.Fatalf("empty role: %v", err)
	}
	admin := Caller{UserID: "u1", Role: "admin"}
	_, err = e.attribute(context.Background(), admin, BatchItem{IdempotencyKey: "dev:1", Envelope: env(nil)})
	if _, coded := apperr.CodeOf(err); err == nil || coded {
		t.Fatalf("a lookup failure must be returned uncoded (classified retryable), got %v", err)
	}
	if out := classifyItemError(err); !out.Retryable {
		t.Fatalf("lookup failure classified %+v", out)
	}
	if out := classifyItemError(mismatch("x")); out.Retryable || out.Code != apperr.ActorMismatch {
		t.Fatalf("mismatch classified %+v", out)
	}
}

func TestPayloadShift(t *testing.T) {
	lk := &fakeLookup{shifts: map[string]shiftState{"open": shiftOpen, "closed": shiftClosed, "other": shiftOtherOutlet}}
	e := &Engine{Lookup: lk}
	enveloped := BatchItem{Envelope: env(nil)}
	c := cashier()
	for _, tc := range []struct {
		name, in, want string
		it             BatchItem
		refused        bool
	}{
		{"open keeps", "open", "open", enveloped, false},
		{"closed keeps", "closed", "closed", enveloped, false},
		{"unknown is dropped", "ghost", "", enveloped, false},
		{"other outlet refused", "other", "", enveloped, true},
		{"empty stays empty", "", "", enveloped, false},
		{"legacy is untouched", "other", "other", BatchItem{}, false},
	} {
		got, err := e.payloadShift(context.Background(), c, tc.it, tc.in)
		if (err != nil) != tc.refused || got != tc.want {
			t.Errorf("%s: got %q err %v", tc.name, got, err)
		}
	}
	if lk.shiftQs != 4 {
		t.Errorf("legacy and empty ids must not query, queries=%d", lk.shiftQs)
	}
}

func TestMismatchOfAnAlreadyAppliedItemReplaysInsteadOfReview(t *testing.T) {
	lk := &fakeLookup{applied: map[string]string{"dev:1": "order-1"}}
	e := &Engine{Lookup: lk}
	calls := 0
	create := func(context.Context, service.CreateOrderInput) (string, bool, bool, error) {
		calls++
		return "x", false, false, nil
	}
	item := func(key string) BatchItem {
		return BatchItem{Type: "order", IdempotencyKey: key, Payload: json.RawMessage(`{}`), Envelope: env(func(e *Envelope) { e.UserID = "someone-else" })}
	}
	// Already applied: replayed as duplicate, never re-applied, never review.
	r := e.processOneWithCommands(context.Background(), cashier(), item("dev:1"), nil, create)
	if r.Status != "duplicate" || r.OrderID != "order-1" || r.Code != "" || calls != 0 {
		t.Fatalf("applied item: %+v calls=%d", r, calls)
	}
	// Not applied: still a non-retryable actor_mismatch and nothing runs.
	r = e.processOneWithCommands(context.Background(), cashier(), item("dev:2"), nil, create)
	if r.Status != "error" || r.Code != "actor_mismatch" || r.Retryable == nil || *r.Retryable || calls != 0 {
		t.Fatalf("unapplied item: %+v calls=%d", r, calls)
	}
	// A failing probe is a retryable internal error, never a verdict.
	lk.err = errors.New("connection reset")
	r = e.processOneWithCommands(context.Background(), cashier(), item("dev:3"), nil, create)
	if r.Code != "internal" || r.Retryable == nil || !*r.Retryable {
		t.Fatalf("probe failure: %+v", r)
	}
}

// L1: the already-applied probe is bound to the payload. A key committed for order A
// and resent with order B's payload is a key conflict (review), never "ok with A's id".
func TestAppliedProbesRejectAFingerprintMismatch(t *testing.T) {
	payloadA := json.RawMessage(`{"orderId":"order-A","reason":"rusak"}`)
	payloadB := json.RawMessage(`{"orderId":"order-B","reason":"rusak"}`)
	fpA, err := service.RequestFingerprint("refund", payloadA)
	if err != nil {
		t.Fatal(err)
	}
	lk := &fakeLookup{applied: map[string]string{"dev:k": "order-A"}, appliedFP: map[string]string{"dev:k": fpA}}
	e := &Engine{Lookup: lk}
	refunds := 0
	refund := func(context.Context, pgx.Tx, service.RefundInput) (service.RefundResult, error) {
		refunds++
		return service.RefundResult{}, nil
	}
	conflict := func(t *testing.T, r ItemResult) {
		t.Helper()
		if r.Status != "error" || r.Code != string(apperr.KeyConflict) || r.OrderID != "" || r.Retryable == nil || *r.Retryable || refunds != 0 {
			t.Fatalf("a different payload under a committed key must be a key conflict: %+v refunds=%d", r, refunds)
		}
	}
	// Probe 1: the forbidden path (no permission).
	noPerm := Caller{OutletID: "outlet-1", UserID: "u1", CanRefund: false}
	same := e.processOneWithRefund(context.Background(), noPerm, BatchItem{Type: "refund", IdempotencyKey: "dev:k", Payload: payloadA}, refund)
	if same.Status != "ok" || same.OrderID != "order-A" || refunds != 0 {
		t.Fatalf("the same payload must still replay: %+v", same)
	}
	conflict(t, e.processOneWithRefund(context.Background(), noPerm, BatchItem{Type: "refund", IdempotencyKey: "dev:k", Payload: payloadB}, refund))
	// An unparseable payload never matches a stored fingerprint either.
	conflict(t, e.processOneWithRefund(context.Background(), noPerm, BatchItem{Type: "refund", IdempotencyKey: "dev:k", Payload: json.RawMessage(`{`)}, refund))

	// Probe 2: the M3 actor-mismatch path (enveloped by someone else).
	mism := func(p json.RawMessage) ItemResult {
		it := BatchItem{Type: "refund", IdempotencyKey: "dev:k", Payload: p,
			Envelope: env(func(e *Envelope) { e.UserID = "someone-else" })}
		return e.processOneWithRefund(context.Background(), Caller{OutletID: outX, UserID: "u1", Role: "cashier", HomeOutletID: outX, Coverage: coverage.Coverage{OutletIDs: []string{outX}}, CanRefund: true}, it, refund)
	}
	if r := mism(payloadA); r.Status == "error" || r.OrderID != "order-A" || refunds != 0 {
		t.Fatalf("mismatch + same payload must replay: %+v", r)
	}
	conflict(t, mism(payloadB))
}

// EnvelopeShiftID feeds the refund_shift_id foreign key: it may only ever be a shift
// the lookup found at the attributed outlet (open or closed).
func TestAttributeEnvelopeShiftIDOnlyForKnownShifts(t *testing.T) {
	e := &Engine{Lookup: &fakeLookup{shifts: map[string]shiftState{"open": shiftOpen, "closed": shiftClosed, "other": shiftOtherOutlet}}}
	for _, tc := range []struct{ name, shift, want string }{
		{"open", "open", "open"},
		{"closed", "closed", "closed"},
		{"unknown", "ghost", ""},
		{"none", "", ""},
	} {
		got, err := e.attribute(context.Background(), cashier(), BatchItem{Type: "refund", IdempotencyKey: "dev:1",
			Envelope: env(func(e *Envelope) { e.ShiftID = tc.shift })})
		if err != nil || got.EnvelopeShiftID != tc.want {
			t.Errorf("%s: EnvelopeShiftID=%q err=%v want %q", tc.name, got.EnvelopeShiftID, err, tc.want)
		}
	}
	// Another outlet's shift is refused outright, and legacy items carry none.
	if _, err := e.attribute(context.Background(), cashier(), BatchItem{Type: "refund", IdempotencyKey: "dev:1",
		Envelope: env(func(e *Envelope) { e.ShiftID = "other" })}); err == nil {
		t.Error("shift of another outlet must be refused")
	}
	if got, err := e.attribute(context.Background(), cashier(), BatchItem{Type: "refund", IdempotencyKey: "dev:1"}); err != nil || got.EnvelopeShiftID != "" {
		t.Errorf("legacy: %+v %v", got, err)
	}
}

func TestBatchRefundForwardsAttributedShiftAndUser(t *testing.T) {
	e := &Engine{Lookup: &fakeLookup{shifts: map[string]shiftState{"s1": shiftOpen}}}
	var got service.RefundInput
	refund := func(_ context.Context, _ pgx.Tx, in service.RefundInput) (service.RefundResult, error) {
		got = in
		return service.RefundResult{}, nil
	}
	it := BatchItem{Type: "refund", IdempotencyKey: "dev:1", Payload: json.RawMessage(`{"orderId":"o1","reason":"rusak"}`),
		Envelope: env(func(e *Envelope) { e.ShiftID = "s1" })}
	c := cashier()
	c.CanRefund, c.DisplayName = true, "Kasir Satu"
	if r := e.processOneWithRefund(context.Background(), c, it, refund); r.Status != "ok" {
		t.Fatalf("%+v", r)
	}
	if got.OutletID != outX || got.ShiftID != "s1" || got.UserID != "u1" || got.UserName != "Kasir Satu" {
		t.Fatalf("refund input %+v", got)
	}
}

func TestAttributeAcceptsOfflineEvidenceAndUnknownKeys(t *testing.T) {
	e := &Engine{Lookup: &fakeLookup{}}
	raw := json.RawMessage(`{"v":1,"outletId":"` + outX + `","userId":"u1","deviceId":"dev","capturedAt":"2026-10-19T08:00:00Z",` +
		`"contact":{"at":"2026-10-19T07:00:00Z","sig":"s"},"contactDeviceAt":1,"offlineMs":2,"futureKey":{"a":1}}`)
	if _, err := e.attribute(context.Background(), cashier(), BatchItem{IdempotencyKey: "dev:1", Envelope: raw}); err != nil {
		t.Fatalf("new and unknown envelope keys must attribute: %v", err)
	}
}

func TestAttributeShiftOpenKey(t *testing.T) {
	const key = "dev:open-1"
	item := BatchItem{Type: "order", IdempotencyKey: "dev:1"}
	run := func(lk *fakeLookup, mut func(*Envelope)) Caller {
		t.Helper()
		it := item
		it.Envelope = env(mut)
		got, err := (&Engine{Lookup: lk}).attribute(context.Background(), cashier(), it)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	withKey := func(k string) func(*Envelope) { return func(e *Envelope) { e.ShiftOpenKey = k } }

	t.Run("a key of another device prefix is ignored", func(t *testing.T) {
		got := run(&fakeLookup{opened: map[string]string{"other:open-1": "s1"}}, withKey("other:open-1"))
		if got.EnvelopeShiftID != "" || got.PendingShiftOpenKey != "" {
			t.Fatalf("got %+v", got)
		}
	})
	t.Run("a landed open resolves to its shift", func(t *testing.T) {
		got := run(&fakeLookup{opened: map[string]string{key: "s1"}}, withKey(key))
		if got.EnvelopeShiftID != "s1" || got.PendingShiftOpenKey != "" {
			t.Fatalf("got %+v", got)
		}
	})
	t.Run("an open that has not landed is carried as pending", func(t *testing.T) {
		got := run(&fakeLookup{}, withKey(key))
		if got.EnvelopeShiftID != "" || got.PendingShiftOpenKey != key {
			t.Fatalf("got %+v", got)
		}
	})
	t.Run("a shiftId makes the key irrelevant", func(t *testing.T) {
		lk := &fakeLookup{shifts: map[string]shiftState{"s2": shiftOpen}, opened: map[string]string{key: "s1"}}
		got := run(lk, func(e *Envelope) { e.ShiftID, e.ShiftOpenKey = "s2", key })
		if got.EnvelopeShiftID != "s2" || got.PendingShiftOpenKey != "" {
			t.Fatalf("got %+v", got)
		}
	})
	t.Run("a lookup failure is returned, not swallowed", func(t *testing.T) {
		it := item
		it.Envelope = env(withKey(key))
		if _, err := (&Engine{Lookup: &fakeLookup{err: errors.New("db down")}}).attribute(context.Background(), cashier(), it); err == nil {
			t.Fatal("want the lookup error")
		}
	})
}

// spellings returns the non-canonical forms uuid.Parse accepts for a canonical id.
func spellings(id string) map[string]string {
	up := strings.ToUpper(id)
	return map[string]string{
		"upper case":   up,
		"braces":       "{" + id + "}",
		"upper braces": "{" + up + "}",
		"no hyphens":   strings.ReplaceAll(id, "-", ""),
		"urn":          "urn:uuid:" + id,
	}
}

// The envelope outlet is canonicalised once: every lookup, the attributed caller (and so every
// write and text comparison downstream) sees the canonical spelling, never the tablet's.
func TestAttributeCanonicalisesTheEnvelopeOutlet(t *testing.T) {
	const key = "dev:open-1"
	callers := map[string]Caller{
		"cashier":     cashier(),
		"manager":     {UserID: "u1", Role: "manager", HomeOutletID: outY, Coverage: coverage.Coverage{OutletIDs: []string{outY, outX}}},
		"admin":       {OutletID: "header-outlet", UserID: "u1", Role: "admin", Coverage: coverage.Coverage{All: true}},
		"manager all": {UserID: "u1", Role: "manager", Coverage: coverage.Coverage{All: true}},
	}
	for who, c := range callers {
		for name, spelled := range spellings(outX) {
			t.Run(who+" "+name, func(t *testing.T) {
				lk := &fakeLookup{outlets: map[string]bool{outX: true}, shifts: map[string]shiftState{"s1": shiftOpen}}
				e := &Engine{Lookup: lk}
				for _, mut := range []func(*Envelope){
					func(e *Envelope) { e.OutletID, e.ShiftID = spelled, "s1" },
					func(e *Envelope) { e.OutletID, e.ShiftOpenKey = spelled, key },
				} {
					got, err := e.attribute(context.Background(), c, BatchItem{Type: "order", IdempotencyKey: "dev:1", Envelope: env(mut)})
					if err != nil {
						t.Fatalf("%q refused: %v", spelled, err)
					}
					if got.OutletID != outX {
						t.Fatalf("%q attributed to %q, want %q", spelled, got.OutletID, outX)
					}
				}
				for _, id := range lk.seen {
					if id != outX {
						t.Fatalf("a lookup saw %q, want only %q (seen %v)", id, outX, lk.seen)
					}
				}
				if len(lk.seen) == 0 {
					t.Fatal("no lookup ran")
				}
			})
		}
	}
}

// An unparseable envelope outlet is refused like an unknown outlet, before any lookup.
func TestAttributeRefusesAnUnparseableOutletBeforeAnyLookup(t *testing.T) {
	admin := Caller{OutletID: "header-outlet", UserID: "u1", Role: "admin", Coverage: coverage.Coverage{All: true}}
	// A coverage entry that is not a uuid must not let a matching non-uuid envelope through.
	odd := Caller{UserID: "u1", Role: "cashier", HomeOutletID: "nope", Coverage: coverage.Coverage{OutletIDs: []string{"nope"}}}
	for _, c := range []Caller{cashier(), admin, odd} {
		for _, bad := range []string{"nope", outX + "0", "{" + outX, " " + outX} {
			lk := &fakeLookup{outlets: map[string]bool{bad: true, "nope": true}}
			got, err := (&Engine{Lookup: lk}).attribute(context.Background(), c, BatchItem{Type: "order", IdempotencyKey: "dev:1",
				Envelope: env(func(e *Envelope) { e.OutletID = bad })})
			if code, _ := code(t, err); code != apperr.ActorMismatch || err.Error() != mismatchOutlet {
				t.Fatalf("%s %q: err=%v, want %q", c.Role, bad, err, mismatchOutlet)
			}
			if lk.outletQs != 0 || len(lk.seen) != 0 || got.OutletID != c.OutletID {
				t.Fatalf("%s %q: lookups=%v caller=%+v", c.Role, bad, lk.seen, got)
			}
		}
	}
}

// The already-applied probe runs on the refused (request) caller, so it canonicalises the
// envelope outlet itself: a replay matches the canonical scope the first attempt stored.
func TestAlreadyAppliedProbeUsesTheCanonicalEnvelopeOutlet(t *testing.T) {
	for name, spelled := range spellings(outX) {
		var gotScope string
		lk := &scopeSpy{onApplied: func(_, scope string) { gotScope = scope }}
		item := BatchItem{Type: "order", IdempotencyKey: "dev:k", Payload: json.RawMessage(`{}`),
			Envelope: env(func(e *Envelope) { e.OutletID, e.UserID = spelled, "someone-else" })}
		r := (&Engine{Lookup: lk}).processOneWithCommands(context.Background(), cashier(), item, nil, nil)
		if r.Code != string(apperr.ActorMismatch) || gotScope != outX {
			t.Fatalf("%s: result %+v probe scope %q, want %q", name, r, gotScope, outX)
		}
	}
	// An unparseable outlet never matches a stored scope: it is probed as sent.
	var gotScope string
	lk := &scopeSpy{onApplied: func(_, scope string) { gotScope = scope }}
	item := BatchItem{Type: "order", IdempotencyKey: "dev:k", Payload: json.RawMessage(`{}`),
		Envelope: env(func(e *Envelope) { e.OutletID = "nope" })}
	(&Engine{Lookup: lk}).processOneWithCommands(context.Background(), cashier(), item, nil, nil)
	if gotScope != "nope" {
		t.Fatalf("unparseable outlet probed as %q, want it as sent", gotScope)
	}
}

// onlyShift fails unless every shift lookup was asked about want, and at least one ran.
func onlyShift(t *testing.T, lk *fakeLookup, want string) {
	t.Helper()
	if len(lk.shiftIDs) == 0 {
		t.Fatal("no shift lookup ran")
	}
	for _, id := range lk.shiftIDs {
		if id != want {
			t.Fatalf("a shift lookup saw %q, want only %q (seen %v)", id, want, lk.shiftIDs)
		}
	}
}

// The envelope shift is canonicalised like the outlet: the lookup, the attributed caller and so the
// refund and void inputs built from it see one spelling. The void own-shift rules compare it with the
// sale's shift_id as text, so an upper-case id refused a void_own_shift cashier's own-shift void.
func TestAttributeCanonicalisesTheEnvelopeShift(t *testing.T) {
	for label, st := range map[string]shiftState{"open": shiftOpen, "closed": shiftClosed} {
		for name, spelled := range spellings(shA) {
			t.Run(label+" "+name, func(t *testing.T) {
				lk := &fakeLookup{shifts: map[string]shiftState{shA: st}}
				e := &Engine{Lookup: lk}
				it := BatchItem{Type: "void", IdempotencyKey: "dev:1", Envelope: env(func(e *Envelope) { e.ShiftID = spelled })}
				got, err := e.attribute(context.Background(), cashier(), it)
				if err != nil || got.EnvelopeShiftID != shA {
					t.Fatalf("%q: EnvelopeShiftID=%q err=%v, want %q", spelled, got.EnvelopeShiftID, err, shA)
				}
				onlyShift(t, lk, shA)
				if in := (voidPayload{Mode: "none"}).input(got, "order-1"); in.CallerShiftID != shA {
					t.Fatalf("void CallerShiftID = %q, want %q", in.CallerShiftID, shA)
				}
			})
		}
	}
}

// The refund drawer shift and a sale without a payload shift take the canonical envelope shift.
func TestSyncWritesTakeTheCanonicalEnvelopeShift(t *testing.T) {
	for name, spelled := range spellings(shA) {
		e := &Engine{Lookup: &fakeLookup{shifts: map[string]shiftState{shA: shiftOpen}}}
		withShift := func(e *Envelope) { e.ShiftID = spelled }
		var refundIn service.RefundInput
		refund := func(_ context.Context, _ pgx.Tx, in service.RefundInput) (service.RefundResult, error) {
			refundIn = in
			return service.RefundResult{}, nil
		}
		c := cashier()
		c.CanRefund = true
		it := BatchItem{Type: "refund", IdempotencyKey: "dev:r", Payload: json.RawMessage(`{"orderId":"o1","reason":"rusak"}`), Envelope: env(withShift)}
		if r := e.processOneWithRefund(context.Background(), c, it, refund); r.Status != "ok" || refundIn.ShiftID != shA {
			t.Fatalf("%s: refund %+v ShiftID=%q, want %q", name, r, refundIn.ShiftID, shA)
		}
		var orderIn service.CreateOrderInput
		create := func(_ context.Context, in service.CreateOrderInput) (string, bool, bool, error) {
			orderIn = in
			return "order-1", false, false, nil
		}
		sale := BatchItem{Type: "order", IdempotencyKey: "dev:s", Payload: json.RawMessage(`{}`), Envelope: env(withShift)}
		if r := e.processOneWithCommands(context.Background(), c, sale, nil, create); r.Status != "ok" || orderIn.ShiftID != shA {
			t.Fatalf("%s: sale %+v ShiftID=%q, want %q", name, r, orderIn.ShiftID, shA)
		}
	}
}

// An unparseable envelope shift keeps today's behaviour: it reaches the lookup as sent (which reports
// it missing: accepted with a warning, no shift), and it still counts as a shift id, so the
// shiftOpenKey beside it is not read.
func TestAttributeKeepsAnUnparseableEnvelopeShiftAsSent(t *testing.T) {
	const key = "dev:open-1"
	for _, bad := range []string{"nope", shA + "0", "{" + shA, " " + shA} {
		lk := &fakeLookup{opened: map[string]string{key: shA}}
		got, err := (&Engine{Lookup: lk}).attribute(context.Background(), cashier(), BatchItem{Type: "order", IdempotencyKey: "dev:1",
			Envelope: env(func(e *Envelope) { e.ShiftID, e.ShiftOpenKey = bad, key })})
		if err != nil || got.EnvelopeShiftID != "" || got.PendingShiftOpenKey != "" {
			t.Fatalf("%q: %+v err=%v, want accepted without a shift or pending key", bad, got, err)
		}
		onlyShift(t, lk, bad)
	}
}

// A payload shift (order, cash_flow) is canonicalised like the envelope one; legacy items stay
// untouched and an unparseable id reaches the lookup as sent (missing: dropped to no shift).
func TestPayloadShiftCanonicalises(t *testing.T) {
	enveloped := BatchItem{Envelope: env(nil)}
	for name, spelled := range spellings(shA) {
		lk := &fakeLookup{shifts: map[string]shiftState{shA: shiftOpen}}
		e := &Engine{Lookup: lk}
		if got, err := e.payloadShift(context.Background(), cashier(), enveloped, spelled); err != nil || got != shA {
			t.Fatalf("%s: got %q err %v, want %q", name, got, err, shA)
		}
		onlyShift(t, lk, shA)
		if got, err := e.payloadShift(context.Background(), cashier(), BatchItem{}, spelled); err != nil || got != spelled {
			t.Fatalf("%s legacy: got %q err %v, want it untouched", name, got, err)
		}
	}
	lk := &fakeLookup{shifts: map[string]shiftState{shA: shiftOpen}}
	if got, err := (&Engine{Lookup: lk}).payloadShift(context.Background(), cashier(), enveloped, "{"+shA); err != nil || got != "" {
		t.Fatalf("unparseable: got %q err %v, want dropped", got, err)
	}
	onlyShift(t, lk, "{"+shA)
}
