package handlers

import (
	"net/http"

	"github.com/mandalika/pos-backend/internal/api"
)

// GetLastCounted answers when each variant of the active outlet was last counted.
func (h *Handlers) GetLastCounted(w http.ResponseWriter, r *http.Request) {
	outlet, ok := stockIOWriteOutlet(w, r)
	if !ok {
		return
	}
	rows, err := h.Repo.LastCounted(r.Context(), outlet)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, api.LastCountedResponse{Data: rows})
}
