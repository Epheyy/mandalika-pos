package auth

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mandalika/pos-backend/internal/clientip"
)

// Golden login responses captured from the handler before login history was added.
const (
	goldenInvalidCreds = "{\"data\":null,\"error\":\"invalid email or password\"}\n"
	goldenTooMany      = "{\"data\":null,\"error\":\"too many attempts, try later\"}\n"
	goldenLoginFailed  = "{\"data\":null,\"error\":\"login failed\"}\n"

	lhDevice = "11111111-1111-4111-8111-111111111111"
	lhOutlet = "22222222-2222-4222-8222-222222222222"
	lhOther  = "33333333-3333-4333-8333-333333333333"
)

// fakeSink records login events in memory.
type fakeSink struct {
	mu     sync.Mutex
	events []LoginEvent

	recErr        error
	panicOnRecord bool

	verifyCode  string
	verifyOK    bool
	verifyErr   error
	verifyCalls [][2]string

	purges int
}

func (f *fakeSink) RecordLoginEvent(ctx context.Context, ev LoginEvent) error {
	if f.panicOnRecord {
		panic("sink exploded")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if f.recErr != nil {
		return f.recErr
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.events = append(f.events, ev)
	return nil
}

func (f *fakeSink) VerifyLoginTerminal(_ context.Context, deviceID, outletID string) (string, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.verifyCalls = append(f.verifyCalls, [2]string{deviceID, outletID})
	return f.verifyCode, f.verifyOK, f.verifyErr
}

func (f *fakeSink) PurgeLoginEvents(context.Context, int) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.purges++
	return 0, nil
}

func (f *fakeSink) only(t *testing.T) LoginEvent {
	t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.events) != 1 {
		t.Fatalf("want exactly 1 event, got %d: %+v", len(f.events), f.events)
	}
	return f.events[0]
}

func (f *fakeSink) count(reason LoginReason) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, e := range f.events {
		if !e.Success && e.Reason == reason {
			n++
		}
	}
	return n
}

var lhNow = time.Date(2026, 12, 2, 10, 7, 0, 0, time.UTC)

func lhHandler(t *testing.T, fb *fakeBackend, sink *fakeSink) *Handler {
	t.Helper()
	h := sessionHandler(t, fb, disabledCache(t))
	h.Cfg.CORSOrigins = []string{"https://backoffice.example"}
	h.events = sink
	h.now = func() time.Time { return lhNow }
	return h
}

func lhReq(remote, body string) *http.Request {
	req := httptest.NewRequest(http.MethodPost, "/auth/login", strings.NewReader(body))
	req.RemoteAddr = remote + ":1000"
	return req
}

func lhDo(h *Handler, req *http.Request) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.Login(rec, req)
	return rec
}

func lhBody(email string) string { return `{"email":"` + email + `","password":"s3cr3tpw"}` }

func wrongPasswordFake() *fakeBackend {
	fb := newFake()
	fb.user = &User{ID: targetID, Email: "ani@b.com", DisplayName: "Ani", Role: "cashier", Permissions: []string{}}
	fb.authErr = ErrWrongPassword
	return fb
}

func TestLoginEventSuccessRecorded(t *testing.T) {
	fb := newFake()
	fb.user = &User{ID: targetID, Email: "ani@b.com", DisplayName: "Ani", Role: "cashier", Permissions: []string{}}
	sink := &fakeSink{}
	h := lhHandler(t, fb, sink)
	req := lhReq("x", lhBody("Ani@b.com"))
	req.RemoteAddr = "[2001:db8:1:2:3:4:5:6]:1000"
	req.Header.Set("Origin", "https://localhost")
	req.Header.Set("User-Agent", "Tab\x00let/1.0")
	rec := lhDo(h, req)
	if rec.Code != 200 {
		t.Fatalf("status %d", rec.Code)
	}
	ev := sink.only(t)
	if !ev.Success || ev.UserID != targetID || ev.UserName != "Ani" || ev.Email != "ani@b.com" || ev.App != AppPOS {
		t.Fatalf("event %+v", ev)
	}
	if ev.UserAgent != "Tablet/1.0" {
		t.Fatalf("UA %q not trimmed", ev.UserAgent)
	}
	if ev.IP != clientip.ClientIP(req) || ev.IP == clientip.ClientIPBucket(req) {
		t.Fatalf("event IP %q must be the full address %q, not the bucket %q", ev.IP, clientip.ClientIP(req), clientip.ClientIPBucket(req))
	}
}

func TestLoginEventWrongPasswordVsUnknownEmail(t *testing.T) {
	sink := &fakeSink{}
	h := lhHandler(t, wrongPasswordFake(), sink)
	wrong := lhDo(h, lhReq("198.51.100.1", lhBody("ani@b.com")))
	ev := sink.only(t)
	if ev.Success || ev.Reason != ReasonWrongPassword || ev.UserID != targetID || ev.UserName != "Ani" {
		t.Fatalf("wrong-password event %+v", ev)
	}

	fb := newFake()
	fb.user, fb.authErr = nil, ErrNotFound
	sink2 := &fakeSink{}
	h2 := lhHandler(t, fb, sink2)
	unknown := lhDo(h2, lhReq("198.51.100.1", lhBody("nobody@b.com")))
	ev2 := sink2.only(t)
	if ev2.Reason != ReasonUnknownEmail || ev2.UserID != "" || ev2.UserName != "" || ev2.Email != "nobody@b.com" {
		t.Fatalf("unknown-email event %+v", ev2)
	}

	for name, rec := range map[string]*httptest.ResponseRecorder{"wrong": wrong, "unknown": unknown} {
		if rec.Code != 401 || rec.Body.String() != goldenInvalidCreds {
			t.Fatalf("%s: %d %q", name, rec.Code, rec.Body.String())
		}
	}
	if wrong.Header().Get("Content-Type") != unknown.Header().Get("Content-Type") || len(wrong.Header()) != len(unknown.Header()) {
		t.Fatalf("headers differ: %v vs %v", wrong.Header(), unknown.Header())
	}
	if strings.Contains(fmt.Sprintf("%+v %+v", ev, ev2), "s3cr3tpw") {
		t.Fatal("password reached the stored event")
	}
}

func TestLoginEventRateLimitedCapped(t *testing.T) {
	fb := newFake()
	fb.user, fb.authErr = nil, ErrNotFound
	sink := &fakeSink{}
	h := lhHandler(t, fb, sink)
	limited := 0
	for i := 0; i < 16; i++ {
		rec := lhDo(h, lhReq("198.51.100.40", lhBody("a@b.com")))
		if rec.Code == http.StatusTooManyRequests {
			limited++
			if rec.Header().Get("Retry-After") != "300" || rec.Body.String() != goldenTooMany {
				t.Fatalf("429 changed: %q %q", rec.Header().Get("Retry-After"), rec.Body.String())
			}
		} else if rec.Code != 401 || rec.Body.String() != goldenInvalidCreds {
			t.Fatalf("attempt %d: %d %q", i, rec.Code, rec.Body.String())
		}
	}
	if limited != 6 || sink.count(ReasonUnknownEmail) != 10 || sink.count(ReasonRateLimited) != 5 {
		t.Fatalf("limited=%d unknown=%d rate_limited=%d", limited, sink.count(ReasonUnknownEmail), sink.count(ReasonRateLimited))
	}
}

func TestLoginEventAccountLockedCapped(t *testing.T) {
	fb := newFake()
	fb.user, fb.authErr = nil, ErrNotFound
	sink := &fakeSink{}
	h := lhHandler(t, fb, sink)
	for i := 0; i < loginEmailFailLimit; i++ {
		h.Cache.Incr(context.Background(), loginEmailKey("victim@b.com"), loginEmailFailWindow)
	}
	for i := 1; i <= 7; i++ {
		rec := lhDo(h, lhReq("203.0.113."+strconv.Itoa(i), lhBody("victim@b.com")))
		if rec.Code != 429 || rec.Header().Get("Retry-After") != "900" || rec.Body.String() != goldenTooMany {
			t.Fatalf("attempt %d: %d %q %q", i, rec.Code, rec.Header().Get("Retry-After"), rec.Body.String())
		}
	}
	if n := sink.count(ReasonAccountLocked); n != 5 {
		t.Fatalf("account_locked rows %d want 5", n)
	}
	if ev := sink.events[0]; ev.Email != "victim@b.com" || ev.UserID != "" {
		t.Fatalf("locked row %+v", ev)
	}
}

func TestLoginEventIPFailureCap(t *testing.T) {
	fb := newFake()
	fb.user, fb.authErr = nil, ErrNotFound
	sink := &fakeSink{}
	h := lhHandler(t, fb, sink)
	for i := 0; i < 31; i++ {
		rec := lhDo(h, lhReq("198.51.100.77", lhBody("u"+strconv.Itoa(i)+"@b.com")))
		if rec.Code != 401 || rec.Body.String() != goldenInvalidCreds {
			t.Fatalf("attempt %d: %d %q", i, rec.Code, rec.Body.String())
		}
	}
	if len(sink.events) != 30 {
		t.Fatalf("rows %d want 30", len(sink.events))
	}
}

func TestLoginEventGlobalFailureCap(t *testing.T) {
	fb := newFake()
	fb.user, fb.authErr = nil, ErrNotFound
	sink := &fakeSink{}
	h := lhHandler(t, fb, sink)
	for i := 0; i < 600; i++ {
		ip := "10.0." + strconv.Itoa(i/250) + "." + strconv.Itoa(i%250+1)
		if rec := lhDo(h, lhReq(ip, lhBody("u"+strconv.Itoa(i)+"@b.com"))); rec.Code != 401 {
			t.Fatalf("attempt %d: %d", i, rec.Code)
		}
	}
	if len(sink.events) != 500 {
		t.Fatalf("rows %d want 500", len(sink.events))
	}
	fb.user = &User{ID: targetID, Email: "ani@b.com", DisplayName: "Ani", Role: "cashier", Permissions: []string{}}
	fb.authErr = nil
	if rec := lhDo(h, lhReq("10.9.9.9", lhBody("ani@b.com"))); rec.Code != 200 {
		t.Fatalf("success after cap: %d", rec.Code)
	}
	if len(sink.events) != 501 || !sink.events[500].Success {
		t.Fatalf("success must be recorded past the failure cap: %d rows", len(sink.events))
	}
}

func TestLoginEventPanicContained(t *testing.T) {
	sink := &fakeSink{panicOnRecord: true}
	h := lhHandler(t, newFake(), sink)
	rec := lhDo(h, lhReq("198.51.100.5", lhBody("ani@b.com")))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"access"`) || !strings.Contains(rec.Body.String(), `"refresh"`) {
		t.Fatalf("sign-in broken by sink panic: %d %s", rec.Code, rec.Body)
	}
	h2 := lhHandler(t, wrongPasswordFake(), sink)
	rec = lhDo(h2, lhReq("198.51.100.6", lhBody("ani@b.com")))
	if rec.Code != 401 || rec.Body.String() != goldenInvalidCreds {
		t.Fatalf("wrong password after panic: %d %q", rec.Code, rec.Body.String())
	}
}

func TestLoginEventPasswordChangedAndServerError(t *testing.T) {
	fb := newFake()
	fb.issueErr = ErrCredentialsChanged
	sink := &fakeSink{}
	h := lhHandler(t, fb, sink)
	rec := lhDo(h, lhReq("198.51.100.8", lhBody("ani@b.com")))
	if rec.Code != 401 || rec.Body.String() != goldenInvalidCreds {
		t.Fatalf("%d %q", rec.Code, rec.Body.String())
	}
	if ev := sink.only(t); ev.Reason != ReasonPasswordChanged || ev.UserID != targetID {
		t.Fatalf("event %+v", ev)
	}

	fb2 := newFake()
	fb2.user, fb2.authErr = nil, errors.New("db down")
	sink2 := &fakeSink{}
	h2 := lhHandler(t, fb2, sink2)
	rec = lhDo(h2, lhReq("198.51.100.9", lhBody("ani@b.com")))
	if rec.Code != 500 || rec.Body.String() != goldenLoginFailed {
		t.Fatalf("%d %q", rec.Code, rec.Body.String())
	}
	if ev := sink2.only(t); ev.Reason != ReasonServerError || ev.UserID != "" || ev.Email != "ani@b.com" {
		t.Fatalf("lookup server_error event %+v", ev)
	}

	fb3 := newFake()
	fb3.issueErr = errors.New("insert failed")
	sink3 := &fakeSink{}
	h3 := lhHandler(t, fb3, sink3)
	rec = lhDo(h3, lhReq("198.51.100.10", lhBody("ani@b.com")))
	if rec.Code != 500 {
		t.Fatalf("%d", rec.Code)
	}
	if ev := sink3.only(t); ev.Reason != ReasonServerError || ev.UserID != targetID {
		t.Fatalf("issue server_error event %+v", ev)
	}
}

// captureLogs routes slog to a buffer for the test and returns it.
func captureLogs(t *testing.T) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, nil)))
	t.Cleanup(func() { slog.SetDefault(old) })
	return &buf
}

func TestLoginEventWriteFailureDoesNotChangeLogin(t *testing.T) {
	logs := captureLogs(t)
	sink := &fakeSink{recErr: errors.New("db down")}
	h := lhHandler(t, newFake(), sink)
	req := lhReq("198.51.100.11", lhBody("ani@b.com"))
	req.Header.Set("User-Agent", "SecretAgent/9")
	rec := lhDo(h, req)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"access"`) {
		t.Fatalf("success broken by write failure: %d %s", rec.Code, rec.Body)
	}
	h2 := lhHandler(t, wrongPasswordFake(), sink)
	rec = lhDo(h2, lhReq("198.51.100.12", lhBody("ani@b.com")))
	if rec.Code != 401 || rec.Body.String() != goldenInvalidCreds {
		t.Fatalf("wrong password: %d %q", rec.Code, rec.Body.String())
	}
	out := logs.String()
	if !strings.Contains(out, "login_event_write_failed") {
		t.Fatalf("write failure not logged: %s", out)
	}
	for _, secret := range []string{"ani@b.com", "SecretAgent", "s3cr3tpw", "198.51.100"} {
		if strings.Contains(out, secret) {
			t.Fatalf("log leaks %q: %s", secret, out)
		}
	}
}

func TestLoginEventCancelledRequestStillRecorded(t *testing.T) {
	sink := &fakeSink{}
	h := lhHandler(t, newFake(), sink)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	rec := lhDo(h, lhReq("198.51.100.13", lhBody("ani@b.com")).WithContext(ctx))
	if rec.Code != 200 {
		t.Fatalf("status %d", rec.Code)
	}
	if ev := sink.only(t); !ev.Success {
		t.Fatalf("event %+v", ev)
	}
}

func TestLoginEventTerminal(t *testing.T) {
	cashier := func(outlet string) *User {
		return &User{ID: targetID, Email: "ani@b.com", DisplayName: "Ani", Role: "cashier", OutletID: outlet,
			OutletIDs: []string{outlet}, Permissions: []string{}}
	}
	pair := `"deviceId":"` + lhDevice + `","outletId":"` + lhOutlet + `"`
	body := func(email, extra string) string {
		return `{"email":"` + email + `","password":"s3cr3tpw"` + extra + `}`
	}
	type tc struct {
		name      string
		user      *User
		authErr   error
		extra     string
		verifyOK  bool
		status    string
		wantCalls int
		httpCode  int
	}
	cases := []tc{
		{"verified", cashier(lhOutlet), nil, "," + pair, true, TerminalVerified, 1, 200},
		{"other outlet", cashier(lhOther), nil, "," + pair, true, TerminalUnverified, 1, 200},
		{"pair not registered", cashier(lhOutlet), nil, "," + pair, false, TerminalUnverified, 1, 200},
		{"not a uuid", cashier(lhOutlet), nil, `,"deviceId":"not-a-uuid","outletId":"` + lhOutlet + `"`, true, TerminalUnverified, 0, 200},
		{"only device", cashier(lhOutlet), nil, `,"deviceId":"` + lhDevice + `"`, true, TerminalUnverified, 0, 200},
		{"no fields", cashier(lhOutlet), nil, "", true, TerminalNone, 0, 200},
		{"unknown email", nil, ErrNotFound, "," + pair, true, TerminalUnverified, 1, 401},
		{"wrong password on covering cashier", cashier(lhOutlet), ErrWrongPassword, "," + pair, true, TerminalVerified, 1, 401},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			fb := newFake()
			fb.user, fb.authErr = c.user, c.authErr
			sink := &fakeSink{verifyCode: "T-01", verifyOK: c.verifyOK}
			h := lhHandler(t, fb, sink)
			rec := lhDo(h, lhReq("198.51.100.20", body("ani@b.com", c.extra)))
			if rec.Code != c.httpCode {
				t.Fatalf("status %d want %d", rec.Code, c.httpCode)
			}
			ev := sink.only(t)
			if ev.TerminalStatus != c.status || len(sink.verifyCalls) != c.wantCalls {
				t.Fatalf("status %q calls %d: %+v", ev.TerminalStatus, len(sink.verifyCalls), ev)
			}
			if c.status == TerminalVerified {
				if ev.TerminalCode != "T-01" || ev.OutletID != lhOutlet || ev.DeviceID != lhDevice {
					t.Fatalf("verified event %+v", ev)
				}
			} else if ev.TerminalCode != "" || ev.OutletID != "" || ev.DeviceID != "" {
				t.Fatalf("non-verified event carries terminal data: %+v", ev)
			}
		})
	}

	t.Run("verify error and canonical ids", func(t *testing.T) {
		fb := newFake()
		fb.user = cashier(lhOutlet)
		sink := &fakeSink{verifyErr: errors.New("db down")}
		h := lhHandler(t, fb, sink)
		upper := `"deviceId":"` + strings.ToUpper(lhDevice) + `","outletId":"` + strings.ToUpper(lhOutlet) + `"`
		rec := lhDo(h, lhReq("198.51.100.21", body("ani@b.com", ","+upper)))
		if rec.Code != 200 {
			t.Fatalf("status %d", rec.Code)
		}
		if ev := sink.only(t); ev.TerminalStatus != TerminalUnverified {
			t.Fatalf("verify error must be unverified: %+v", ev)
		}
		if got := sink.verifyCalls[0]; got != [2]string{lhDevice, lhOutlet} {
			t.Fatalf("verify got non-canonical ids %v", got)
		}
	})
}

func TestLoginEventHostileInput(t *testing.T) {
	fb := newFake()
	fb.user, fb.authErr = nil, ErrNotFound
	sink := &fakeSink{}
	h := lhHandler(t, fb, sink)
	req := lhReq("198.51.100.30", `{"email":"rahasia 123","password":"x"}`)
	req.Header.Set("User-Agent", strings.Repeat("A\x01é\x7f", 2500))
	rec := lhDo(h, req)
	if rec.Code != 401 || rec.Body.String() != goldenInvalidCreds {
		t.Fatalf("%d %q", rec.Code, rec.Body.String())
	}
	ev := sink.only(t)
	if ev.Email != "(bukan format email)" {
		t.Fatalf("email %q", ev.Email)
	}
	if n := len([]rune(ev.UserAgent)); n > 256 || strings.ContainsAny(ev.UserAgent, "\x01\x7f") {
		t.Fatalf("UA not capped/cleaned: %d runes", n)
	}
}

func TestLoginStrictBodyStillRejectsUnknownFields(t *testing.T) {
	sink := &fakeSink{}
	h := lhHandler(t, newFake(), sink)
	rec := lhDo(h, lhReq("198.51.100.31", `{"email":"a@b.com","password":"x","foo":1}`))
	if rec.Code != 400 || rec.Body.String() != "{\"data\":null,\"error\":\"invalid body\"}\n" {
		t.Fatalf("%d %q", rec.Code, rec.Body.String())
	}
	if len(sink.events) != 0 {
		t.Fatalf("event written for a malformed body: %+v", sink.events)
	}
}

func TestLoginNeverPurges(t *testing.T) {
	sink := &fakeSink{}
	clock := lhNow
	h := lhHandler(t, newFake(), sink)
	h.now = func() time.Time { return clock }
	lhDo(h, lhReq("198.51.100.50", lhBody("ani@b.com")))
	clock = clock.Add(5 * time.Hour)
	lhDo(h, lhReq("198.51.100.51", lhBody("ani@b.com")))
	if sink.purges != 0 {
		t.Fatalf("Login called PurgeLoginEvents %d times", sink.purges)
	}
}

type panicAuthBackend struct{ *fakeBackend }

func (panicAuthBackend) Authenticate(context.Context, string, string) (*User, string, error) {
	panic("auth exploded")
}

func TestLoginPanicStillAnswers500(t *testing.T) {
	h := lhHandler(t, newFake(), &fakeSink{})
	h.backend = panicAuthBackend{newFake()}
	recoverer := func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if recover() != nil {
					w.WriteHeader(http.StatusInternalServerError)
				}
			}()
			next.ServeHTTP(w, r)
		})
	}
	rec := httptest.NewRecorder()
	recoverer(http.HandlerFunc(h.Login)).ServeHTTP(rec, lhReq("198.51.100.61", lhBody("ani@b.com")))
	if rec.Code != 500 || rec.Flushed {
		t.Fatalf("panic path: status %d flushed %v, want 500 and no flush", rec.Code, rec.Flushed)
	}
}

func TestLoginEventMatchedAccountFailuresBypassCaps(t *testing.T) {
	fb := newFake()
	fb.user, fb.authErr = nil, ErrNotFound
	sink := &fakeSink{}
	h := lhHandler(t, fb, sink)
	for i := 0; i < 600; i++ {
		ip := "10.0." + strconv.Itoa(i/250) + "." + strconv.Itoa(i%250+1)
		lhDo(h, lhReq(ip, lhBody("u"+strconv.Itoa(i)+"@b.com")))
	}
	if len(sink.events) != 500 {
		t.Fatalf("rows %d want 500", len(sink.events))
	}
	// Global cap is exhausted; an IP is also past its own 30.
	for i := 0; i < 31; i++ {
		lhDo(h, lhReq("198.51.100.99", lhBody("x"+strconv.Itoa(i)+"@b.com")))
	}
	wp := wrongPasswordFake()
	h.backend = wp
	for i := 0; i < 2; i++ {
		if rec := lhDo(h, lhReq("198.51.100.99", lhBody("ani@b.com"))); rec.Code != 401 {
			t.Fatalf("status %d", rec.Code)
		}
	}
	if n := sink.count(ReasonWrongPassword); n != 2 {
		t.Fatalf("wrong_password rows %d want 2 (matched accounts are never capped)", n)
	}
}

func TestLoginEventCappedTerminalLookupStillRuns(t *testing.T) {
	fb := newFake()
	fb.user, fb.authErr = nil, ErrNotFound
	sink := &fakeSink{}
	h := lhHandler(t, fb, sink)
	pair := `,"deviceId":"` + lhDevice + `","outletId":"` + lhOutlet + `"`
	for i := 0; i < 31; i++ {
		lhDo(h, lhReq("198.51.100.70", `{"email":"u`+strconv.Itoa(i)+`@b.com","password":"x"`+pair+`}`))
	}
	if len(sink.events) != 30 || len(sink.verifyCalls) != 31 {
		t.Fatalf("rows %d verify calls %d, want 30 and 31", len(sink.events), len(sink.verifyCalls))
	}
}

func TestLoginEventCappedLogsOncePerKey(t *testing.T) {
	logs := captureLogs(t)
	fb := newFake()
	fb.user, fb.authErr = nil, ErrNotFound
	h := lhHandler(t, fb, &fakeSink{})
	for i := 0; i < 35; i++ {
		lhDo(h, lhReq("198.51.100.80", lhBody("u"+strconv.Itoa(i)+"@b.com")))
	}
	if n := strings.Count(logs.String(), "login_event_capped"); n != 1 {
		t.Fatalf("capped logged %d times, want once: %s", n, logs)
	}
	if !strings.Contains(logs.String(), "cap=ip") {
		t.Fatalf("log must name the cap: %s", logs)
	}
}

func TestLoginEventLockedCapIsPerWindow(t *testing.T) {
	fb := newFake()
	fb.user, fb.authErr = nil, ErrNotFound
	sink := &fakeSink{}
	clock := lhNow
	h := lhHandler(t, fb, sink)
	h.now = func() time.Time { return clock }
	for i := 0; i < loginEmailFailLimit; i++ {
		h.Cache.Incr(context.Background(), loginEmailKey("victim@b.com"), loginEmailFailWindow)
	}
	for i := 1; i <= 7; i++ {
		lhDo(h, lhReq("203.0.113."+strconv.Itoa(i), lhBody("victim@b.com")))
	}
	clock = clock.Add(16 * time.Minute)
	lhDo(h, lhReq("203.0.113.50", lhBody("victim@b.com")))
	if n := sink.count(ReasonAccountLocked); n != 6 {
		t.Fatalf("account_locked rows %d want 6 (5 + 1 in the next window)", n)
	}
}

func TestWithoutHashClearsPasswordHash(t *testing.T) {
	u := &User{ID: "x", passwordHash: "secret-hash"}
	cp := withoutHash(u)
	if cp.passwordHash != "" || cp.ID != "x" {
		t.Fatalf("copy %+v", cp)
	}
	if u.passwordHash != "secret-hash" {
		t.Fatal("original must be untouched")
	}
}

// versionLoginBody is a sign-in body with raw appVersion and nativeVersionCode JSON.
func versionLoginBody(appVersion, code string) string {
	return `{"email":"ani@b.com","password":"s3cr3tpw","appVersion":` + appVersion + `,"nativeVersionCode":` + code + `}`
}

// versionLogin signs in from origin and returns the single recorded event.
func versionLogin(t *testing.T, origin, body string) LoginEvent {
	t.Helper()
	fb := newFake()
	fb.user = &User{ID: targetID, Email: "ani@b.com", DisplayName: "Ani", Role: "cashier", Permissions: []string{}}
	sink := &fakeSink{}
	h := lhHandler(t, fb, sink)
	req := lhReq("198.51.100.20", body)
	req.Header.Set("Origin", origin)
	if rec := lhDo(h, req); rec.Code != 200 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	return sink.only(t)
}

func TestLoginStoresAppVersionForPOS(t *testing.T) {
	ev := versionLogin(t, "https://localhost", versionLoginBody(`"2.29.0"`, `14`))
	if ev.AppVersion == nil || *ev.AppVersion != "2.29.0" || ev.NativeVersionCode == nil || *ev.NativeVersionCode != 14 {
		t.Fatalf("version not stored: %+v %+v", ev.AppVersion, ev.NativeVersionCode)
	}
}

func TestLoginStoresVersionWithoutTerminal(t *testing.T) {
	ev := versionLogin(t, "https://localhost", versionLoginBody(`"2.29.0"`, `14`))
	if ev.TerminalStatus != TerminalNone || ev.AppVersion == nil || ev.NativeVersionCode == nil {
		t.Fatalf("want version on a no-terminal row: %+v", ev)
	}
}

// terminalVersionLogin signs a cashier of lhOutlet in with a terminal pair and a version; verifyOK is what the sink says.
func terminalVersionLogin(t *testing.T, verifyOK bool) LoginEvent {
	t.Helper()
	fb := newFake()
	fb.user = &User{ID: targetID, Email: "ani@b.com", DisplayName: "Ani", Role: "cashier", OutletID: lhOutlet,
		OutletIDs: []string{lhOutlet}, Permissions: []string{}}
	sink := &fakeSink{verifyCode: "T-01", verifyOK: verifyOK}
	h := lhHandler(t, fb, sink)
	body := `{"email":"ani@b.com","password":"s3cr3tpw","deviceId":"` + lhDevice + `","outletId":"` + lhOutlet +
		`","appVersion":"2.29.0","nativeVersionCode":14}`
	req := lhReq("198.51.100.20", body)
	req.Header.Set("Origin", "https://localhost")
	if rec := lhDo(h, req); rec.Code != 200 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	return sink.only(t)
}

func TestLoginVerifiedTerminalKeepsVersion(t *testing.T) {
	ev := terminalVersionLogin(t, true)
	if ev.TerminalStatus != TerminalVerified || ev.AppVersion == nil || *ev.AppVersion != "2.29.0" ||
		ev.NativeVersionCode == nil || *ev.NativeVersionCode != 14 {
		t.Fatalf("want verified terminal with version: %+v", ev)
	}
}

func TestLoginUnverifiedTerminalKeepsVersion(t *testing.T) {
	ev := terminalVersionLogin(t, false)
	if ev.TerminalStatus != TerminalUnverified || ev.AppVersion == nil || *ev.AppVersion != "2.29.0" ||
		ev.NativeVersionCode == nil || *ev.NativeVersionCode != 14 {
		t.Fatalf("want unverified terminal with version: %+v", ev)
	}
}

func TestLoginVersionGarbageStillSignsIn(t *testing.T) {
	cases := []struct {
		name, appVersion, code string
		wantVersion            bool
	}{
		{"number version and text code", `2.29`, `"abc"`, false},
		{"fractional code", `"2.29.0"`, `1.5`, true},
		{"object and array", `{"x":1}`, `[]`, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ev := versionLogin(t, "https://localhost", versionLoginBody(c.appVersion, c.code))
			if (ev.AppVersion != nil) != c.wantVersion || ev.NativeVersionCode != nil {
				t.Fatalf("stored %+v %+v", ev.AppVersion, ev.NativeVersionCode)
			}
		})
	}
}

func TestLoginIgnoresVersionForBackoffice(t *testing.T) {
	ev := versionLogin(t, "https://backoffice.example", versionLoginBody(`"2.29.0"`, `14`))
	if ev.AppVersion != nil || ev.NativeVersionCode != nil {
		t.Fatalf("backoffice must not store a version: %+v %+v", ev.AppVersion, ev.NativeVersionCode)
	}
}

func TestLoginStillRejectsUnknownField(t *testing.T) {
	h := lhHandler(t, newFake(), &fakeSink{})
	req := lhReq("198.51.100.20", `{"email":"ani@b.com","password":"s3cr3tpw","foo":1}`)
	if rec := lhDo(h, req); rec.Code != 400 {
		t.Fatalf("status %d want 400", rec.Code)
	}
}
