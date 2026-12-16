package handlers

import (
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/httpx"
	"github.com/mandalika/pos-backend/internal/write"
)

const (
	maxTargetItems = 200
	maxSizeLen     = 100
)

type bottleTargetSaveBody struct {
	Month string `json:"month"`
	Items []struct {
		OutletID string                `json:"outletId"`
		Version  int                   `json:"version"`
		Target   *write.BottleTargetIn `json:"target"`
	} `json:"items"`
}

// GetBottleTargets is GET /bottle-targets: one month's targets of every active outlet. Behind
// view_reports and RequireCatalogueWide (admin or a Semua Outlet manager).
func (h *Handlers) GetBottleTargets(w http.ResponseWriter, r *http.Request) {
	month, ok := parseReportMonth(r.URL.Query().Get("month"))
	if !ok {
		httpx.Err(w, http.StatusBadRequest, "month wajib diisi (YYYY-MM)")
		return
	}
	v, err := h.Repo.BottleTargets(r.Context(), month)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	v.Month = r.URL.Query().Get("month")
	writeJSON(w, http.StatusOK, api.BottleTargetMonthResponse{Data: v})
}

// SaveBottleTargets is PUT /bottle-targets: all items in one transaction, then the whole month again.
func (h *Handlers) SaveBottleTargets(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeWrite[bottleTargetSaveBody](w, r)
	if !ok {
		return
	}
	month, ok := parseReportMonth(body.Month)
	if !ok {
		httpx.Err(w, http.StatusBadRequest, "month wajib diisi (YYYY-MM)")
		return
	}
	if len(body.Items) < 1 || len(body.Items) > maxTargetItems {
		httpx.Err(w, http.StatusBadRequest, "items harus berisi 1 sampai 200 outlet")
		return
	}
	items := make([]write.BottleTargetItem, len(body.Items))
	seen := map[string]bool{}
	for i, it := range body.Items {
		id := strings.ToLower(it.OutletID)
		if !isUUID(id) || it.Version < 0 || seen[id] {
			httpx.Err(w, http.StatusBadRequest, "outletId tidak valid, ganda, atau version negatif")
			return
		}
		seen[id] = true
		items[i] = write.BottleTargetItem{OutletID: id, Version: it.Version, Target: it.Target}
	}
	userID, _ := r.Context().Value(auth.CtxUserID).(string)
	switch err := h.Write.SaveBottleTargets(r.Context(), userID, month, items); {
	case errors.Is(err, write.ErrBottleTargetStale):
		httpx.Err(w, http.StatusConflict, safeDomainText(r, http.StatusConflict, err))
		return
	case write.IsBottleTargetInvalid(err):
		httpx.Err(w, http.StatusUnprocessableEntity, safeDomainText(r, http.StatusUnprocessableEntity, err))
		return
	case h.mutationFailed(w, r, err):
		return
	}
	v, err := h.Repo.BottleTargets(r.Context(), month)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	v.Month = body.Month
	writeJSON(w, http.StatusOK, api.BottleTargetMonthResponse{Data: v})
}

// ListBottleSizes is GET /bottle-sizes.
func (h *Handlers) ListBottleSizes(w http.ResponseWriter, r *http.Request) {
	v, err := h.Repo.BottleSizes(r.Context())
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, api.BottleSizeListResponse{Data: v})
}

// SetBottleSize is PUT /bottle-sizes: {size, countsAsBottle}, then the whole list again.
func (h *Handlers) SetBottleSize(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeWrite[struct {
		Size           string `json:"size"`
		CountsAsBottle *bool  `json:"countsAsBottle"`
	}](w, r)
	if !ok {
		return
	}
	if strings.TrimSpace(body.Size) == "" || utf8.RuneCountInString(body.Size) > maxSizeLen || body.CountsAsBottle == nil {
		httpx.Err(w, http.StatusBadRequest, "size dan countsAsBottle wajib diisi")
		return
	}
	userID, _ := r.Context().Value(auth.CtxUserID).(string)
	if h.mutationFailed(w, r, h.Write.SetBottleSize(r.Context(), userID, body.Size, *body.CountsAsBottle)) {
		return
	}
	h.ListBottleSizes(w, r)
}
