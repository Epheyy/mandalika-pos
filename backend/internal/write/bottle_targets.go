package write

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/mandalika/pos-backend/internal/apperr"
)

const maxBottleTarget = 100000

// ErrBottleTargetStale: an item's version is not the stored one. Nothing was stored.
var ErrBottleTargetStale = apperr.New(apperr.Conflict, "Target sudah diubah orang lain. Muat ulang lalu ulangi.")

// BottleTargetInvalid is a refused target value or date; its text names the outlet (422).
type BottleTargetInvalid struct{ msg string }

func (e *BottleTargetInvalid) Error() string { return e.msg }

// IsBottleTargetInvalid reports whether err is a BottleTargetInvalid.
func IsBottleTargetInvalid(err error) bool {
	var e *BottleTargetInvalid
	return errors.As(err, &e)
}

// BottleTargetIn is a target as it arrives from JSON. Day numbers and exception values are pointers to floats so
// that a missing or null value and a fractional number are refused with the 422 text, not read as 0 or rounded.
type BottleTargetIn struct {
	MonThu    *float64            `json:"monThu"`
	Friday    *float64            `json:"friday"`
	Saturday  *float64            `json:"saturday"`
	Sunday    *float64            `json:"sunday"`
	Overrides map[string]*float64 `json:"overrides"`
}

// BottleTargetItem is one outlet of a save: Version is the one the caller read (0 = no row seen) and
// a nil Target clears the row.
type BottleTargetItem struct {
	OutletID string // lower-case canonical uuid
	Version  int
	Target   *BottleTargetIn
}

func wholeTarget(f *float64) (int, bool) {
	if f == nil || *f != math.Trunc(*f) || *f < 0 || *f > maxBottleTarget {
		return 0, false
	}
	return int(*f), true
}

type checkedTarget struct {
	days      [4]int
	overrides map[string]int
}

// checkBottleTarget validates one outlet's target for the month [first, first+1 month).
func checkBottleTarget(name string, first time.Time, in *BottleTargetIn) (checkedTarget, error) {
	badNum := &BottleTargetInvalid{fmt.Sprintf("Target %s harus bilangan bulat 0 sampai 100.000.", name)}
	badDay := &BottleTargetInvalid{fmt.Sprintf("Tanggal pengecualian %s harus di dalam bulan ini.", name)}
	var c checkedTarget
	for i, f := range []*float64{in.MonThu, in.Friday, in.Saturday, in.Sunday} {
		n, ok := wholeTarget(f)
		if !ok {
			return c, badNum
		}
		c.days[i] = n
	}
	if len(in.Overrides) > 31 {
		return c, badDay
	}
	keys := make([]string, 0, len(in.Overrides))
	for k := range in.Overrides {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	c.overrides = make(map[string]int, len(keys))
	next := first.AddDate(0, 1, 0)
	for _, k := range keys {
		d, err := time.Parse("2006-01-02", k)
		if err != nil || d.Before(first) || !d.Before(next) {
			return c, badDay
		}
		n, ok := wholeTarget(in.Overrides[k]) // a JSON null is a nil pointer: refused, never read as 0
		if !ok {
			return c, badNum
		}
		c.overrides[k] = n
	}
	return c, nil
}

// SaveBottleTargets stores one month's targets for several outlets in ONE transaction. It locks the
// affected outlet rows in id order (FOR NO KEY UPDATE, which does not block the foreign-key checks of
// sales), so two first saves of the same row serialise and the second sees the new version and gets
// ErrBottleTargetStale instead of a unique violation. Order of refusals: unknown outlet
// (ErrNotFound), invalid value (BottleTargetInvalid), stale version (ErrBottleTargetStale); nothing
// is written unless all items pass. A nil Target deletes the row (a no-op when it is already gone and
// the version is 0). Does not touch content versions: tablets do not read these tables.
func (r *Repo) SaveBottleTargets(ctx context.Context, userID string, month time.Time, items []BottleTargetItem) error {
	first := time.Date(month.Year(), month.Month(), 1, 0, 0, 0, 0, time.UTC)
	return retryBusy(ctx, func() error {
		return r.noBumpTx(ctx, func(tx pgx.Tx) error { return saveBottleTargets(ctx, tx, userID, first, items) })
	})
}

func saveBottleTargets(ctx context.Context, tx pgx.Tx, userID string, first time.Time, items []BottleTargetItem) error {
	ids := make([]string, len(items))
	for i, it := range items {
		ids[i] = it.OutletID
	}
	rows, err := tx.Query(ctx, `SELECT id::text, name FROM outlets WHERE id::text = ANY($1::text[]) ORDER BY id FOR NO KEY UPDATE`, ids)
	if err != nil {
		return err
	}
	names := map[string]string{}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			rows.Close()
			return err
		}
		names[id] = name
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	if len(names) != len(items) {
		return ErrNotFound
	}
	checked := make([]checkedTarget, len(items))
	for i, it := range items {
		if it.Target == nil {
			continue
		}
		if checked[i], err = checkBottleTarget(names[it.OutletID], first, it.Target); err != nil {
			return err
		}
	}
	stored := map[string]int{}
	vr, err := tx.Query(ctx, `SELECT outlet_id::text, version FROM outlet_bottle_targets WHERE month = $1 AND outlet_id::text = ANY($2::text[])`, first, ids)
	if err != nil {
		return err
	}
	for vr.Next() {
		var id string
		var v int
		if err := vr.Scan(&id, &v); err != nil {
			vr.Close()
			return err
		}
		stored[id] = v
	}
	vr.Close()
	if err := vr.Err(); err != nil {
		return err
	}
	for _, it := range items {
		if stored[it.OutletID] != it.Version { // a missing row reads as 0
			return ErrBottleTargetStale
		}
	}
	for i, it := range items {
		if it.Target == nil {
			if _, err := tx.Exec(ctx, `DELETE FROM outlet_bottle_targets WHERE outlet_id = $1 AND month = $2`, it.OutletID, first); err != nil {
				return err
			}
			continue
		}
		c := checked[i]
		ov, err := json.Marshal(c.overrides)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `
INSERT INTO outlet_bottle_targets (outlet_id, month, mon_thu, friday, saturday, sunday, overrides, version, updated_at, updated_by)
VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 1, now(), $8)
ON CONFLICT (outlet_id, month) DO UPDATE SET
  mon_thu = EXCLUDED.mon_thu, friday = EXCLUDED.friday, saturday = EXCLUDED.saturday, sunday = EXCLUDED.sunday,
  overrides = EXCLUDED.overrides, version = outlet_bottle_targets.version + 1,
  updated_at = now(), updated_by = EXCLUDED.updated_by`,
			it.OutletID, first, c.days[0], c.days[1], c.days[2], c.days[3], string(ov), nullUUID(userID)); err != nil {
			return err
		}
	}
	return nil
}

// SetBottleSize sets whether a size label counts as a bottle. The label must be known: on a variant,
// already in bottle_sizes, or on a sale line (checked last, so the common case never scans
// order_items); otherwise ErrNotFound. The match is exact text.
func (r *Repo) SetBottleSize(ctx context.Context, userID, size string, counts bool) error {
	if strings.TrimSpace(size) == "" {
		return ErrNotFound
	}
	for _, q := range []string{
		`SELECT EXISTS (SELECT 1 FROM product_variants WHERE size = $1)`,
		`SELECT EXISTS (SELECT 1 FROM bottle_sizes WHERE size = $1)`,
		`SELECT EXISTS (SELECT 1 FROM order_items WHERE variant_size = $1)`,
	} {
		var known bool
		if err := r.Pool.QueryRow(ctx, q, size).Scan(&known); err != nil {
			return err
		}
		if known {
			_, err := r.Pool.Exec(ctx, `
INSERT INTO bottle_sizes (size, counts_as_bottle, updated_at, updated_by) VALUES ($1, $2, now(), $3)
ON CONFLICT (size) DO UPDATE SET counts_as_bottle = EXCLUDED.counts_as_bottle, updated_at = now(), updated_by = EXCLUDED.updated_by`,
				size, counts, nullUUID(userID))
			return err
		}
	}
	return ErrNotFound
}
