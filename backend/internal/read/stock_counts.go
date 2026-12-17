package read

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/api"
)

const stockCountObj = `json_build_object('id',sc.id,'name',sc.name,
  'status',sc.status,'type',sc.type,'outletId',sc.outlet_id,'warehouseId',sc.warehouse_id,'plannedDate',sc.planned_date,
  'startedAt',sc.started_at,'completedAt',sc.completed_at,'notes',sc.notes,
  'createdBy',sc.created_by,'createdAt',sc.created_at,
  'submittedBy',sc.submitted_by,'submittedByName',(SELECT u.display_name FROM users u WHERE u.id=sc.submitted_by),'submittedAt',sc.submitted_at,
  'approvedBy',sc.approved_by,'approvedByName',(SELECT u.display_name FROM users u WHERE u.id=sc.approved_by),'approvedAt',sc.approved_at,
  'reasonCode',sc.reason_code,'reasonText',sc.reason_text,'rejectedNote',sc.rejected_note,
  'items',COALESCE((SELECT json_agg(json_build_object(
     'reasonCode',i.reason_code,'reasonText',i.reason_text,
     'productId',i.product_id,'productName',i.product_name,
     'variantSize',i.variant_size,'sku',i.sku,'frozenQty',i.frozen_qty,
     'actualQty',i.actual_qty,'difference',i.difference,
     'baselineQty',i.baseline_qty,'countedAt',i.counted_at,
     'stockBefore',i.stock_before,'stockAfter',i.stock_after))
     FROM stock_count_items i WHERE i.stock_count_id=sc.id),'[]'::json))`

func (r *Repo) StockCounts(ctx context.Context, s Scope, page, limit int) ([]api.StockCount, int, error) {
	where := ""
	args := []any{}
	if !s.CrossAll {
		args = append(args, s.OutletID)
		where = "WHERE sc.outlet_id=$1"
	} else if s.NoWarehouseCounts {
		where = "WHERE sc.warehouse_id IS NULL"
	}
	args = append(args, limit, off(page, limit))
	sql := fmt.Sprintf(`SELECT %s, count(*) OVER() AS total FROM stock_counts sc %s
	  ORDER BY sc.created_at DESC, sc.id DESC LIMIT $%d OFFSET $%d`,
		stockCountObj, where, len(args)-1, len(args))
	return listJSON[api.StockCount](ctx, r.Pool, sql, args...)
}

func (r *Repo) StockCount(ctx context.Context, s Scope, id string) (api.StockCount, error) {
	return StockCountOn(ctx, r.Pool, s, id)
}

// StockCountOn reads one stock count through q: the pool, or a transaction that has
// just written it (a keyed completion answers from inside its receipt claim).
func StockCountOn(ctx context.Context, q RowQuerier, s Scope, id string) (api.StockCount, error) {
	cond, args := countVisibleCond(s, []any{id})
	return oneJSON[api.StockCount](ctx, q,
		`SELECT `+stockCountObj+` FROM stock_counts sc WHERE sc.id=$1`+cond, args...)
}

// countVisibleCond is the visibility condition of a single-count read (alias sc, args start with the id).
// Outlet-scoped readers see their outlet's counts plus any warehouse count (no outlet binding; gated by
// permission) unless s.NoWarehouseCounts hides those.
func countVisibleCond(s Scope, args []any) (string, []any) {
	if s.CrossAll {
		if s.NoWarehouseCounts {
			return " AND sc.warehouse_id IS NULL", args
		}
		return "", args
	}
	args = append(args, s.OutletID)
	if s.NoWarehouseCounts {
		return fmt.Sprintf(" AND sc.outlet_id=$%d", len(args)), args
	}
	return fmt.Sprintf(" AND (sc.outlet_id=$%d OR sc.warehouse_id IS NOT NULL)", len(args)), args
}

// CountSheetRow is one line of a count's scanner sheet.
type CountSheetRow struct {
	SKU, Barcode, Product, Size string
	Expected                    int
}

// StockCountSheet returns a count's status and its lines for the CSV export (the count-start
// quantity as expected). The SKU and barcode are the variant's current ones, the keys the
// import resolves scanned codes by. The scope check is the one StockCountOn applies.
func (r *Repo) StockCountSheet(ctx context.Context, s Scope, id string) (string, []CountSheetRow, error) {
	cond, args := countVisibleCond(s, []any{id})
	var status string
	if err := r.Pool.QueryRow(ctx, `SELECT sc.status FROM stock_counts sc WHERE sc.id=$1`+cond, args...).Scan(&status); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", nil, ErrNotFound
		}
		return "", nil, err
	}
	rows, err := r.Pool.Query(ctx, `
		SELECT COALESCE(NULLIF(v.sku,''), i.sku), COALESCE(v.barcode,''), i.product_name, i.variant_size, i.frozen_qty
		  FROM stock_count_items i
		  LEFT JOIN product_variants v ON v.product_id=i.product_id AND v.size=i.variant_size
		 WHERE i.stock_count_id=$1 ORDER BY i.product_name, i.variant_size`, id)
	if err != nil {
		return "", nil, err
	}
	defer rows.Close()
	var out []CountSheetRow
	for rows.Next() {
		var l CountSheetRow
		if err := rows.Scan(&l.SKU, &l.Barcode, &l.Product, &l.Size, &l.Expected); err != nil {
			return "", nil, err
		}
		out = append(out, l)
	}
	return status, out, rows.Err()
}
