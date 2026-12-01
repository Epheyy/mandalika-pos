package read

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/api"
)

// goLiveMovementCap bounds the movement count: the check only needs to know "none" or "some".
const goLiveMovementCap = 1000

// GoLiveCheck is what an outlet already has before its go-live opname: stock movements (counted up
// to goLiveMovementCap), ERP documents not yet delivered, and its non-cancelled go-live count. It
// only informs the screen; it never blocks the count.
func (r *Repo) GoLiveCheck(ctx context.Context, outletID string) (api.GoLiveCheck, error) {
	var out api.GoLiveCheck
	if err := r.Pool.QueryRow(ctx,
		`SELECT count(*) FROM (SELECT 1 FROM stock_movements WHERE location_type='outlet' AND location_id=$1 LIMIT $2) c`,
		outletID, goLiveMovementCap).Scan(&out.MovementCount); err != nil {
		return out, fmt.Errorf("go-live movements: %w", err)
	}
	out.MovementsCapped = out.MovementCount >= goLiveMovementCap
	if err := r.Pool.QueryRow(ctx,
		`SELECT count(*) FROM erp_outbox WHERE location_type='outlet' AND location_id=$1 AND status IN ('pending','held','sending','dead')`,
		outletID).Scan(&out.UndeliveredErpCount); err != nil {
		return out, fmt.Errorf("go-live erp documents: %w", err)
	}
	var id, status string
	err := r.Pool.QueryRow(ctx,
		`SELECT id::text, status FROM stock_counts WHERE outlet_id=$1 AND type='go_live' AND status<>'cancelled'`,
		outletID).Scan(&id, &status)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
	case err != nil:
		return out, fmt.Errorf("go-live count: %w", err)
	default:
		u, perr := uuid.Parse(id)
		if perr != nil {
			return out, perr
		}
		out.GoLiveCountId, out.GoLiveCountStatus = &u, &status
	}
	return out, nil
}
