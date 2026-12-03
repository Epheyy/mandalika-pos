package handlers

import (
	"net/http"
	"time"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/httpx"
)

// peakHoursMaxDays is the longest inclusive period Jam Ramai accepts.
const peakHoursMaxDays = 366

// PeakHours is GET /reports/peak-hours (Jam Ramai). Not cached, like SalesPerformance.
func (h *Handlers) PeakHours(w http.ResponseWriter, r *http.Request) {
	f, ok := salesReportFilter(w, r)
	if !ok {
		return
	}
	// salesReportFilter already proved both days parse; YYYY-MM-DD compares lexically.
	if f.DateFrom > f.DateTo {
		httpx.Err(w, http.StatusBadRequest, `Tanggal "Dari" lebih akhir dari "Sampai". Ubah rentang tanggal agar data tampil.`)
		return
	}
	from, errFrom := time.Parse("2006-01-02", f.DateFrom)
	to, errTo := time.Parse("2006-01-02", f.DateTo)
	if errFrom != nil || errTo != nil {
		httpx.Err(w, http.StatusBadRequest, "tanggal tidak valid (YYYY-MM-DD)")
		return
	}
	if int(to.Sub(from).Hours()/24)+1 > peakHoursMaxDays {
		httpx.Err(w, http.StatusBadRequest, "Rentang maksimal 366 hari.")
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
