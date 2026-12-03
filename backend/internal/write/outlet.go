package write

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/oapi-codegen/nullable"
)

type Outlet struct {
	Name     string `json:"name"`
	Code     string `json:"code"`
	Address  string `json:"address"`
	Phone    string `json:"phone"`
	LogoURL  string `json:"logoUrl"`
	IsActive bool   `json:"isActive"`
	// Timezone is one of bizday.Allowed. Empty means "not sent": a new outlet gets the
	// column default (Asia/Jakarta) and an update keeps the current zone.
	Timezone string `json:"timezone"`
	// LeadTimeDays is present-only: absent keeps the stored value, explicit null clears it
	// (company default), a number sets it. An older client that omits it never wipes it.
	LeadTimeDays nullable.Nullable[int] `json:"leadTimeDays"`
}

// leadTimeArgs maps the nullable to the (specified, value) pair the SQL takes.
func (o Outlet) leadTimeArgs() (bool, *int) {
	if !o.LeadTimeDays.IsSpecified() || o.LeadTimeDays.IsNull() {
		return o.LeadTimeDays.IsSpecified(), nil
	}
	v, _ := o.LeadTimeDays.Get()
	return true, &v
}

func (r *Repo) CreateOutlet(ctx context.Context, o Outlet) (string, error) {
	var id string
	_, lead := o.leadTimeArgs()
	err := r.tx(ctx, "outlets", func(t pgx.Tx) error {
		if e := t.QueryRow(ctx,
			`INSERT INTO outlets (name, code, address, phone, logo_url, is_active, timezone, lead_time_days)
			 VALUES ($1,$2,$3,$4,$5,$6,COALESCE(NULLIF($7,''),'Asia/Jakarta'),$8) RETURNING id`,
			o.Name, nullStr(o.Code), nullStr(o.Address), nullStr(o.Phone), nullStr(o.LogoURL), o.IsActive, o.Timezone, lead).
			Scan(&id); e != nil {
			return e
		}
		// Seed a content_versions row so the new outlet has a baseline.
		_, e := t.Exec(ctx,
			`INSERT INTO content_versions (outlet_id) VALUES ($1)
			 ON CONFLICT DO NOTHING`, id)
		return e
	})
	return id, err
}

func (r *Repo) UpdateOutlet(ctx context.Context, id string, o Outlet) error {
	leadSet, lead := o.leadTimeArgs()
	return r.tx(ctx, "outlets", func(t pgx.Tx) error {
		ct, e := t.Exec(ctx,
			`UPDATE outlets SET name=$1, code=$2, address=$3, phone=$4, logo_url=$5, is_active=$6,
			   timezone=COALESCE(NULLIF($7,''),timezone),
			   lead_time_days = CASE WHEN $9::bool THEN $10::int ELSE lead_time_days END,
			   setup_pending = setup_pending AND NOT $6 WHERE id=$8`,
			o.Name, nullStr(o.Code), nullStr(o.Address), nullStr(o.Phone), nullStr(o.LogoURL), o.IsActive, o.Timezone, id, leadSet, lead)
		if e == nil && ct.RowsAffected() == 0 {
			return ErrNotFound
		}
		return e
	})
}
