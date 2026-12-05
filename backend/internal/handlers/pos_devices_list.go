package handlers

import (
	"net/http"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/oapi-codegen/nullable"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/ota"
	"github.com/mandalika/pos-backend/internal/read"
)

const (
	posDeviceActiveWindow = 7 * 24 * time.Hour
	// posDeviceStaleVersion: a tablet that still polls but stopped sending versions (rolled back to
	// a bundle that predates reporting) is shown unreported once its contact outruns its version.
	posDeviceStaleVersion = 15 * time.Minute
	posDevicePlatform     = "android"
)

// ListPOSDevices is GET /pos/devices (manage_settings): each POS tablet with its reported app
// version and update status, inside the caller's outlet scope.
func (h *Handlers) ListPOSDevices(w http.ResponseWriter, r *http.Request) {
	rows, err := h.Repo.POSDevices(r.Context(), scope(r))
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	latest, err := h.Repo.LatestOtaReleases(r.Context(), posDevicePlatform)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, api.PosDeviceListResponse{Data: buildPOSDeviceList(rows, latest, time.Now())})
}

// posDeviceStatusRank orders the list (R6): tablets needing attention first.
var posDeviceStatusRank = map[api.PosDeviceStatus]int{
	api.NeedsApk: 0, api.Behind: 1, api.Unreported: 2, api.UpToDate: 3,
}

// buildPOSDeviceList turns rows into the API list: per-tablet status, the R6 order and the fleet
// summary over active tablets (R4). now is the single clock for the 7-day and 15-minute rules.
func buildPOSDeviceList(rows []read.POSDeviceRow, latest map[int]ota.Release, now time.Time) api.PosDeviceList {
	devices := make([]api.PosDevice, 0, len(rows))
	for _, row := range rows {
		deviceID, err1 := uuid.Parse(row.DeviceID)
		outletID, err2 := uuid.Parse(row.OutletID)
		if err1 != nil || err2 != nil {
			continue
		}
		status, latestVersion := ota.DeviceStatus(ota.ReportedVersion{AppVersion: row.AppVersion, NativeVersionCode: row.NativeVersionCode}, latest)
		// R1: stale overrides needs_apk on purpose (a stale version means the stored code may be stale too).
		if row.LastSeenAt != nil && row.VersionSeenAt != nil && row.LastSeenAt.Sub(*row.VersionSeenAt) > posDeviceStaleVersion {
			status = ota.StatusUnreported
		}
		lastContact := row.RegisteredAt
		if row.LastSeenAt != nil {
			lastContact = *row.LastSeenAt
		}
		devices = append(devices, api.PosDevice{
			DeviceId: deviceID, OutletId: outletID, OutletName: row.OutletName, Code: row.Code,
			AppVersion: nullableOf(row.AppVersion), NativeVersionCode: nullableOf(row.NativeVersionCode),
			LastSeenAt: nullableOf(row.LastSeenAt), VersionSeenAt: nullableOf(row.VersionSeenAt),
			Status: api.PosDeviceStatus(status), LatestVersion: nullableOf(latestVersion),
			Active: !lastContact.Before(now.Add(-posDeviceActiveWindow)), LastUserName: nullableOf(row.LastUserName),
		})
	}
	sort.SliceStable(devices, func(i, j int) bool {
		a, b := devices[i], devices[j]
		if a.Active != b.Active {
			return a.Active
		}
		if ra, rb := posDeviceStatusRank[a.Status], posDeviceStatusRank[b.Status]; ra != rb {
			return ra < rb
		}
		if a.OutletName != b.OutletName {
			return a.OutletName < b.OutletName
		}
		return a.Code < b.Code
	})
	return api.PosDeviceList{Summary: posDeviceSummary(devices, latest), Devices: devices}
}

// posDeviceSummary counts active tablets only. releases lists the newest release code plus every
// release code an active tablet reports, newest code first.
func posDeviceSummary(devices []api.PosDevice, latest map[int]ota.Release) api.PosDeviceSummary {
	s := api.PosDeviceSummary{Releases: []api.PosDeviceRelease{}}
	shown := map[int]bool{}
	top := 0
	for code := range latest {
		top = max(top, code)
	}
	if top > 0 {
		shown[top] = true
	}
	for _, d := range devices {
		if !d.Active {
			continue
		}
		s.ActiveCount++
		if d.Status == api.UpToDate {
			s.UpToDateCount++
		}
		if code, err := d.NativeVersionCode.Get(); err == nil {
			if _, has := latest[code]; has {
				shown[code] = true
			}
		}
	}
	for code := range shown {
		s.Releases = append(s.Releases, api.PosDeviceRelease{NativeVersionCode: code, Version: latest[code].Version})
	}
	sort.Slice(s.Releases, func(i, j int) bool { return s.Releases[i].NativeVersionCode > s.Releases[j].NativeVersionCode })
	return s
}

// nullableOf maps a nil pointer to an explicit JSON null (these response fields are required).
func nullableOf[T any](p *T) nullable.Nullable[T] {
	if p == nil {
		return nullable.NewNullNullable[T]()
	}
	return nullable.NewNullableWithValue(*p)
}
