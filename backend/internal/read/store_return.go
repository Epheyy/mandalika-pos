package read

import (
	"context"
	"fmt"

	"github.com/mandalika/pos-backend/internal/api"
)

// Retur ke Gudang reads. Documents are outlet-scoped like Stok Masuk/Keluar. This file holds the
// single-document read a keyed write answers from, and the summary list.

// storeReturnScopeSQL restricts a Retur alias to what the scope may see. Args: crossAll, outletId.
const storeReturnScopeSQL = `($1::boolean OR d.outlet_id = NULLIF($2,'')::uuid)`

const storeReturnHead = `json_build_object('id',d.id,'number',d.number,'status',d.status,
  'outletId',d.outlet_id,'outletName',o.name,'warehouseId',d.warehouse_id,'warehouseName',w.name,
  'note',d.note,'createdBy',d.created_by,'createdByName',cu.display_name,
  'createdAt',d.created_at,'updatedAt',d.updated_at,'submittedAt',d.submitted_at,
  'decidedBy',d.decided_by,'decidedByName',du.display_name,'decidedAt',d.decided_at,'decisionNote',d.decision_note,
  'sentBy',d.sent_by,'sentAt',d.sent_at,
  'transfer',CASE WHEN t.id IS NULL THEN NULL ELSE json_build_object('id',t.id,'transferNo',t.transfer_no,
       'status',t.status,'suratJalanNo',t.surat_jalan_no,'tandaTerimaNo',t.tanda_terima_no) END,
  'checkedInBy',d.checked_in_by,'checkedInByName',ku.display_name,'checkedInAt',d.checked_in_at,
  'checkInNote',d.check_in_note,'cancelledAt',d.cancelled_at,
  'lineCount',(SELECT count(*) FROM store_return_lines l WHERE l.return_id=d.id)::int,
  'totalQty',COALESCE((SELECT sum(l.qty) FROM store_return_lines l WHERE l.return_id=d.id),0)::int`

// storeReturnDetailExtra adds the lines and the history; the list rows are summaries without them.
const storeReturnDetailExtra = `,
  'lines',COALESCE((SELECT json_agg(json_build_object('id',l.id,'position',l.position,'productId',l.product_id,
       'productName',COALESCE(p.name,'(produk dihapus)'),'variantSize',l.variant_size,
       'sku',(SELECT v.sku FROM product_variants v WHERE v.product_id=l.product_id AND v.size=l.variant_size LIMIT 1),
       'qty',l.qty,'reasonCode',l.reason_code,'note',l.note,
       'goodQty',l.good_qty,'damagedQty',l.damaged_qty,'missingQty',l.missing_qty) ORDER BY l.position)
     FROM store_return_lines l LEFT JOIN products p ON p.id=l.product_id WHERE l.return_id=d.id),'[]'::json),
  'events',COALESCE((SELECT json_agg(json_build_object('id',e.id,'action',e.action,'actorId',e.actor_id,
       'actorName',eu.display_name,'at',e.at,'note',e.note,'data',e.data) ORDER BY e.id)
     FROM inventory_doc_events e LEFT JOIN users eu ON eu.id=e.actor_id
     WHERE e.doc_type='store_return' AND e.doc_id=d.id),'[]'::json)`

const storeReturnObj = storeReturnHead + storeReturnDetailExtra + `)`

const storeReturnFrom = `FROM store_returns d JOIN outlets o ON o.id=d.outlet_id JOIN warehouses w ON w.id=d.warehouse_id
  LEFT JOIN users cu ON cu.id=d.created_by LEFT JOIN users du ON du.id=d.decided_by
  LEFT JOIN users ku ON ku.id=d.checked_in_by LEFT JOIN transfers t ON t.id=d.transfer_id`

// StoreReturnOn reads one Retur (lines, history) through q: the pool, or a transaction that has
// just written it (a keyed write answers from inside its receipt claim). ErrNotFound otherwise.
func StoreReturnOn(ctx context.Context, q RowQuerier, s Scope, id string) (api.StoreReturn, error) {
	sql := `SELECT ` + storeReturnObj + ` ` + storeReturnFrom + ` WHERE d.id::text=$3 AND ` + storeReturnScopeSQL
	return oneJSON[api.StoreReturn](ctx, q, sql, s.CrossAll, s.OutletID, id)
}

// StoreReturnFilter narrows the Retur list; empty fields match everything.
type StoreReturnFilter struct {
	Status, Search string
}

// StoreReturns lists the Retur the scope may see, newest first, as summaries (no lines or history).
func (r *Repo) StoreReturns(ctx context.Context, s Scope, f StoreReturnFilter, page, limit int) ([]api.StoreReturn, int, error) {
	sql := fmt.Sprintf(`SELECT %s), count(*) OVER() %s
	  WHERE %s AND ($3='' OR d.status=$3) AND ($4='' OR d.number ILIKE '%%'||$4||'%%')
	  ORDER BY d.created_at DESC, d.id LIMIT $5 OFFSET $6`,
		storeReturnHead, storeReturnFrom, storeReturnScopeSQL)
	return listJSON[api.StoreReturn](ctx, r.Pool, sql, s.CrossAll, s.OutletID, f.Status, f.Search, limit, off(page, limit))
}

// StoreReturn reads one Retur with every outlet visible; the handler applies the visibility rule.
func (r *Repo) StoreReturn(ctx context.Context, id string) (api.StoreReturn, error) {
	return StoreReturnOn(ctx, r.Pool, Scope{CrossAll: true}, id)
}
