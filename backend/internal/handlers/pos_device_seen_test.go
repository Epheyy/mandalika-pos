package handlers

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/mandalika/pos-backend/internal/ota"
)

const (
	seenDevice = "00000000-0000-4000-8e00-0000000000aa"
	seenOutlet = "00000000-0000-4000-8e00-0000000000bb"
)

func TestDeviceSeenThrottleNewKeyThenQuiet(t *testing.T) {
	var th deviceSeenThrottle
	now := time.Now()
	if !th.allow("k", "", now) {
		t.Fatal("first attempt must be allowed")
	}
	if th.allow("k", "", now.Add(20*time.Second)) {
		t.Fatal("same key and version 20 s later must be throttled")
	}
}

func TestDeviceSeenThrottleVersionChange(t *testing.T) {
	var th deviceSeenThrottle
	now := time.Now()
	th.allow("k", "", now)
	if !th.allow("k", "2.29.0/14", now.Add(20*time.Second)) {
		t.Fatal("a changed version must be allowed")
	}
}

func TestDeviceSeenThrottleFiveMinutes(t *testing.T) {
	var th deviceSeenThrottle
	now := time.Now()
	th.allow("k", "v", now)
	if th.allow("k", "v", now.Add(5*time.Minute-time.Second)) {
		t.Fatal("+4m59s must be throttled")
	}
	if !th.allow("k", "v", now.Add(5*time.Minute)) {
		t.Fatal("+5m must be allowed")
	}
}

func TestDeviceSeenThrottleBounded(t *testing.T) {
	var th deviceSeenThrottle
	now := time.Now()
	for i := 0; i <= deviceSeenMaxKeys; i++ {
		th.allow(fmt.Sprintf("k%d", i), "", now)
	}
	if n := len(th.m); n > deviceSeenMaxKeys {
		t.Fatalf("map has %d keys, want <= %d", n, deviceSeenMaxKeys)
	}
}

type seenCall struct {
	deviceID, outletID string
	v                  ota.ReportedVersion
	sent               bool
	ctxErr             error
	deadline           time.Time
	hasDeadline        bool
}

func seenHandlers(calls *[]seenCall, err error) *Handlers {
	return &Handlers{deviceSeen: func(ctx context.Context, deviceID, outletID string, v ota.ReportedVersion, sent bool) error {
		dl, ok := ctx.Deadline()
		*calls = append(*calls, seenCall{deviceID, outletID, v, sent, ctx.Err(), dl, ok})
		return err
	}}
}

func TestNoteDeviceSeenSkipsNonUUID(t *testing.T) {
	var calls []seenCall
	h := seenHandlers(&calls, nil)
	h.noteDeviceSeen(httptest.NewRequest(http.MethodGet, "/sync/version?deviceId=abc", nil), seenOutlet)
	h.noteDeviceSeen(httptest.NewRequest(http.MethodGet, "/sync/version", nil), seenOutlet)
	if len(calls) != 0 {
		t.Fatalf("recorder called %d times for a non-uuid deviceId", len(calls))
	}
}

func TestNoteDeviceSeenOldTablet(t *testing.T) {
	var calls []seenCall
	h := seenHandlers(&calls, nil)
	h.noteDeviceSeen(httptest.NewRequest(http.MethodGet, "/sync/version?deviceId="+seenDevice, nil), seenOutlet)
	if len(calls) != 1 || calls[0].sent || calls[0].deviceID != seenDevice || calls[0].outletID != seenOutlet {
		t.Fatalf("calls = %+v, want one call with sent=false", calls)
	}
}

func TestNoteDeviceSeenPassesVersion(t *testing.T) {
	var calls []seenCall
	h := seenHandlers(&calls, nil)
	h.noteDeviceSeen(httptest.NewRequest(http.MethodGet, "/sync/version?deviceId="+seenDevice+"&appVersion=2.29.0&nativeVersionCode=14", nil), seenOutlet)
	if len(calls) != 1 || !calls[0].sent || calls[0].v.AppVersion == nil || *calls[0].v.AppVersion != "2.29.0" ||
		calls[0].v.NativeVersionCode == nil || *calls[0].v.NativeVersionCode != 14 {
		t.Fatalf("calls = %+v", calls)
	}
}

func TestNoteDeviceSeenFailureKeepsResponse(t *testing.T) {
	var calls []seenCall
	h := seenHandlers(&calls, errors.New("db down"))
	r := httptest.NewRequest(http.MethodGet, "/sync/version?deviceId="+seenDevice, nil)
	h.noteDeviceSeen(r, seenOutlet)
	h.noteDeviceSeen(r, seenOutlet)
	if len(calls) != 1 {
		t.Fatalf("recorder called %d times, want 1 (a failed attempt is still throttled)", len(calls))
	}
}

func TestNoteDeviceSeenTimeout(t *testing.T) {
	var calls []seenCall
	h := seenHandlers(&calls, nil)
	reqCtx, cancel := context.WithCancel(context.Background())
	cancel()
	r := httptest.NewRequest(http.MethodGet, "/sync/version?deviceId="+seenDevice, nil).WithContext(reqCtx)
	h.noteDeviceSeen(r, seenOutlet)
	if len(calls) != 1 {
		t.Fatalf("calls = %d", len(calls))
	}
	if calls[0].ctxErr != nil {
		t.Fatalf("recorder ctx was cancelled by the request ctx: %v", calls[0].ctxErr)
	}
	if !calls[0].hasDeadline || time.Until(calls[0].deadline) > deviceSeenTimeout {
		t.Fatalf("deadline = %v ok=%v, want within %v", calls[0].deadline, calls[0].hasDeadline, deviceSeenTimeout)
	}
}
