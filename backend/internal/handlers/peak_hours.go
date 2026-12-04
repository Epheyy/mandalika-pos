package handlers

import (
	"net/http"

	"github.com/mandalika/pos-backend/internal/api"
)

// PeakHours is GET /reports/peak-hours (Jam Ramai). Not cached, like SalesPerformance.
func (h *Handlers) PeakHours(w http.ResponseWriter, r *http.Request) {
	f, ok := salesReportFilter(w, r)
	if !ok {
		return
	}
	if !reportSpanOK(w, f.DateFrom, f.DateTo) {
		return
	}
	rep, err := h.Repo.PeakHours(r.Context(), f)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	cells := make([]api.PeakHoursCell, 0, len(rep.Cells))
	for _, c := range rep.Cells {
		cells = append(cells, api.PeakHoursCell{Weekday: c.Weekday, HourSlot: c.HourSlot, Transactions: c.Transactions, NetSales: c.NetSales})
	}
	writeJSON(w, http.StatusOK, api.PeakHoursResponse{Data: api.PeakHoursReport{
		Cells: cells, WeekdayDays: rep.WeekdayDays, Transactions: rep.Transactions, NetSales: rep.NetSales,
	}})
}
