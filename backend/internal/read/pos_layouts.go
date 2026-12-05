package read

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/poslayout"
)

// Twin of receipt_templates.go (read side): same outletIds rule for pos_layouts / pos_layout_id.
const posLayoutCols = `t.id::text, t.name, t.config, t.is_default, t.version, t.updated_at,
	COALESCE((SELECT array_agg(o.id::text ORDER BY o.name, o.id)
	            FROM outlets o
	           WHERE o.pos_layout_id = t.id OR (t.is_default AND o.pos_layout_id IS NULL)), '{}')`

// DecodePosLayoutConfig decodes a stored layout config. A config that is unreadable, JSON null or {},
// or that fails poslayout.Validate (null slices, out-of-range values) yields poslayout.Standar() with a
// warning and ok=false, so a hand-edited row can still be listed and fixed.
func DecodePosLayoutConfig(raw []byte, id string) (cfg api.PosLayoutConfig, ok bool) {
	err := json.Unmarshal(raw, &cfg)
	if err == nil {
		err = poslayout.Validate("x", cfg) // name is a placeholder; only the config is checked
	}
	if err != nil {
		slog.Warn("pos layout listed with Standar config: stored config unreadable", "layout_id", id, "err", err)
		return poslayout.Standar(), false
	}
	return cfg, true
}

func scanPosLayouts(rows pgx.Rows) ([]api.PosLayout, error) {
	defer rows.Close()
	out := []api.PosLayout{}
	for rows.Next() {
		var (
			l       api.PosLayout
			raw     []byte
			id      string
			ids     []string
			updated time.Time
		)
		if err := rows.Scan(&id, &l.Name, &raw, &l.IsDefault, &l.Version, &updated, &ids); err != nil {
			return nil, err
		}
		// A hand-edited row must not make the whole list unloadable: show it as Standar so it can be fixed.
		l.Config, _ = DecodePosLayoutConfig(raw, id)
		var err error
		if l.Id, err = uuid.Parse(id); err != nil {
			return nil, err
		}
		l.OutletIds = make([]uuid.UUID, 0, len(ids))
		for _, o := range ids {
			ou, perr := uuid.Parse(o)
			if perr != nil {
				return nil, perr
			}
			l.OutletIds = append(l.OutletIds, ou)
		}
		l.UpdatedAt = updated
		out = append(out, l)
	}
	return out, rows.Err()
}

// PosLayouts lists every layout with the outlets that use it; the default also lists the outlets
// that have no assignment. While Standar is still virtual those outlets belong to no listed layout.
func (r *Repo) PosLayouts(ctx context.Context) ([]api.PosLayout, error) {
	rows, err := r.Pool.Query(ctx, `SELECT `+posLayoutCols+`
		FROM pos_layouts t ORDER BY t.is_default DESC, lower(t.name), t.id`)
	if err != nil {
		return nil, err
	}
	return scanPosLayouts(rows)
}

// PosLayout returns one layout, or ErrNotFound.
func (r *Repo) PosLayout(ctx context.Context, id string) (api.PosLayout, error) {
	if _, err := uuid.Parse(id); err != nil {
		return api.PosLayout{}, ErrNotFound
	}
	rows, err := r.Pool.Query(ctx, `SELECT `+posLayoutCols+` FROM pos_layouts t WHERE t.id=$1`, id)
	if err != nil {
		return api.PosLayout{}, err
	}
	list, err := scanPosLayouts(rows)
	if err != nil {
		return api.PosLayout{}, err
	}
	if len(list) == 0 {
		return api.PosLayout{}, ErrNotFound
	}
	return list[0], nil
}

// PosLayoutForOutlet is the layout the sync pull ships to an outlet: its assigned layout, else the
// default, else nil (the tablet then uses its built-in Standar). Twin of ReceiptTemplateForOutlet.
// Quick buttons are resolved here, in layout order, and a button whose variant is gone or inactive,
// or whose product is inactive, is dropped. A stored config that cannot be decoded is logged at ERROR
// and served as nil, so one hand-edited row never fails every pull for the outlet.
func PosLayoutForOutlet(ctx context.Context, q RowQuerier, outletID string) (*api.SyncPosLayout, error) {
	if _, err := uuid.Parse(outletID); err != nil {
		return nil, nil
	}
	var (
		l       api.SyncPosLayout
		id      string
		raw     []byte
		buttons []byte
	)
	err := q.QueryRow(ctx, `
		SELECT l.id::text, l.name, l.version, l.config,
		  COALESCE((SELECT json_agg(json_build_object('variantId', v.id, 'productId', v.product_id, 'size', v.size) ORDER BY b.ord)
		     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(l.config->'quickButtons') = 'array'
		                                    THEN l.config->'quickButtons' ELSE '[]'::jsonb END) WITH ORDINALITY b(btn, ord)
		     JOIN product_variants v ON v.id::text = b.btn->>'variantId'
		     JOIN products p ON p.id = v.product_id
		    WHERE p.is_active AND v.is_active), '[]')
		  FROM pos_layouts l
		 WHERE l.id = (SELECT pos_layout_id FROM outlets WHERE id = $1) OR l.is_default
		 ORDER BY l.is_default ASC LIMIT 1`, outletID).Scan(&id, &l.Name, &l.Version, &raw, &buttons)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if l.Id, err = uuid.Parse(id); err != nil {
		return nil, err
	}
	cfg, ok := DecodePosLayoutConfig(raw, id)
	if !ok {
		slog.Error("pos layout skipped: stored config unreadable, serving built-in Standar", "outlet_id", outletID, "layout_id", id)
		return nil, nil
	}
	l.QuickButtons = []api.SyncPosQuickButton{}
	if err := json.Unmarshal(buttons, &l.QuickButtons); err != nil {
		return nil, err
	}
	l.CategoryOrder = cfg.CategoryOrder
	l.HiddenCategoryIds = cfg.HiddenCategoryIds
	l.ProductOrder = cfg.ProductOrder
	l.FontSize = api.SyncPosLayoutFontSize(cfg.FontSize)
	l.GridCols = api.SyncPosLayoutGridCols(cfg.GridCols)
	l.ShowPrice, l.ShowStock, l.ShowVariants = cfg.ShowPrice, cfg.ShowStock, cfg.ShowVariants
	return &l, nil
}
