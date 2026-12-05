package auth

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// nilIfEmpty maps "" to SQL NULL.
func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// RecordLoginEvent inserts one login_events row. Terminal fields are stored only
// for a verified terminal (the table CHECK requires NULLs otherwise); the reason
// is NULL on success.
func (s *Store) RecordLoginEvent(ctx context.Context, ev LoginEvent) error {
	result, reason := "success", any(nil)
	if !ev.Success {
		result, reason = "failure", string(ev.Reason)
	}
	status := ev.TerminalStatus
	if status == "" {
		status = TerminalNone
	}
	var outlet, device, code any
	if status == TerminalVerified {
		outlet, device, code = nilIfEmpty(ev.OutletID), nilIfEmpty(ev.DeviceID), nilIfEmpty(ev.TerminalCode)
	}
	_, err := s.Pool.Exec(ctx,
		`INSERT INTO login_events(result, reason, user_id, user_name, email, app, outlet_id, device_id,
		                          terminal_code, terminal_status, user_agent, ip, app_version, native_version_code)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
		result, reason, nilIfEmpty(ev.UserID), ev.UserName, ev.Email, ev.App, outlet, device, code,
		status, ev.UserAgent, ev.IP, ev.AppVersion, ev.NativeVersionCode)
	if err != nil {
		return fmt.Errorf("record login event: %w", err)
	}
	return nil
}

// VerifyLoginTerminal looks up the (device, outlet) pair in pos_devices and
// returns its code. ok is false for an unregistered pair.
func (s *Store) VerifyLoginTerminal(ctx context.Context, deviceID, outletID string) (code string, ok bool, err error) {
	err = s.Pool.QueryRow(ctx,
		`SELECT code FROM pos_devices WHERE device_id = $1 AND outlet_id = $2`, deviceID, outletID).Scan(&code)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("verify login terminal: %w", err)
	}
	return code, true, nil
}

// PurgeLoginEvents deletes at most limit rows older than login_history_days,
// oldest first, and returns how many it deleted.
func (s *Store) PurgeLoginEvents(ctx context.Context, limit int) (int64, error) {
	ct, err := s.Pool.Exec(ctx,
		`DELETE FROM login_events WHERE id IN (
		   SELECT id FROM login_events
		    WHERE occurred_at < now() - make_interval(days => (SELECT login_history_days FROM app_settings WHERE id = 1))
		    ORDER BY occurred_at LIMIT $1)`, limit)
	if err != nil {
		return 0, fmt.Errorf("purge login events: %w", err)
	}
	return ct.RowsAffected(), nil
}
