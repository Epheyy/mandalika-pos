package handlers

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/mandalika/pos-backend/internal/ota"
)

const (
	// deviceSeenEvery is how often one instance writes the same (device, outlet, version) again.
	deviceSeenEvery = 5 * time.Minute
	// deviceSeenMaxKeys bounds the throttle map; it is cleared when full (a few extra writes, no growth).
	deviceSeenMaxKeys = 4096
	// deviceSeenTimeout caps the inline write so a slow database cannot stall the 20 s poll.
	deviceSeenTimeout = 2 * time.Second
)

type deviceSeenEntry struct {
	version string
	at      time.Time
}

// deviceSeenThrottle limits pos_devices writes per instance. The zero value is ready to use.
type deviceSeenThrottle struct {
	mu sync.Mutex
	m  map[string]deviceSeenEntry
}

// allow reports whether to write now and, when it does, records the attempt. Callers mark it
// before writing, so a failure or a zero-row update is throttled too.
func (t *deviceSeenThrottle) allow(key, version string, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if e, ok := t.m[key]; ok && e.version == version && now.Sub(e.at) < deviceSeenEvery {
		return false
	}
	if _, known := t.m[key]; t.m == nil || (!known && len(t.m) >= deviceSeenMaxKeys) {
		t.m = make(map[string]deviceSeenEntry)
	}
	t.m[key] = deviceSeenEntry{version: version, at: now}
	return true
}

// noteDeviceSeen records the tablet's last contact (and reported version) on its pos_devices row.
// It runs inline, before the response, because Cloud Run throttles CPU once the response is sent;
// it never changes the poll's answer and never inserts a row.
func (h *Handlers) noteDeviceSeen(r *http.Request, outletID string) {
	id, err := uuid.Parse(r.URL.Query().Get("deviceId"))
	if err != nil {
		return
	}
	record := h.deviceSeen
	if record == nil {
		if h.Write == nil {
			return
		}
		record = func(ctx context.Context, deviceID, outletID string, v ota.ReportedVersion, sent bool) error {
			_, err := h.Write.TouchPOSDevice(ctx, deviceID, outletID, v, sent)
			return err
		}
	}
	v, sent := ota.ReportedFromQuery(r.URL.Query())
	if !h.seen.allow(id.String()+"|"+outletID, reportedKey(v), time.Now()) {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), deviceSeenTimeout)
	defer cancel()
	if err := record(ctx, id.String(), outletID, v, sent); err != nil {
		slog.Warn("pos_device_seen_failed", "err", err, "device", id.String(), "outlet", outletID)
	}
}

// reportedKey is the version part of the throttle comparison: "" when nothing valid was reported.
func reportedKey(v ota.ReportedVersion) string {
	var app, code string
	if v.AppVersion != nil {
		app = *v.AppVersion
	}
	if v.NativeVersionCode != nil {
		code = strconv.Itoa(*v.NativeVersionCode)
	}
	if app == "" && code == "" {
		return ""
	}
	return app + "/" + code
}
