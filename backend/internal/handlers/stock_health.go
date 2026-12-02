package handlers

import (
	"net/http"
	"sort"
	"strconv"
	"time"

	"github.com/google/uuid"

	"github.com/mandalika/pos-backend/internal/api"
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
