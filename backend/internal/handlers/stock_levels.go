package handlers

import (
	"context"
	"encoding/csv"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/csvimport"
	"github.com/mandalika/pos-backend/internal/httpx"
	"github.com/mandalika/pos-backend/internal/read"
)

var (
	stockLevelsLowCSVHeader = []string{"outlet", "produk", "ukuran", "sku", "barcode", "stok", "min", "sumber_min",
		"dalam_perjalanan", "diminta", "jual_per_hari", "hari_persediaan", "saran"}
	stockLevelsOverCSVHeader = []string{"outlet", "produk", "ukuran", "sku", "barcode", "stok", "maks", "lebih",
		"jual_per_hari", "hari_persediaan"}
)

// parseLevelsKind reads the required kind of a stock-levels read. It writes the 400 itself.
func parseLevelsKind(w http.ResponseWriter, r *http.Request) (read.LevelsKind, bool) {
	switch k := read.LevelsKind(r.URL.Query().Get("kind")); k {
	case read.LevelsLow, read.LevelsOver:
		return k, true
	}
	httpx.Err(w, http.StatusBadRequest, "kind harus low atau over")
	return "", false
}

// stockLevelsQuery resolves the filters shared by the list and its CSV; it writes the error response itself.
func (h *Handlers) stockLevelsQuery(w http.ResponseWriter, r *http.Request) (read.LevelsQuery, bool) {
	kind, ok := parseLevelsKind(w, r)
	if !ok {
		return read.LevelsQuery{}, false
	}
	outlet, all, ok := h.listOutletScope(w, r)
	if !ok {
		return read.LevelsQuery{}, false
	}
	return read.LevelsQuery{OutletID: outlet, AllOutlets: all, Kind: kind, Now: time.Now(), Search: r.URL.Query().Get("q")}, true
}

// stockLevelRowJSON maps the read row field by field: the embedded health row also holds probe-derived
// fields (last sale, dead flag, stocked-since) that this read leaves zero, so it is never marshalled whole.
func stockLevelRowJSON(kind read.LevelsKind, row read.LevelRow) api.StockLevelRow {
	oid, _ := uuid.Parse(row.OutletID)
	pid, _ := uuid.Parse(row.ProductID)
	out := api.StockLevelRow{
		OutletId: oid, OutletName: row.OutletName, ProductId: pid, ProductName: row.ProductName,
		VariantSize: row.VariantSize, Sku: row.Sku, Barcode: row.Barcode, Stock: row.Stock, InTransit: row.InTransit,
		Outstanding: row.Outstanding, SoldLast30: row.SoldLast30, SellingDays: row.SellingDays, LeadTimeDays: row.LeadTimeDays,
		ParLevel: row.ParLevel, MaxLevel: row.MaxLevel, DaysOfInventory: row.DaysOfInventory,
	}
	switch kind {
	case read.LevelsLow:
		src := api.Computed
		if row.Levels.MinFromPar {
			src = api.Par
		}
		target, saran := row.Levels.Target, row.Levels.Saran
		out.Min, out.MinSource, out.Target, out.Saran = row.Levels.Min, &src, &target, &saran
	case read.LevelsOver:
		over := row.Levels.Over
		out.Over = &over
	}
	return out
}

// ListStockLevels answers the low-stock (Min) or overstock (Maks) variants of one outlet or of every active
// outlet, one page at a time, with totals over all pages.
func (h *Handlers) ListStockLevels(w http.ResponseWriter, r *http.Request) {
	q, ok := h.stockLevelsQuery(w, r)
	if !ok {
		return
	}
	page, limit := pageLimit(r)
	q.Offset, q.Limit = (page-1)*limit, &limit
	rows, total, sum, err := h.Repo.StockLevels(r.Context(), q)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	out := make([]api.StockLevelRow, 0, len(rows))
	for _, row := range rows {
		out = append(out, stockLevelRowJSON(q.Kind, row))
	}
	writeJSON(w, http.StatusOK, api.StockLevelsResponse{
		Data: out, Meta: *meta(total, page, limit), Kind: api.StockLevelsResponseKind(q.Kind),
		Summary: api.StockLevelsSummary{Variants: sum.Variants, Outlets: sum.Outlets, SaranUnits: sum.SaranUnits},
	})
}

func optInt(v *int) string {
	if v == nil {
		return ""
	}
	return strconv.Itoa(*v)
}

// stockLevelsCSVRow is one CSV record; the average daily sales is soldLast30 / sellingDays with two decimals.
func stockLevelsCSVRow(kind read.LevelsKind, row read.LevelRow) []string {
	g := csvimport.GuardCell
	perDay := fmt.Sprintf("%.2f", float64(row.SoldLast30)/float64(max(row.SellingDays, 1)))
	rec := []string{g(row.OutletName), g(row.ProductName), g(row.VariantSize), g(row.Sku), g(deref(row.Barcode)), strconv.Itoa(row.Stock)}
	if kind == read.LevelsOver {
		return append(rec, optInt(row.MaxLevel), strconv.Itoa(row.Levels.Over), perDay, optInt(row.DaysOfInventory))
	}
	src := "hitung"
	if row.Levels.MinFromPar {
		src = "PAR"
	}
	return append(rec, optInt(row.Levels.Min), src, strconv.Itoa(row.InTransit), strconv.Itoa(row.Outstanding), perDay,
		optInt(row.DaysOfInventory), strconv.Itoa(row.Levels.Saran))
}

// ExportStockLevels is the low or over list as CSV: same filters, no paging, at most 100000 rows (413 above).
// Every row is read before the first byte is written, so a failure is a clean error response.
func (h *Handlers) ExportStockLevels(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), movementExportTimeout)
	defer cancel()
	r = r.WithContext(ctx)
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(movementExportWriteDeadline))
	q, ok := h.stockLevelsQuery(w, r)
	if !ok {
		return
	}
	lim := movementExportMaxRows + 1
	q.Limit = &lim
	rows, _, _, err := h.Repo.StockLevels(ctx, q)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	if len(rows) > movementExportMaxRows {
		httpx.Err(w, http.StatusRequestEntityTooLarge, "ekspor melebihi 100000 baris; persempit filter")
		return
	}
	header, file := stockLevelsLowCSVHeader, "stok-rendah.csv"
	if q.Kind == read.LevelsOver {
		header, file = stockLevelsOverCSVHeader, "stok-berlebih.csv"
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+file+`"`)
	cw := csv.NewWriter(w)
	_ = cw.Write(header)
	for _, row := range rows {
		_ = cw.Write(stockLevelsCSVRow(q.Kind, row))
	}
	cw.Flush()
	if err := cw.Error(); err != nil {
		slog.Error("stock levels export: write failed", "err", err)
		panic(http.ErrAbortHandler)
	}
}
