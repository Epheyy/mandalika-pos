package read

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// POSDeviceRow is one POS tablet at its most recent outlet, with what it last reported.
type POSDeviceRow struct {
	DeviceID, OutletID, OutletName, Code string
	AppVersion                           *string
	NativeVersionCode                    *int
	LastSeenAt, VersionSeenAt            *time.Time
	RegisteredAt                         time.Time
	LastUserName                         *string
}

// POSDevices lists one row per device. A tablet re-bound to another outlet has several pos_devices
// rows; its newest one (by last contact, else registration) wins across ALL outlets first, and the
// scope filter applies after that, so a manager never sees a tablet that now lives elsewhere.
// last_user_name is the newest verified POS sign-in at that device and outlet.
func (r *Repo) POSDevices(ctx context.Context, sc Scope) ([]POSDeviceRow, error) {
	outlet := uuid.Nil
	if !sc.CrossAll {
		id, err := uuid.Parse(sc.OutletID)
		if err != nil || sc.OutletID == NoOutlet {
			return []POSDeviceRow{}, nil // fail closed
		}
		outlet = id
	}
	rows, err := r.Pool.Query(ctx, `
WITH newest AS (
  SELECT DISTINCT ON (d.device_id) d.device_id, d.outlet_id, d.code, d.app_version, d.native_version_code,
         d.last_seen_at, d.version_seen_at, d.registered_at
    FROM pos_devices d
   ORDER BY d.device_id, COALESCE(d.last_seen_at, d.registered_at) DESC, d.registered_at DESC, d.outlet_id)
SELECT n.device_id::text, n.outlet_id::text, o.name, n.code, n.app_version, n.native_version_code,
       n.last_seen_at, n.version_seen_at, n.registered_at, u.user_name
  FROM newest n
  JOIN outlets o ON o.id = n.outlet_id
  LEFT JOIN LATERAL (
    SELECT NULLIF(l.user_name, '') AS user_name FROM login_events l
     WHERE l.result = 'success' AND l.app = 'pos' AND l.terminal_status = 'verified'
       AND l.device_id = n.device_id AND l.outlet_id = n.outlet_id
     ORDER BY l.occurred_at DESC LIMIT 1) u ON true
 WHERE ($1::bool OR n.outlet_id = $2::uuid)
 ORDER BY o.name, n.code`, sc.CrossAll, outlet)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []POSDeviceRow{}
	for rows.Next() {
		var d POSDeviceRow
		if err := rows.Scan(&d.DeviceID, &d.OutletID, &d.OutletName, &d.Code, &d.AppVersion, &d.NativeVersionCode,
			&d.LastSeenAt, &d.VersionSeenAt, &d.RegisteredAt, &d.LastUserName); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}
