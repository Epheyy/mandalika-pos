package read

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/mandalika/pos-backend/internal/api"
)

// firstSaleDate is a scalar subquery: the first non-cancelled business day (YYYY-MM-DD) the outlet
// aliased `outlet` ever sold, NULL when it never sold. Row-comparison form on purpose: only
// idx_orders_outlet_business_date can serve it. The plain "WHERE outlet_id = x ORDER BY business_date
// LIMIT 1" makes Postgres walk idx_orders_business_date and filter by outlet, which for an outlet that
// never sold scans every order. Shared by the report's startDate and the targets' onPos.
func firstSaleDate(outlet string) string {
	return fmt.Sprintf(`(SELECT CASE WHEN x.outlet_id = %[1]s.id THEN to_char(x.business_date, 'YYYY-MM-DD') END
      FROM (SELECT f.outlet_id, f.business_date FROM orders f
            WHERE (f.outlet_id, f.business_date) >= (%[1]s.id, date '-infinity') AND f.status <> 'cancelled'
            ORDER BY f.outlet_id, f.business_date LIMIT 1) x)`, outlet)
}

// WeeklyAchievement reads the Pencapaian Mingguan figures of one month (month = its first day).
// all selects every outlet; otherwise only outletIDs (the caller's set, possibly empty).
//
// Per outlet and business day, bottles = units sold minus units refunded, counting only size labels
// whose bottle_sizes row says counts_as_bottle. A sale counts on orders.business_date (completed,
// partially_refunded and refunded; cancelled never); a refund counts on its own
// refund_business_date, charged to the SALE's outlet (o.outlet_id, never r.outlet_id: on a
// cross-outlet return r.outlet_id is the returning outlet). A free reward line (reward_promotion_id
// set and subtotal 0) never counts, sold or refunded; a discounted reward line does. A bundle needs
// no rule of its own: its atomizer and vial sizes are not bottles. Only days with a movement appear.
//
// Outlets: the active ones in scope plus inactive ones with bottles in the month, by name. startDate
// is the outlet's first non-cancelled business day ever, today is business_date_at(outlet, now())
// and todayClosed means a closed shift dated today exists and no open one does.
// unclassifiedSizes lists labels with no bottle_sizes row that sit on an active variant of an active, sellable
// product or on a sale line of the month in scope.
func (r *Repo) WeeklyAchievement(ctx context.Context, all bool, outletIDs []string, month time.Time) (api.WeeklyAchievementReport, error) {
	from := time.Date(month.Year(), month.Month(), 1, 0, 0, 0, 0, time.UTC)
	ids := make([]string, len(outletIDs))
	for i, id := range outletIDs {
		ids[i] = strings.ToLower(id)
	}
	const counted = `o.status IN ('completed','partially_refunded','refunded')`
	const notFree = `NOT (it.reward_promotion_id IS NOT NULL AND it.subtotal = 0)` // refunds only: sold applies it on lines
	sql := fmt.Sprintf(`
WITH sc AS (
  SELECT ou.id, ou.name, ou.is_active, business_date_at(ou.id, now()) AS today
  FROM outlets ou
  WHERE $1::boolean OR ou.id::text = ANY($2::text[])
),
lines AS (
  -- The month's sale lines, scanned once: sold and the unclassified-size list both come from here.
  SELECT o.outlet_id, o.business_date AS day, it.variant_size AS size,
         (it.reward_promotion_id IS NOT NULL AND it.subtotal = 0) AS is_free, SUM(it.quantity) AS n
  FROM orders o
  JOIN order_items it ON it.order_id = o.id
  WHERE o.outlet_id IN (SELECT id FROM sc)
    AND o.business_date >= $3::date AND o.business_date < $4::date
    AND %[1]s
  GROUP BY 1, 2, 3, 4
),
sold AS (
  SELECT l.outlet_id, l.day, SUM(l.n) AS n
  FROM lines l JOIN bottle_sizes bs ON bs.size = l.size AND bs.counts_as_bottle
  WHERE NOT l.is_free
  GROUP BY 1, 2
),
ret AS (
  SELECT o.outlet_id, r.refund_business_date AS day, SUM(ri.quantity) AS n
  FROM order_refunds r
  JOIN orders o ON o.id = r.order_id
  JOIN order_refund_items ri ON ri.refund_id = r.id
  JOIN order_items it ON it.id = ri.order_item_id
  JOIN bottle_sizes bs ON bs.size = it.variant_size AND bs.counts_as_bottle
  WHERE o.outlet_id IN (SELECT id FROM sc)
    AND r.refund_business_date >= $3::date AND r.refund_business_date < $4::date
    AND %[1]s AND %[2]s
  GROUP BY 1, 2
),
net AS (
  SELECT COALESCE(s.outlet_id, t.outlet_id) AS outlet_id, COALESCE(s.day, t.day) AS day,
         COALESCE(s.n, 0) - COALESCE(t.n, 0) AS n
  FROM sold s FULL OUTER JOIN ret t ON t.outlet_id = s.outlet_id AND t.day = s.day
),
shown AS (
  SELECT sc.* FROM sc WHERE sc.is_active OR EXISTS (SELECT 1 FROM net WHERE net.outlet_id = sc.id)
)
SELECT json_build_object(
  'month', to_char($3::date, 'YYYY-MM'),
  'outlets', (SELECT COALESCE(json_agg(json_build_object(
      'outletId', sh.id, 'outletName', sh.name,
      'startDate', %[3]s,
      'today', to_char(sh.today, 'YYYY-MM-DD'),
      'todayClosed', EXISTS (SELECT 1 FROM shifts s WHERE s.outlet_id = sh.id AND s.business_date = sh.today AND s.status = 'closed')
                 AND NOT EXISTS (SELECT 1 FROM shifts s WHERE s.outlet_id = sh.id AND s.business_date = sh.today AND s.status = 'open'),
      'target', (SELECT json_build_object('monThu', t.mon_thu, 'friday', t.friday, 'saturday', t.saturday,
                                          'sunday', t.sunday, 'overrides', t.overrides)
                 FROM outlet_bottle_targets t WHERE t.outlet_id = sh.id AND t.month = $3::date),
      'bottles', COALESCE((SELECT json_object_agg(to_char(n.day, 'YYYY-MM-DD'), n.n) FROM net n WHERE n.outlet_id = sh.id), '{}'::json)
    ) ORDER BY sh.name, sh.id), '[]'::json) FROM shown sh),
  'unclassifiedSizes', (SELECT COALESCE(json_agg(x.size), '[]'::json) FROM (
      SELECT v.size FROM product_variants v JOIN products p ON p.id = v.product_id
       WHERE p.sellable AND p.is_active AND v.is_active
      UNION
      SELECT l.size FROM lines l
    ) x(size) WHERE NOT EXISTS (SELECT 1 FROM bottle_sizes bs WHERE bs.size = x.size)))`, counted, notFree, firstSaleDate("sh"))
	// JIT off (jitOffSQL): the planner costs this over the JIT threshold, and compiling cost more than it
	// saved on the 1M-order load copy (all outlets 1.4-1.7 s with JIT, 0.94-1.03 s without).
	raw, err := rawJSONBatch(ctx, r.Pool, jitOffSQL, sql,
		[]any{all, ids, from.Format("2006-01-02"), from.AddDate(0, 1, 0).Format("2006-01-02")})
	var v api.WeeklyAchievementReport
	if err == nil {
		err = json.Unmarshal(raw, &v)
	}
	if err != nil {
		return v, fmt.Errorf("weekly achievement: %w", err)
	}
	if v.Outlets == nil {
		v.Outlets = []api.WeeklyAchievementOutlet{}
	}
	for i := range v.Outlets {
		if v.Outlets[i].Bottles == nil {
			v.Outlets[i].Bottles = map[string]int{}
		}
		if t := v.Outlets[i].Target; t != nil && t.Overrides == nil {
			t.Overrides = map[string]int{}
		}
	}
	if v.UnclassifiedSizes == nil {
		v.UnclassifiedSizes = []string{}
	}
	sort.Strings(v.UnclassifiedSizes)
	return v, nil
}
