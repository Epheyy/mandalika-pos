package handlers

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/httpx"
	"github.com/mandalika/pos-backend/internal/write"
)

func (h *Handlers) UpdateAppSettings(w http.ResponseWriter, r *http.Request) {
	var raw json.RawMessage
	if err := httpx.DecodeLoose(r, &raw); err != nil {
		writeDecodeErr(w, err)
		return
	}
	role, _ := r.Context().Value(auth.CtxRole).(string)
	err := h.Write.UpdateAppSettingsBy(r.Context(), callerUserID(r), role == "admin", raw)
	if errors.Is(err, write.ErrLoginDaysAdminOnly) {
		writeErr(w, r, http.StatusForbidden, err)
		return
	}
	h.mutated(w, r, err)
}

func (h *Handlers) UpdateLoyaltySettings(w http.ResponseWriter, r *http.Request) {
	var raw json.RawMessage
	if err := httpx.DecodeLoose(r, &raw); err != nil {
		writeDecodeErr(w, err)
		return
	}
	h.mutated(w, r, h.Write.UpdateLoyaltySettings(r.Context(), raw))
}
