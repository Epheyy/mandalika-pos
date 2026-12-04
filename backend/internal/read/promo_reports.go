package read

import (
	"context"
	"fmt"

	"github.com/mandalika/pos-backend/internal/api"
)

// PromoRewardGrantRow is the read-side projection of promo_reward_grants.
// It mirrors the PromoRewardGrant OpenAPI schema (SP-Promo-3b).
type PromoRewardGrantRow struct {
	ID          string  `json:"id"`
	OrderID     string  `json:"orderId"`
	PromotionID string  `json:"promotionId"`
	ProductID   string  `json:"productId"`
	ProductName string  `json:"productName"`
	VariantSize string  `json:"variantSize"`
	FullPrice   float64 `json:"fullPrice"`
	RewardPrice float64 `json:"rewardPrice"`
	RewardValue float64 `json:"rewardValue"`
	CreatedAt   string  `json:"createdAt"`
}

// RewardGrantsByOrder returns all promo_reward_grants for a given order UUID.
// Used by tests and the reporting layer (SP-Promo-3b-reward).
func (r *Repo) RewardGrantsByOrder(ctx context.Context, orderID string) ([]PromoRewardGrantRow, int, error) {
	return listJSON[PromoRewardGrantRow](ctx, r.Pool,
		`SELECT json_build_object('id',id,'orderId',order_id,'promotionId',promotion_id,
		   'productId',product_id,'productName',product_name,'variantSize',variant_size,
		   'fullPrice',full_price,'rewardPrice',reward_price,'rewardValue',reward_value,
		   'createdAt',created_at) FROM promo_reward_grants WHERE order_id=$1`, orderID)
}

// GrantReportFilters holds the fixed $1..$6 filter params for the
// promo-reward-grant report. All fields are optional ("" = no filter).
// DateFrom/DateTo are business days (orders.business_date of the granting sale).
// PromotionType is a promotions.type value (buy_x_get_y, bundle, spin_wheel).
type GrantReportFilters struct {
	DateFrom, DateTo, OutletID, PromotionID, ProductID, PromotionType string
}

// grantNetCTE is the one shared read of the report: grants grouped per order, promotion, product and
// size (gg), the units of those prize lines returned since (ret, limited to gg's orders), and the net
// (units, net_value). A fully refunded or voided order is out through the status filter; a refund of
// part of an order takes only the returned prize units off. Rows older than order_items.reward_promotion_id
// (migration 0115) have no ret match and count gross. $1..$5 are the filters, $6 the promotion type.
const grantNetCTE = `WITH gg AS (
	SELECT g.order_id, g.promotion_id, p.name AS promotion_name, p.type AS promotion_type, g.product_id,
	       MAX(g.product_name) AS product_name, g.variant_size, o.order_number, o.created_at, COUNT(*) AS gross,
	       SUM(g.reward_value) AS value, MAX(g.full_price) AS full_price
	FROM promo_reward_grants g
	JOIN orders o     ON o.id = g.order_id AND o.status IN ('completed','partially_refunded')
	JOIN promotions p ON p.id = g.promotion_id
	WHERE ($1 = '' OR o.business_date >= $1::date)
	  AND ($2 = '' OR o.business_date <= $2::date)
	  AND ($3 = '' OR o.outlet_id::text = $3)
	  AND ($4 = '' OR g.promotion_id::text = $4)
	  AND ($5 = '' OR g.product_id::text = $5)
	  AND ($6 = '' OR p.type = $6)
	GROUP BY g.order_id, g.promotion_id, p.name, p.type, g.product_id, g.variant_size, o.order_number, o.created_at),
ret AS (
	SELECT oi.order_id, oi.reward_promotion_id, oi.product_id, oi.variant_size, SUM(ri.quantity) AS returned
	FROM order_refund_items ri JOIN order_items oi ON oi.id = ri.order_item_id
	WHERE oi.reward_promotion_id IS NOT NULL AND oi.order_id IN (SELECT order_id FROM gg)
	GROUP BY 1,2,3,4),
net AS (
	SELECT gg.*, gg.gross - LEAST(gg.gross, COALESCE(ret.returned,0)) AS units,
	       round(gg.value * (gg.gross - LEAST(gg.gross, COALESCE(ret.returned,0))) / gg.gross, 2) AS net_value
	FROM gg LEFT JOIN ret ON ret.order_id = gg.order_id AND ret.reward_promotion_id = gg.promotion_id
	                     AND ret.product_id = gg.product_id AND ret.variant_size = gg.variant_size) `

// grantReportQuery reads the net view once and builds the whole report from it: the totals, both
// breakdowns, the group count and the page ($7 limit, $8 offset). One pass instead of one query per
// part: each part used to re-scan the orders, which is the cost of this report on a year range.
const grantReportQuery = grantNetCTE + `,
live AS (SELECT * FROM net WHERE units > 0)
SELECT json_build_object(
  'totalValue', COALESCE((SELECT SUM(net_value) FROM live), 0),
  'totalItems', COALESCE((SELECT SUM(units) FROM live), 0),
  'totalOrders', (SELECT COUNT(DISTINCT order_id) FROM live),
  'total', (SELECT COUNT(*) FROM live),
  'byPromotion', COALESCE((SELECT json_agg(json_build_object('promotionId',promotion_id,'promotionName',promotion_name,
        'promotionType',promotion_type,'value',v,'items',n) ORDER BY v DESC)
      FROM (SELECT promotion_id, promotion_name, promotion_type, SUM(net_value) AS v, SUM(units) AS n
            FROM live GROUP BY 1,2,3) t), '[]'::json),
  -- Per product mixes promo types, so it carries none.
  'byProduct', COALESCE((SELECT json_agg(json_build_object('productId',product_id,'productName',product_name,
        'variantSize',variant_size,'value',v,'items',n) ORDER BY v DESC)
      FROM (SELECT product_id, product_name, variant_size, SUM(net_value) AS v, SUM(units) AS n
            FROM live GROUP BY 1,2,3) t), '[]'::json),
  'rows', COALESCE((SELECT json_agg(r ORDER BY created_at DESC, order_id, promotion_id, product_id, variant_size)
      FROM (SELECT json_build_object('orderId',order_id,'orderNumber',order_number,
              'promotionId',promotion_id,'promotionName',promotion_name,'promotionType',promotion_type,
              'productId',product_id,'productName',product_name,'variantSize',variant_size,
              'quantity',units,'fullPrice',full_price,'valueGivenAway',net_value,'createdAt',created_at) AS r,
              created_at, order_id, promotion_id, product_id, variant_size
            FROM live ORDER BY created_at DESC, order_id, promotion_id, product_id, variant_size
            LIMIT $7 OFFSET $8) t), '[]'::json))`

// PromoRewardGrantReport returns a grouped, paginated view of promo reward
// grants for completed and partially refunded orders, net of the prize units
// returned since, plus a summary (totals + by-promotion and by-product
// breakdowns aggregated over the full filtered set). It returns
// (summary, page of groups, total group count, error).
//
// Day bounds are business days: the granting sale's orders.business_date, so a giveaway
// lands on the same day as its sale in every report (A28).
func (r *Repo) PromoRewardGrantReport(ctx context.Context, f GrantReportFilters, page, limit int) (api.PromoGrantSummary, []api.PromoRewardGrantGroup, int, error) {
	var sum api.PromoGrantSummary
	args := []any{f.DateFrom, f.DateTo, f.OutletID, f.PromotionID, f.ProductID, f.PromotionType, limit, off(page, limit)}

	// net_value is numeric → float64 (the OpenAPI field is format: double too, so no narrowing).
	var doc struct {
		TotalValue  float64                     `json:"totalValue"`
		TotalItems  int                         `json:"totalItems"`
		TotalOrders int                         `json:"totalOrders"`
		Total       int                         `json:"total"`
		ByPromotion []api.PromoGrantBreakdown   `json:"byPromotion"`
		ByProduct   []api.PromoGrantBreakdown   `json:"byProduct"`
		Rows        []api.PromoRewardGrantGroup `json:"rows"`
	}
	if err := r.Pool.QueryRow(ctx, grantReportQuery, args...).Scan(&doc); err != nil {
		return sum, nil, 0, fmt.Errorf("promo reward grant report: %w", err)
	}
	sum.TotalValue = &doc.TotalValue
	sum.TotalItems = &doc.TotalItems
	sum.TotalOrders = &doc.TotalOrders
	sum.ByPromotion = &doc.ByPromotion
	sum.ByProduct = &doc.ByProduct
	return sum, doc.Rows, doc.Total, nil
}

// CodeReportFilters bounds the DiscountCodeReport query.
type CodeReportFilters struct{ DateFrom, DateTo, OutletID string }

// DiscountCodeReport attributes discount VALUE per code from the unnested
// orders.discount_breakdown components whose label matches a real
// discount_codes.code — NOT orders.discount_amount. Completed orders only.
// Day bounds are business days (orders.business_date). Status is derived in SQL.
// discount_breakdown may be SQL NULL or a jsonb null scalar (legacy writes); only arrays are expanded.
// usage_limit NULL or 0 means UNLIMITED, matching service/promo_validate.go (only > 0 is enforced):
// such codes are never 'kuota habis' and report remaining NULL.
func (r *Repo) DiscountCodeReport(ctx context.Context, f CodeReportFilters, page, limit int) (api.DiscountCodeReportSummary, []api.DiscountCodeReportRow, int, error) {
	var sum api.DiscountCodeReportSummary
	where := `FROM orders o
		CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.discount_breakdown) = 'array' THEN o.discount_breakdown ELSE '[]'::jsonb END) b
		JOIN discount_codes dc ON dc.code = (b->>'label')
		LEFT JOIN promotions p ON p.id = dc.promotion_id
		WHERE o.status IN ('completed','partially_refunded')
		  AND ($3 = '' OR o.outlet_id::text = $3)
		  AND ($1 = '' OR o.business_date >= $1::date)
		  AND ($2 = '' OR o.business_date <= $2::date)`
	args := []any{f.DateFrom, f.DateTo, f.OutletID}

	// Summary over the full filtered set. Fields are pointers, so scan into
	// locals then take addresses. Value is numeric → scan into float64
	// (the field is format: double too, so no narrowing).
	var tr, dc int
	var tv float64
	if err := r.Pool.QueryRow(ctx,
		`SELECT COUNT(DISTINCT o.id), COALESCE(SUM((b->>'amount')::numeric),0), COUNT(DISTINCT b->>'label') `+where, args...,
	).Scan(&tr, &tv, &dc); err != nil {
		return sum, nil, 0, err
	}
	trv, dcv := tr, dc
	sum.TotalRedemptions = &trv
	sum.TotalValue = &tv
	sum.DistinctCodes = &dcv

	// Total group count (grouped subquery mirrors the page's GROUP BY).
	var total int
	if err := r.Pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM (SELECT 1 `+where+` GROUP BY dc.id, b->>'label') t`, args...,
	).Scan(&total); err != nil {
		return sum, nil, 0, err
	}

	// Per-code page. $4=limit, $5=offset.
	rows, _, err := listJSON[api.DiscountCodeReportRow](ctx, r.Pool,
		`SELECT json_build_object(
		   'code', b->>'label',
		   'promotionName', p.name,
		   'redemptions', COUNT(DISTINCT o.id),
		   'valueGiven', SUM((b->>'amount')::numeric),
		   'usageLimit', dc.usage_limit,
		   'usageCount', dc.usage_count,
		   'remaining', CASE WHEN dc.usage_limit > 0 THEN dc.usage_limit - dc.usage_count END,
		   'status', CASE
		     WHEN NOT dc.is_active THEN 'nonaktif'
		     WHEN dc.end_date IS NOT NULL AND dc.end_date < (now() AT TIME ZONE 'Asia/Jakarta')::date THEN 'kedaluwarsa'
		     WHEN dc.usage_limit > 0 AND dc.usage_count >= dc.usage_limit THEN 'kuota habis'
		     ELSE 'aktif' END) `+where+`
		 GROUP BY dc.id, b->>'label', p.name, dc.usage_limit, dc.usage_count, dc.is_active, dc.end_date
		 ORDER BY SUM((b->>'amount')::numeric) DESC, dc.id LIMIT $4 OFFSET $5`,
		append(args, limit, off(page, limit))...)
	if err != nil {
		return sum, nil, 0, err
	}
	return sum, rows, total, nil
}
