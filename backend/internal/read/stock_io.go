package read

import (
	"context"
	"fmt"

	"github.com/mandalika/pos-backend/internal/api"
)

// Stok Masuk/Keluar reads. Documents are outlet-scoped. liveQty is a read-only join of the outlet
// stock row (listed in the stock guard as a non-writer).

// stockIOScopeSQL restricts a document alias to what the scope may see. Args: crossAll, outletId.
const stockIOScopeSQL = `($1::boolean OR d.outlet_id = NULLIF($2,'')::uuid)`

// stockIOLedgerKindSQL is the ledger kind a line posts as: the same table as write.StockIOKind
// (the http_flow subtest pins the two against each other).
const stockIOLedgerKindSQL = `CASE WHEN l.direction='in' AND l.reason_code IN ('factory_delivery','warranty') THEN 'receipt'
  WHEN l.direction='in' OR l.reason_code='data_entry' THEN 'adjust' ELSE 'write_off' END`

const stockIODocObj = `json_build_object('id',d.id,'number',d.number,'status',d.status,
  'outletId',d.outlet_id,'outletName',o.name,'note',d.note,
  'transactionDate',d.transaction_date::text,'backdated',d.backdated,
  'lines',COALESCE((SELECT json_agg(json_build_object('id',l.id,'position',l.position,'productId',l.product_id,
       'productName',p.name,'variantSize',l.variant_size,
       'sku',(SELECT v.sku FROM product_variants v WHERE v.product_id=l.product_id AND v.size=l.variant_size LIMIT 1),
       'direction',l.direction,'qty',l.qty,'reasonCode',l.reason_code,'note',l.note,
       'ledgerKind',` + stockIOLedgerKindSQL + `,
       'liveQty',COALESCE((SELECT s.stock FROM outlet_variant_stock s WHERE s.outlet_id=d.outlet_id AND s.product_id=l.product_id AND s.variant_size=l.variant_size),0))
       ORDER BY l.position)
     FROM stock_io_lines l LEFT JOIN products p ON p.id=l.product_id WHERE l.document_id=d.id),'[]'::json),
  'inQty',COALESCE((SELECT sum(l.qty) FROM stock_io_lines l WHERE l.document_id=d.id AND l.direction='in'),0)::int,
  'outQty',COALESCE((SELECT sum(l.qty) FROM stock_io_lines l WHERE l.document_id=d.id AND l.direction='out'),0)::int,
  'createdBy',d.created_by,'createdByName',cu.display_name,'createdAt',d.created_at,'updatedAt',d.updated_at,
  'submittedBy',d.submitted_by,'submittedByName',su.display_name,'submittedAt',d.submitted_at,
  'decidedBy',d.decided_by,'decidedByName',du.display_name,'decidedAt',d.decided_at,'decisionNote',d.decision_note,
  'postedAt',d.posted_at,'cancelledAt',d.cancelled_at,
  'events',COALESCE((SELECT json_agg(json_build_object('id',e.id,'action',e.action,'actorId',e.actor_id,
       'actorName',eu.display_name,'at',e.at,'note',e.note,'data',e.data) ORDER BY e.id)
     FROM inventory_doc_events e LEFT JOIN users eu ON eu.id=e.actor_id
     WHERE e.doc_type='stock_io' AND e.doc_id=d.id),'[]'::json))`

const stockIOSummaryObj = `json_build_object('id',d.id,'number',d.number,'status',d.status,
  'outletId',d.outlet_id,'outletName',o.name,
  'transactionDate',d.transaction_date::text,'backdated',d.backdated,
  'lineCount',(SELECT count(*) FROM stock_io_lines l WHERE l.document_id=d.id)::int,
  'inQty',COALESCE((SELECT sum(l.qty) FROM stock_io_lines l WHERE l.document_id=d.id AND l.direction='in'),0)::int,
  'outQty',COALESCE((SELECT sum(l.qty) FROM stock_io_lines l WHERE l.document_id=d.id AND l.direction='out'),0)::int,
  'createdByName',cu.display_name,'createdAt',d.created_at,'submittedAt',d.submitted_at,'postedAt',d.posted_at)`

const stockIOFrom = `FROM stock_io_documents d LEFT JOIN outlets o ON o.id=d.outlet_id
  LEFT JOIN users cu ON cu.id=d.created_by LEFT JOIN users su ON su.id=d.submitted_by
  LEFT JOIN users du ON du.id=d.decided_by`

// StockIOFilter narrows the list; an empty Status matches every status.
type StockIOFilter struct{ Status string }

// StockIODocumentOn reads one document (lines, live quantities, history) through q: the pool, or a
// transaction that has just written it (a keyed write answers from inside its receipt claim).
func StockIODocumentOn(ctx context.Context, q RowQuerier, s Scope, id string) (api.StockIoDocument, error) {
	sql := fmt.Sprintf(`SELECT %s %s WHERE d.id::text=$3 AND %s`, stockIODocObj, stockIOFrom, stockIOScopeSQL)
	return oneJSON[api.StockIoDocument](ctx, q, sql, s.CrossAll, s.OutletID, id)
}

func (r *Repo) StockIODocument(ctx context.Context, s Scope, id string) (api.StockIoDocument, error) {
	return StockIODocumentOn(ctx, r.Pool, s, id)
}

// StockIODocuments lists one page of documents, newest first.
func (r *Repo) StockIODocuments(ctx context.Context, s Scope, f StockIOFilter, page, limit int) ([]api.StockIoSummary, int, error) {
	sql := fmt.Sprintf(`SELECT %s, count(*) OVER() %s WHERE %s AND ($3='' OR d.status=$3)
	  ORDER BY d.created_at DESC, d.id LIMIT $4 OFFSET $5`, stockIOSummaryObj, stockIOFrom, stockIOScopeSQL)
	return listJSON[api.StockIoSummary](ctx, r.Pool, sql, s.CrossAll, s.OutletID, f.Status, limit, off(page, limit))
}
