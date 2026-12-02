package handlers

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"
)

func TestLoginEventPurgeThrottle(t *testing.T) {
	var calls, lastLimit int
	var ctxErrAtCall error
	h := &Handlers{loginPurge: func(ctx context.Context, limit int) (int64, error) {
		calls++
		lastLimit = limit
		ctxErrAtCall = ctx.Err()
		if _, ok := ctx.Deadline(); !ok {
			t.Error("purge context has no deadline")
		}
		return 0, errors.New("boom")
	}}
	// A cancelled request must not cancel the purge (WithoutCancel).
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r := httptest.NewRequest("GET", "/login-events", nil).WithContext(ctx)

	h.maybePurgeLoginEvents(r) // first call purges; its error is only logged
	h.maybePurgeLoginEvents(r)
	h.maybePurgeLoginEvents(r)
	if calls != 1 || lastLimit != 1000 || ctxErrAtCall != nil {
		t.Fatalf("calls=%d limit=%d ctxErr=%v, want 1 / 1000 / nil", calls, lastLimit, ctxErrAtCall)
	}

	h.lastLoginPurge.Store(time.Now().Add(-2 * time.Hour).UnixNano())
	h.maybePurgeLoginEvents(r)
	if calls != 2 {
		t.Fatalf("calls=%d after the hour elapsed, want 2", calls)
	}
}
