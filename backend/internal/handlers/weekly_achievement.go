package handlers

import (
	"net/http"
	"regexp"
	"strconv"
	"time"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/httpx"
)

var monthParam = regexp.MustCompile(`^(\d{4})-(\d{2})$`)

// parseReportMonth reads YYYY-MM (years 2020-2100) as the first day of that month, UTC.
func parseReportMonth(s string) (time.Time, bool) {
	m := monthParam.FindStringSubmatch(s)
	if m == nil {
		return time.Time{}, false
	}
	y, _ := strconv.Atoi(m[1])
	mo, _ := strconv.Atoi(m[2])
	if y < 2020 || y > 2100 || mo < 1 || mo > 12 {
		return time.Time{}, false
	}
	return time.Date(y, time.Month(mo), 1, 0, 0, 0, 0, time.UTC), true
}

// WeeklyAchievement is GET /reports/weekly-achievement (Pencapaian Mingguan): bottles sold per outlet
// and day for one month with each outlet's stored target. Not cached. Admin and manager only (a
// cashier gets 403 even with view_reports). Admin and "Semua Outlet" managers follow the header
// outlet choice (scope); a manager with ticked outlets always gets every covered outlet.
func (h *Handlers) WeeklyAchievement(w http.ResponseWriter, r *http.Request) {
	role, _ := r.Context().Value(auth.CtxRole).(string)
	if role != "admin" && role != "manager" {
		httpx.Err(w, http.StatusForbidden, "Laporan ini hanya untuk admin dan manajer.")
		return
	}
	monthStr := r.URL.Query().Get("month")
	month, ok := parseReportMonth(monthStr)
	if !ok {
		httpx.Err(w, http.StatusBadRequest, "month wajib diisi (YYYY-MM)")
		return
	}
	if q := r.URL.Query().Get("outletId"); q != "" && q != "all" && !isUUID(q) {
		httpx.Err(w, http.StatusBadRequest, "outletId tidak valid")
		return
	}
	all, outlets := false, []string(nil)
	if cov := auth.CoverageFrom(r.Context()); role == "manager" && !cov.All {
		outlets = cov.OutletIDs
	} else if sc := scope(r); sc.CrossAll {
		all = true
	} else {
		outlets = []string{sc.OutletID}
	}
	v, err := h.Repo.WeeklyAchievement(r.Context(), all, outlets, month)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	v.Month = monthStr
	writeJSON(w, http.StatusOK, api.WeeklyAchievementResponse{Data: v})
}
