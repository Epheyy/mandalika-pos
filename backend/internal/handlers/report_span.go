package handlers

import (
	"net/http"
	"time"

	"github.com/mandalika/pos-backend/internal/httpx"
)

// reportMaxDays is the longest inclusive period the span-limited reports (Jam Ramai, Bandingkan
// Periode) accept.
const reportMaxDays = 366

// reportSpanOK checks one already-parsed YYYY-MM-DD pair: from must not be after to and the
// inclusive span must stay within reportMaxDays. It writes the 400 itself and reports false.
func reportSpanOK(w http.ResponseWriter, from, to string) bool {
	// Callers already proved both days parse; YYYY-MM-DD compares lexically.
	if from > to {
		httpx.Err(w, http.StatusBadRequest, `Tanggal "Dari" lebih akhir dari "Sampai". Ubah rentang tanggal agar data tampil.`)
		return false
	}
	f, errFrom := time.Parse("2006-01-02", from)
	t, errTo := time.Parse("2006-01-02", to)
	if errFrom != nil || errTo != nil {
		httpx.Err(w, http.StatusBadRequest, "tanggal tidak valid (YYYY-MM-DD)")
		return false
	}
	if int(t.Sub(f).Hours()/24)+1 > reportMaxDays {
		httpx.Err(w, http.StatusBadRequest, "Rentang maksimal 366 hari.")
		return false
	}
	return true
}
