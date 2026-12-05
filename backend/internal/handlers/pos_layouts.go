package handlers

import (
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	openapi_types "github.com/oapi-codegen/runtime/types"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/httpx"
	"github.com/mandalika/pos-backend/internal/poslayout"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/write"
)

// Twin of receipt_templates.go (handlers): same shape for POS layouts. A divergence from the twin's
// behaviour is a defect.

// layoutRefusal answers a layout rule break (422) or conflict (409) with its message and reports
// whether it did. Everything else goes through the shared mapper.
func layoutRefusal(w http.ResponseWriter, err error) bool {
	var ve *poslayout.Error
	if errors.As(err, &ve) {
		httpx.Err(w, http.StatusUnprocessableEntity, ve.Message)
		return true
	}
	var ce *write.PosLayoutConflict
	if errors.As(err, &ce) {
		httpx.Err(w, http.StatusConflict, ce.Msg)
		return true
	}
	return false
}

// layoutIn maps the request body to the repo input. Missing or null arrays become empty slices: they
// would be stored as JSON null, which the read side treats as an unreadable config (it shows Standar).
func layoutIn(b api.PosLayoutInput) write.PosLayoutIn {
	cfg := b.Config
	if cfg.CategoryOrder == nil {
		cfg.CategoryOrder = []openapi_types.UUID{}
	}
	if cfg.HiddenCategoryIds == nil {
		cfg.HiddenCategoryIds = []openapi_types.UUID{}
	}
	if cfg.ProductOrder == nil {
		cfg.ProductOrder = []openapi_types.UUID{}
	}
	if cfg.QuickButtons == nil {
		cfg.QuickButtons = []api.PosQuickButton{}
	}
	in := write.PosLayoutIn{Name: b.Name, Config: cfg}
	if b.IsDefault != nil {
		in.IsDefault = *b.IsDefault
	}
	return in
}

// ListPosLayouts returns every POS layout with the outlets that use it (manage_settings).
func (h *Handlers) ListPosLayouts(w http.ResponseWriter, r *http.Request) {
	list, err := h.Repo.PosLayouts(r.Context())
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, api.PosLayoutListResponse{Data: list})
}

// CreatePosLayout stores a new layout (manage_settings).
func (h *Handlers) CreatePosLayout(w http.ResponseWriter, r *http.Request) {
	var body api.PosLayoutInput
	if err := httpx.DecodeLoose(r, &body); err != nil {
		writeDecodeErr(w, err)
		return
	}
	id, err := h.Write.CreatePosLayout(r.Context(), callerUserID(r), layoutIn(body))
	if err != nil {
		if !layoutRefusal(w, err) {
			writeErr(w, r, http.StatusBadRequest, err)
		}
		return
	}
	h.invalidate(r)
	h.writeLayout(w, r, http.StatusCreated, id)
}

// UpdatePosLayout saves a layout; the body's version must be the one the editor loaded.
func (h *Handlers) UpdatePosLayout(w http.ResponseWriter, r *http.Request) {
	var body api.PosLayoutInput
	if err := httpx.DecodeLoose(r, &body); err != nil {
		writeDecodeErr(w, err)
		return
	}
	if body.Version == nil {
		httpx.Err(w, http.StatusBadRequest, "version wajib diisi")
		return
	}
	id := chi.URLParam(r, "id")
	if err := h.Write.UpdatePosLayout(r.Context(), callerUserID(r), id, layoutIn(body), *body.Version); err != nil {
		if !layoutRefusal(w, err) {
			h.mutated(w, r, err)
		}
		return
	}
	h.invalidate(r)
	h.writeLayout(w, r, http.StatusOK, id)
}

// DeletePosLayout removes an unused, non-default layout.
func (h *Handlers) DeletePosLayout(w http.ResponseWriter, r *http.Request) {
	if err := h.Write.DeletePosLayout(r.Context(), chi.URLParam(r, "id")); err != nil {
		if !layoutRefusal(w, err) {
			h.mutated(w, r, err)
		}
		return
	}
	h.mutated(w, r, nil)
}

// AssignPosLayout moves outlets onto a layout, or back to the default.
func (h *Handlers) AssignPosLayout(w http.ResponseWriter, r *http.Request) {
	var body api.PosLayoutAssignInput
	if err := httpx.DecodeLoose(r, &body); err != nil {
		writeDecodeErr(w, err)
		return
	}
	if body.OutletIds == nil {
		httpx.Err(w, http.StatusBadRequest, "outletIds wajib diisi")
		return
	}
	var lid *string
	if body.LayoutId != nil {
		s := body.LayoutId.String()
		lid = &s
	}
	ids := make([]string, 0, len(body.OutletIds))
	for _, o := range body.OutletIds {
		ids = append(ids, o.String())
	}
	if err := h.Write.AssignPosLayout(r.Context(), lid, ids); err != nil {
		if !layoutRefusal(w, err) {
			h.mutated(w, r, err)
		}
		return
	}
	h.mutated(w, r, nil)
}

func (h *Handlers) writeLayout(w http.ResponseWriter, r *http.Request, status int, id string) {
	l, err := h.Repo.PosLayout(r.Context(), id)
	if err != nil {
		if errors.Is(err, read.ErrNotFound) {
			httpx.Err(w, http.StatusNotFound, "not found")
			return
		}
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, status, api.PosLayoutResponse{Data: l})
}
