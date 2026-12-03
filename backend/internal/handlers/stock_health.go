package handlers

import (
	"context"
	"encoding/csv"
	"log/slog"
	"net/http"
	"sort"
	"strconv"
	"time"

	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/bizday"
	"github.com/mandalika/pos-backend/internal/csvimport"
	"github.com/mandalika/pos-backend/internal/httpx"
	"github.com/mandalika/pos-backend/internal/read"
)

const (
	msgDeadDaysBounds = "Batas stok mati harus 7–365 hari."
	deadDaysMin       = 7
	deadDaysMax       = 365
	stockHealthWindow = 30 // outlet days of the sales window
)

// parseDeadDays reads the optional deadDays of a stock health read: absent means the saved
// cut-off. It writes the 400 itself and returns ok=false.
func (h *Handlers) parseDeadDays(w http.ResponseWriter, r *http.Request) (days, saved int, ok bool) {
	s, err := h.Repo.AppSettings(r.Context())
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return 0, 0, false
	}
	saved = 90
	if s.DeadStockDays != nil {
		saved = *s.DeadStockDays
	}
	raw := r.URL.Query().Get("deadDays")
	if raw == "" {
		return saved, saved, true
	}
	days, err = strconv.Atoi(raw)
	if err != nil || days < deadDaysMin || days > deadDaysMax {
		httpx.Err(w, http.StatusBadRequest, msgDeadDaysBounds)
		return 0, 0, false
	}
	return days, saved, true
}

// GetStockHealth answers the stock health of one location: an outlet gets every variant it holds
// plus those in transit to it; a warehouse gets the variants in transit to it.
func (h *Handlers) GetStockHealth(w http.ResponseWriter, r *http.Request) {
	locType, locID, _, ok := h.movementLocation(w, r)
	if !ok {
		return
	}
	days, saved, ok := h.parseDeadDays(w, r)
	if !ok {
		return
	}
	rows, err := h.stockHealthRows(r, locType, locID, days)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, api.StockHealthResponse{Data: rows, DeadDays: days, SavedDeadDays: saved, WindowDays: stockHealthWindow})
}

func (h *Handlers) stockHealthRows(r *http.Request, locType, locID string, days int) ([]api.StockHealthRow, error) {
	out := []api.StockHealthRow{}
	if locType == "warehouse" {
		transit, err := h.Repo.InTransit(r.Context(), locType, locID)
		if err != nil {
			return nil, err
		}
		for k, qty := range transit {
			pid, _ := uuid.Parse(k[0])
			out = append(out, api.StockHealthRow{ProductId: pid, VariantSize: k[1], InTransit: qty})
		}
		sort.Slice(out, func(i, j int) bool {
			if a, b := out[i].ProductId.String(), out[j].ProductId.String(); a != b {
				return a < b
			}
			return out[i].VariantSize < out[j].VariantSize
		})
		return out, nil
	}
	rows, _, _, err := h.Repo.StockHealth(r.Context(), read.HealthQuery{OutletID: locID, DeadDays: days, Now: time.Now()})
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		pid, _ := uuid.Parse(row.ProductID)
		sold, selling, dead := row.SoldLast30, row.SellingDays, row.Dead
		out = append(out, api.StockHealthRow{
			ProductId: pid, VariantSize: row.VariantSize, InTransit: row.InTransit,
			SoldLast30: &sold, SellingDays: &selling, Dead: &dead,
			DaysOfInventory: read.DaysOfInventory(row.Stock, row.SoldLast30, row.SellingDays),
			LastSoldAt:      row.LastSoldAt, DaysSinceSale: row.DaysSinceSale,
		})
	}
	return out, nil
}

// listOutletScope resolves the outlet filter shared by the cross-outlet inventory lists. The outlet comes
// from scope(r): an admin or all-outlets manager may name "all" or any outlet; a restricted manager
// may name any covered outlet (the auth layer answers 403 for an uncovered uuid; "all" is ignored);
// with no outlet named the active outlet is used; an admin or all-outlets manager with none gets
// every outlet (all=true), anyone else with none is refused (403) before any read. A malformed id answers 400.
// It writes the error response itself and returns ok=false.
func (h *Handlers) listOutletScope(w http.ResponseWriter, r *http.Request) (outletID string, all bool, ok bool) {
	if raw := r.URL.Query().Get("outletId"); raw != "" && raw != "all" {
		if _, err := uuid.Parse(raw); err != nil {
			httpx.Err(w, http.StatusBadRequest, "outletId tidak valid")
			return "", false, false
		}
	}
	sc := scope(r)
	if noActiveOutlet(sc) {
		httpx.Err(w, http.StatusForbidden, "Outlet aktif belum dipilih untuk akun ini.")
		return "", false, false
	}
	if sc.CrossAll {
		return "", true, true
	}
	id, err := uuid.Parse(sc.OutletID)
	if err != nil {
		httpx.Err(w, http.StatusBadRequest, "outletId tidak valid")
		return "", false, false
	}
	return id.String(), false, true
}

// deadStockQuery resolves the filters shared by the dead-stock list and its CSV. It writes the error
// response itself and returns ok=false.
func (h *Handlers) deadStockQuery(w http.ResponseWriter, r *http.Request) (q read.HealthQuery, days, saved int, ok bool) {
	outlet, all, ok := h.listOutletScope(w, r)
	if !ok {
		return q, 0, 0, false
	}
	q = read.HealthQuery{DeadOnly: true, Search: r.URL.Query().Get("q"), OutletID: outlet, AllOutlets: all}
	if days, saved, ok = h.parseDeadDays(w, r); !ok {
		return q, 0, 0, false
	}
	q.DeadDays, q.Now = days, time.Now()
	return q, days, saved, true
}

// ListDeadStock answers the dead-stock variants of one outlet or of every active outlet, one page
// at a time, with totals over all pages.
func (h *Handlers) ListDeadStock(w http.ResponseWriter, r *http.Request) {
	q, days, saved, ok := h.deadStockQuery(w, r)
	if !ok {
		return
	}
	page, limit := pageLimit(r)
	q.Offset, q.Limit = (page-1)*limit, &limit
	rows, total, sum, err := h.Repo.StockHealth(r.Context(), q)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	out := make([]api.DeadStockRow, 0, len(rows))
	for _, row := range rows {
		oid, _ := uuid.Parse(row.OutletID)
		pid, _ := uuid.Parse(row.ProductID)
		out = append(out, api.DeadStockRow{
			OutletId: oid, OutletName: row.OutletName, ProductId: pid, ProductName: row.ProductName,
			VariantSize: row.VariantSize, Sku: row.Sku, Barcode: row.Barcode, Stock: row.Stock, InTransit: row.InTransit,
			StockedSince: derefTime(row.StockedSince), LastSoldAt: row.LastSoldAt, DaysSinceSale: row.DaysSinceSale,
			LastCountedAt: row.LastCountedAt,
		})
	}
	writeJSON(w, http.StatusOK, api.DeadStockResponse{
		Data: out, Meta: *meta(total, page, limit),
		Summary:  api.DeadStockSummary{Variants: sum.Variants, Units: sum.Units, Outlets: sum.Outlets},
		DeadDays: days, SavedDeadDays: saved,
	})
}

func derefTime(t *time.Time) time.Time {
	if t == nil {
		return time.Time{}
	}
	return *t
}

var deadStockCSVHeader = []string{"outlet", "produk", "ukuran", "sku", "barcode", "stok", "dalam_perjalanan",
	"terakhir_terjual", "hari_sejak_terjual", "terakhir_dihitung"}

// deadStockCSVRow writes the dates as YYYY-MM-DD in the row's outlet zone, empty when absent.
func deadStockCSVRow(r read.HealthRow) []string {
	g := csvimport.GuardCell
	zone := bizday.Zone(r.Timezone)
	date := func(t *time.Time) string {
		if t == nil {
			return ""
		}
		return t.In(zone).Format("2006-01-02")
	}
	days := ""
	if r.DaysSinceSale != nil {
		days = strconv.Itoa(*r.DaysSinceSale)
	}
	return []string{g(r.OutletName), g(r.ProductName), g(r.VariantSize), g(r.Sku), g(deref(r.Barcode)),
		strconv.Itoa(r.Stock), strconv.Itoa(r.InTransit), date(r.LastSoldAt), days, date(r.LastCountedAt)}
}

// ExportDeadStock is the dead-stock list as CSV: same filters, no paging, at most 100000 rows (413
// above). Every row is read before the first byte is written, so a failure is a clean error response,
// never a truncated 200.
func (h *Handlers) ExportDeadStock(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), movementExportTimeout)
	defer cancel()
	r = r.WithContext(ctx)
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(movementExportWriteDeadline))
	q, _, _, ok := h.deadStockQuery(w, r)
	if !ok {
		return
	}
	lim := movementExportMaxRows + 1 // one past the cap tells "too many" without reading everything
	q.Limit = &lim
	rows, _, _, err := h.Repo.StockHealth(ctx, q)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	if len(rows) > movementExportMaxRows {
		httpx.Err(w, http.StatusRequestEntityTooLarge, "ekspor melebihi 100000 baris; persempit filter")
		return
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="stok-mati.csv"`)
	cw := csv.NewWriter(w)
	_ = cw.Write(deadStockCSVHeader)
	for _, row := range rows {
		_ = cw.Write(deadStockCSVRow(row))
	}
	cw.Flush()
	if err := cw.Error(); err != nil {
		// rows were all read first, so only a dead client reaches here: abort rather than end a short 200
		slog.Error("dead stock export: write failed", "err", err)
		panic(http.ErrAbortHandler)
	}
}
