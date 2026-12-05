package write

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/poslayout"
	"github.com/mandalika/pos-backend/internal/receipttpl"
)

// Twin of receipt_templates.go (write side): same semantics for pos_layouts / pos_layout_id.
// A divergence from the twin's behaviour is a defect.

// PosLayoutIn is a layout as the Backoffice sends it. IsDefault is read on create only.
type PosLayoutIn struct {
	Name      string
	Config    api.PosLayoutConfig
	IsDefault bool
}

// PosLayoutConflict is a 409: a refusal whose Indonesian message the Backoffice shows verbatim.
type PosLayoutConflict struct{ Msg string }

func (e *PosLayoutConflict) Error() string { return e.Msg }

const (
	msgLayoutStale     = "Tata letak ini sudah diubah di tempat lain. Muat ulang lalu ulangi."
	msgLayoutNameDup   = "Nama tata letak sudah dipakai."
	msgLayoutDefault   = "Tata letak Standar sudah ada."
	msgLayoutLimit     = "Maksimal 50 tata letak."
	msgLayoutDelStandr = "Tata letak Standar tidak bisa dihapus."

	layoutsResource = "pos_layouts"
	layoutsLockKey  = 7260952302 // pg_advisory_xact_lock key: serialises POS layout writes
	idxLayoutName   = "pos_layouts_name_uq"
	idxLayoutDef    = "pos_layouts_default_uq"
)

// layoutConflict turns a unique violation of the two layout indexes into a 409.
func layoutConflict(err error) error {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == pgUniqueViolation {
		switch pg.ConstraintName {
		case idxLayoutName:
			return &PosLayoutConflict{Msg: msgLayoutNameDup}
		case idxLayoutDef:
			return &PosLayoutConflict{Msg: msgLayoutDefault}
		}
	}
	return err
}

// runLayoutTx runs fn in a transaction and then bumps the content version of the outlets fn returns,
// so only tablets whose resolved layout changed pull again.
func (r *Repo) runLayoutTx(ctx context.Context, fn func(pgx.Tx) ([]string, error)) error {
	t, err := r.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer t.Rollback(ctx)
	if _, err := t.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, layoutsLockKey); err != nil {
		return err
	}
	outlets, err := fn(t)
	if err != nil {
		return layoutConflict(err)
	}
	sort.Strings(outlets)
	if err := bumpVersionOutlets(ctx, t, layoutsResource, outlets); err != nil {
		return fmt.Errorf("bump version: %w", err)
	}
	return t.Commit(ctx)
}

// CreatePosLayout stores a new layout and returns its id. IsDefault is accepted only while no
// default exists (saving Standar); a plain create changes what no outlet shows.
func (r *Repo) CreatePosLayout(ctx context.Context, actor string, in PosLayoutIn) (string, error) {
	if err := poslayout.Validate(in.Name, in.Config); err != nil {
		return "", err
	}
	cfg, err := json.Marshal(in.Config)
	if err != nil {
		return "", err
	}
	var id string
	err = r.runLayoutTx(ctx, func(t pgx.Tx) ([]string, error) {
		var n int
		if err := t.QueryRow(ctx, `SELECT count(*) FROM pos_layouts`).Scan(&n); err != nil {
			return nil, err
		}
		if n >= poslayout.LayoutsMax {
			return nil, &PosLayoutConflict{Msg: msgLayoutLimit}
		}
		if in.IsDefault {
			var exists bool
			if err := t.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pos_layouts WHERE is_default)`).Scan(&exists); err != nil {
				return nil, err
			}
			if exists {
				return nil, &PosLayoutConflict{Msg: msgLayoutDefault}
			}
		}
		if err := t.QueryRow(ctx,
			`INSERT INTO pos_layouts (name, config, is_default, updated_by)
			 VALUES ($1, $2, $3, $4) RETURNING id::text`,
			receipttpl.TrimName(in.Name), cfg, in.IsDefault, nilIfEmpty(actor)).Scan(&id); err != nil {
			return nil, err
		}
		if !in.IsDefault {
			return nil, nil
		}
		// A saved Standar now applies to every outlet that has no assignment.
		return queryIDs(ctx, t, `SELECT id::text FROM outlets WHERE pos_layout_id IS NULL`)
	})
	return id, err
}

// UpdatePosLayout saves a layout. version is the one the editor loaded: a stale one is a 409.
// It never reads in.IsDefault: nothing moves the default.
func (r *Repo) UpdatePosLayout(ctx context.Context, actor, id string, in PosLayoutIn, version int) error {
	if _, err := uuid.Parse(id); err != nil {
		return ErrNotFound
	}
	if err := poslayout.Validate(in.Name, in.Config); err != nil {
		return err
	}
	cfg, err := json.Marshal(in.Config)
	if err != nil {
		return err
	}
	return r.runLayoutTx(ctx, func(t pgx.Tx) ([]string, error) {
		var stored int
		var isDefault bool
		err := t.QueryRow(ctx, `SELECT version, is_default FROM pos_layouts WHERE id=$1 FOR UPDATE`, id).Scan(&stored, &isDefault)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		if err != nil {
			return nil, err
		}
		if stored != version {
			return nil, &PosLayoutConflict{Msg: msgLayoutStale}
		}
		if _, err := t.Exec(ctx,
			`UPDATE pos_layouts SET name=$2, config=$3, version=version+1,
			        updated_at=now(), updated_by=$4 WHERE id=$1`,
			id, receipttpl.TrimName(in.Name), cfg, nilIfEmpty(actor)); err != nil {
			return nil, err
		}
		return queryIDs(ctx, t,
			`SELECT id::text FROM outlets WHERE pos_layout_id=$1 OR ($2 AND pos_layout_id IS NULL)`,
			id, isDefault)
	})
}

// DeletePosLayout removes a layout that is neither the default nor assigned to an outlet.
func (r *Repo) DeletePosLayout(ctx context.Context, id string) error {
	if _, err := uuid.Parse(id); err != nil {
		return ErrNotFound
	}
	return r.runLayoutTx(ctx, func(t pgx.Tx) ([]string, error) {
		var isDefault bool
		err := t.QueryRow(ctx, `SELECT is_default FROM pos_layouts WHERE id=$1 FOR UPDATE`, id).Scan(&isDefault)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		if err != nil {
			return nil, err
		}
		if isDefault {
			return nil, &PosLayoutConflict{Msg: msgLayoutDelStandr}
		}
		var used int
		if err := t.QueryRow(ctx, `SELECT count(*) FROM outlets WHERE pos_layout_id=$1`, id).Scan(&used); err != nil {
			return nil, err
		}
		if used > 0 {
			return nil, &PosLayoutConflict{Msg: fmt.Sprintf("Tata letak masih dipakai di %d outlet. Pindahkan outletnya dulu.", used)}
		}
		_, err = t.Exec(ctx, `DELETE FROM pos_layouts WHERE id=$1`, id)
		return nil, err
	})
}

// AssignPosLayout moves outlets onto a layout. With an id, the listed outlets move to it and outlets
// that were on it but are not listed go back to the default. With nil, or the default's own id, the
// listed outlets go back to the default; no other outlet is touched.
func (r *Repo) AssignPosLayout(ctx context.Context, layoutID *string, outletIDs []string) error {
	for _, o := range outletIDs {
		if _, err := uuid.Parse(o); err != nil {
			return ErrNotFound
		}
	}
	if layoutID != nil {
		if _, err := uuid.Parse(*layoutID); err != nil {
			return ErrNotFound
		}
	}
	return r.runLayoutTx(ctx, func(t pgx.Tx) ([]string, error) {
		var target *string
		if layoutID != nil {
			var isDefault bool
			err := t.QueryRow(ctx, `SELECT is_default FROM pos_layouts WHERE id=$1 FOR SHARE`, *layoutID).Scan(&isDefault)
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, ErrNotFound
			}
			if err != nil {
				return nil, err
			}
			if !isDefault {
				target = layoutID
			}
		}
		if len(outletIDs) > 0 {
			var found int
			if err := t.QueryRow(ctx, `SELECT count(*) FROM outlets WHERE id = ANY($1::uuid[])`, outletIDs).Scan(&found); err != nil {
				return nil, err
			}
			if found != len(distinctIDs(outletIDs)) {
				return nil, ErrNotFound
			}
		}
		if target == nil {
			return queryIDs(ctx, t,
				`UPDATE outlets SET pos_layout_id=NULL
				  WHERE id = ANY($1::uuid[]) AND pos_layout_id IS NOT NULL RETURNING id::text`, outletIDs)
		}
		moved, err := queryIDs(ctx, t,
			`UPDATE outlets SET pos_layout_id=$1
			  WHERE id = ANY($2::uuid[]) AND pos_layout_id IS DISTINCT FROM $1::uuid RETURNING id::text`, *target, outletIDs)
		if err != nil {
			return nil, err
		}
		dropped, err := queryIDs(ctx, t,
			`UPDATE outlets SET pos_layout_id=NULL
			  WHERE pos_layout_id=$1 AND NOT (id = ANY($2::uuid[])) RETURNING id::text`, *target, outletIDs)
		if err != nil {
			return nil, err
		}
		return append(moved, dropped...), nil
	})
}
