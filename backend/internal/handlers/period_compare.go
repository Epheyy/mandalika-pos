package handlers

import (
	"net/http"

	"golang.org/x/sync/errgroup"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/httpx"
	"github.com/mandalika/pos-backend/internal/read"
)

// PeriodCompare is GET /reports/period-compare (Bandingkan Periode): two periods side by side under
// the caller's scope. Not cached. All four dates are required: an empty bound would make the read
// layer unbounded.
func (h *Handlers) PeriodCompare(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	aFrom, aTo, bFrom, bTo := q.Get("aFrom"), q.Get("aTo"), q.Get("bFrom"), q.Get("bTo")
	if aFrom == "" || aTo == "" || bFrom == "" || bTo == "" {
		httpx.Err(w, http.StatusBadRequest, "aFrom, aTo, bFrom dan bTo wajib diisi (YYYY-MM-DD)")
		return
	}
	if !dayRange(w, aFrom, aTo) || !reportSpanOK(w, aFrom, aTo) {
		return
	}
	if !dayRange(w, bFrom, bTo) || !reportSpanOK(w, bFrom, bTo) {
		return
	}
	sc := scope(r)
	// The two periods are independent reads, so run them concurrently.
	var a, b read.PeriodFigures
	g, gctx := errgroup.WithContext(r.Context())
	g.Go(func() (err error) {
		a, err = h.Repo.PeriodFigures(gctx, sc, aFrom, aTo)
		return err
	})
	g.Go(func() (err error) {
		b, err = h.Repo.PeriodFigures(gctx, sc, bFrom, bTo)
		return err
	})
	if err := g.Wait(); err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	outlets, products := read.MergePeriodCompare(a, b)
	outRows := make([]api.PeriodCompareOutletRow, 0, len(outlets))
	for _, o := range outlets {
		outRows = append(outRows, api.PeriodCompareOutletRow{
			OutletId: o.OutletID, OutletName: o.OutletName,
			NetSalesA: o.NetSalesA, NetSalesB: o.NetSalesB,
			TransactionsA: o.TransactionsA, TransactionsB: o.TransactionsB,
		})
	}
	prodRows := make([]api.PeriodCompareProductRow, 0, len(products))
	for _, p := range products {
		prodRows = append(prodRows, api.PeriodCompareProductRow{
			ProductId: p.ProductID, ProductName: p.ProductName,
			QuantityA: p.QuantityA, QuantityB: p.QuantityB,
			RevenueA: p.RevenueA, RevenueB: p.RevenueB,
		})
	}
	writeJSON(w, http.StatusOK, api.PeriodCompareResponse{Data: api.PeriodCompareReport{
		A:        api.PeriodCompareSide{DateFrom: aFrom, DateTo: aTo, NetSales: a.NetSales, Transactions: a.Transactions, ItemsSold: a.ItemsSold},
		B:        api.PeriodCompareSide{DateFrom: bFrom, DateTo: bTo, NetSales: b.NetSales, Transactions: b.Transactions, ItemsSold: b.ItemsSold},
		Outlets:  outRows,
		Products: prodRows,
	}})
}
