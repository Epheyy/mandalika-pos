package read

import (
	"context"
	"fmt"

	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/api"
)

// countedPredicate is the one rule of "this item counted its variant": its count (c) is completed with
// a completion time, and the item (i) has an actual quantity. Screen A (LastCounted) and the dead-stock
// list's lastCountedAt (StockHealth) both use it, so the two always read the same.
const countedPredicate = `c.status = 'completed' AND c.completed_at IS NOT NULL AND i.actual_qty IS NOT NULL`

// LastCounted returns, per variant of the outlet, the completion time of the newest completed stock
// count (regular or go-live) that actually counted it. Items left uncounted (actual_qty NULL) and
// counts that are not completed do not count; a variant never counted is absent.
func (r *Repo) LastCounted(ctx context.Context, outletID string) ([]api.LastCountedRow, error) {
	rows, err := r.Pool.Query(ctx, `
		SELECT i.product_id, i.variant_size, max(c.completed_at)
		FROM stock_count_items i JOIN stock_counts c ON c.id = i.stock_count_id
		WHERE c.outlet_id = $1 AND `+countedPredicate+`
		GROUP BY i.product_id, i.variant_size
		ORDER BY i.product_id, i.variant_size`, outletID)
	if err != nil {
		return nil, fmt.Errorf("last counted: %w", err)
	}
	defer rows.Close()
	out := []api.LastCountedRow{}
	for rows.Next() {
		var row api.LastCountedRow
		var pid uuid.UUID
		if err := rows.Scan(&pid, &row.VariantSize, &row.LastCountedAt); err != nil {
			return nil, fmt.Errorf("last counted scan: %w", err)
		}
		row.ProductId = pid
		out = append(out, row)
	}
	return out, rows.Err()
}
