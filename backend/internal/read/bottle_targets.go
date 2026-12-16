package read

import (
	"context"
	"fmt"
	"time"

	"github.com/mandalika/pos-backend/internal/api"
)

// BottleTargets reads one month's targets for every ACTIVE outlet by name, whatever the caller's
// header says (the editor shows them all), plus inactive outlets that have a stored target for the
// month, a non-cancelled sale in it, or a refund dated in it on a sale of theirs (the report lists those too). version 0 = no row; onPos = the
// outlet's first non-cancelled sale is on or before the month's last day (the same indexed lookup as
// the report's startDate); inactive is set only for an inactive outlet. month is the first day.
func (r *Repo) BottleTargets(ctx context.Context, month time.Time) (api.BottleTargetMonth, error) {
	first := time.Date(month.Year(), month.Month(), 1, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
	sql := fmt.Sprintf(`
SELECT json_build_object(
  'month', to_char($1::date, 'YYYY-MM'),
  'outlets', COALESCE(json_agg(json_build_object(
      'outletId', ou.id, 'outletName', ou.name,
      'onPos', COALESCE(%s <= to_char($1::date + interval '1 month - 1 day', 'YYYY-MM-DD'), false),
      'inactive', CASE WHEN NOT ou.is_active THEN true END,
      'target', CASE WHEN t.outlet_id IS NOT NULL THEN json_build_object(
          'monThu', t.mon_thu, 'friday', t.friday, 'saturday', t.saturday, 'sunday', t.sunday, 'overrides', t.overrides) END,
      'version', COALESCE(t.version, 0),
      'updatedAt', t.updated_at,
      'updatedByName', u.display_name
    ) ORDER BY ou.name, ou.id), '[]'::json))
FROM outlets ou
LEFT JOIN outlet_bottle_targets t ON t.outlet_id = ou.id AND t.month = $1::date
LEFT JOIN users u ON u.id = t.updated_by
WHERE ou.is_active OR t.outlet_id IS NOT NULL
   OR ou.id IN (SELECT o.outlet_id FROM orders o WHERE o.status <> 'cancelled'
                AND o.business_date >= $1::date AND o.business_date < $1::date + interval '1 month')
   OR ou.id IN (SELECT o.outlet_id FROM order_refunds r JOIN orders o ON o.id = r.order_id
                WHERE o.status <> 'cancelled'
                AND r.refund_business_date >= $1::date AND r.refund_business_date < $1::date + interval '1 month')`, firstSaleDate("ou"))
	v, err := oneJSON[api.BottleTargetMonth](ctx, r.Pool, sql, first)
	if err != nil {
		return v, fmt.Errorf("bottle targets: %w", err)
	}
	if v.Outlets == nil {
		v.Outlets = []api.BottleTargetRow{}
	}
	for i := range v.Outlets {
		if t := v.Outlets[i].Target; t != nil && t.Overrides == nil {
			t.Overrides = map[string]int{}
		}
	}
	return v, nil
}

// BottleSizes lists every size label found on a variant or in bottle_sizes: variantCount (all
// variants, whatever their state), the setting when there is one, unset sizes first, then by size.
// Sizes that only exist on sale lines are left out (that needs an order_items scan); the report's
// unclassifiedSizes already shows them.
func (r *Repo) BottleSizes(ctx context.Context) ([]api.BottleSize, error) {
	v, err := oneJSON[[]api.BottleSize](ctx, r.Pool, `
SELECT COALESCE(json_agg(json_build_object('size', x.size, 'variantCount', x.cnt, 'countsAsBottle', x.counts)
                         ORDER BY (x.counts IS NOT NULL), x.size COLLATE "C"), '[]'::json)
FROM (SELECT COALESCE(v.size, bs.size) AS size, COALESCE(v.cnt, 0) AS cnt, bs.counts_as_bottle AS counts
      FROM (SELECT size, count(*) AS cnt FROM product_variants GROUP BY size) v
      FULL OUTER JOIN bottle_sizes bs ON bs.size = v.size) x`)
	if err != nil {
		return nil, fmt.Errorf("bottle sizes: %w", err)
	}
	if v == nil {
		v = []api.BottleSize{}
	}
	return v, nil
}
