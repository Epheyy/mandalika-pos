package handlers

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/httpx"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/write"
)

// Retur ke Gudang writes. Create, edit and submit take the outlet from the active outlet (never
// the body); approve, reject and cancel act on the Retur's own outlet, and the write layer
// decides who may (approver rule and four-eyes; the creator for a cancel). No PIN is asked.
// Every write needs an Idempotency-Key and answers the Retur as read with CrossAll.

// storeReturnOutcome builds the {"data": Retur} body of a Retur write.
func storeReturnOutcome(id *string) func(context.Context, read.RowQuerier) (json.RawMessage, error) {
	return func(ctx context.Context, q read.RowQuerier) (json.RawMessage, error) {
		v, err := read.StoreReturnOn(ctx, q, read.Scope{CrossAll: true}, *id)
		if err != nil {
			return nil, err
		}
		return json.Marshal(api.StoreReturnResponse{Data: v})
	}
}

// storeReturnWrite runs one keyed Retur write; do is the effect inside the receipt transaction.
func (h *Handlers) storeReturnWrite(w http.ResponseWriter, r *http.Request, action string, payload any,
	status int, id *string, do func(ctx context.Context, tx pgx.Tx) error) {
	h.keyedMutated(w, r, keyedWrite{
		OpType: "bo.store_return." + action, Payload: payload, Status: status,
		Unkeyed: func() error { return errKeyRequired },
		Effect:  do,
		Outcome: storeReturnOutcome(id),
		OnErr:   stockIOErr(r),
	})
}

// storeReturnCaps reads the token permissions the shared send and cancel routes leave to the write layer.
func storeReturnCaps(r *http.Request) write.StoreReturnCaps {
	return write.StoreReturnCaps{
		RequestStock:    auth.HasPermission(r.Context(), "request_stock"),
		ManageInventory: auth.HasPermission(r.Context(), "manage_inventory"),
	}
}

// outletWrite is shared with Permintaan Barang: the key, then the active outlet.

func (h *Handlers) CreateStoreReturn(w http.ResponseWriter, r *http.Request) {
	outlet, ok := outletWrite(w, r)
	if !ok {
		return
	}
	in, ok := decodeWrite[write.StoreReturnInput](w, r)
	if !ok {
		return
	}
	uid, id := callerUserID(r), ""
	h.storeReturnWrite(w, r, "create", map[string]any{"outletId": outlet, "body": in},
		http.StatusCreated, &id, func(ctx context.Context, tx pgx.Tx) (e error) {
			id, e = h.Write.CreateStoreReturnTx(ctx, tx, outlet, uid, in)
			return e
		})
}

func (h *Handlers) UpdateStoreReturn(w http.ResponseWriter, r *http.Request) {
	outlet, ok := outletWrite(w, r)
	if !ok {
		return
	}
	in, ok := decodeWrite[write.StoreReturnInput](w, r)
	if !ok {
		return
	}
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	h.storeReturnWrite(w, r, "update", map[string]any{"id": id, "outletId": outlet, "body": in},
		http.StatusOK, &id, func(ctx context.Context, tx pgx.Tx) error {
			return h.Write.UpdateStoreReturnTx(ctx, tx, id, outlet, uid, in)
		})
}

func (h *Handlers) SubmitStoreReturn(w http.ResponseWriter, r *http.Request) {
	outlet, ok := outletWrite(w, r)
	if !ok {
		return
	}
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	h.storeReturnWrite(w, r, "submit", map[string]any{"id": id, "outletId": outlet},
		http.StatusOK, &id, func(ctx context.Context, tx pgx.Tx) error {
			return h.Write.SubmitStoreReturnTx(ctx, tx, id, outlet, uid)
		})
}

func (h *Handlers) ApproveStoreReturn(w http.ResponseWriter, r *http.Request) {
	if !requireIdempotencyKey(w, r) {
		return
	}
	note, ok := decodeStockIONote(w, r)
	if !ok {
		return
	}
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	h.storeReturnWrite(w, r, "approve", map[string]any{"id": id, "note": note},
		http.StatusOK, &id, func(ctx context.Context, tx pgx.Tx) error {
			return h.Write.ApproveStoreReturnTx(ctx, tx, id, uid, note)
		})
}

func (h *Handlers) RejectStoreReturn(w http.ResponseWriter, r *http.Request) {
	if !requireIdempotencyKey(w, r) {
		return
	}
	// A missing or blank note is refused by the write layer after the eligibility check.
	note, ok := decodeStockIONote(w, r)
	if !ok {
		return
	}
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	h.storeReturnWrite(w, r, "reject", map[string]any{"id": id, "note": note},
		http.StatusOK, &id, func(ctx context.Context, tx pgx.Tx) error {
			return h.Write.RejectStoreReturnTx(ctx, tx, id, uid, note)
		})
}

func (h *Handlers) CancelStoreReturn(w http.ResponseWriter, r *http.Request) {
	if !requireIdempotencyKey(w, r) {
		return
	}
	note, ok := decodeStockIONote(w, r)
	if !ok {
		return
	}
	// No active outlet is fine here: an admin or a "Semua Outlet" approver cancels a sent Retur
	// from anywhere; the write layer refuses the creator path without the Retur's outlet.
	viewer := ctxOutlet(r)
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	h.storeReturnWrite(w, r, "cancel", map[string]any{"id": id, "note": note},
		http.StatusOK, &id, func(ctx context.Context, tx pgx.Tx) error {
			return h.Write.CancelStoreReturnTx(ctx, tx, id, viewer, uid, note, storeReturnCaps(r))
		})
}

// SendStoreReturn sends an approved Retur: the creator on its outlet, or an approver (who may have
// no active outlet). The write layer decides who.
func (h *Handlers) SendStoreReturn(w http.ResponseWriter, r *http.Request) {
	if !requireIdempotencyKey(w, r) {
		return
	}
	viewer := ctxOutlet(r)
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	h.storeReturnWrite(w, r, "send", map[string]any{"id": id},
		http.StatusOK, &id, func(ctx context.Context, tx pgx.Tx) error {
			_, e := h.Write.SendStoreReturnTx(ctx, tx, id, viewer, uid, storeReturnCaps(r))
			return e
		})
}

// CheckInStoreReturn records the warehouse's count (Baik / Rusak / Hilang) of a sent Retur. The
// route needs manage_inventory; the write layer decides who (admin or a Semua Outlet manager,
// never the Retur's creator, approver or sender).
func (h *Handlers) CheckInStoreReturn(w http.ResponseWriter, r *http.Request) {
	if !requireIdempotencyKey(w, r) {
		return
	}
	in, ok := decodeWrite[write.StoreReturnCheckIn](w, r)
	if !ok {
		return
	}
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	h.storeReturnWrite(w, r, "check_in", map[string]any{"id": id, "body": in},
		http.StatusOK, &id, func(ctx context.Context, tx pgx.Tx) error {
			return h.Write.CheckInStoreReturnTx(ctx, tx, id, uid, in)
		})
}

var validStoreReturnStatuses = map[string]bool{
	"draft": true, "submitted": true, "approved": true, "sent": true, "checked_in": true, "rejected": true, "cancelled": true,
}

// storeReturnAccess reports whether the caller may read Retur at all: manage_inventory or request_stock.
func storeReturnAccess(r *http.Request) bool {
	return auth.HasPermission(r.Context(), "manage_inventory") || auth.HasPermission(r.Context(), "request_stock")
}

// storeReturnVisible is the detail rule (R8): an admin; a manager whose coverage covers the
// outlet; anyone else only at their active outlet. The role and coverage come from the token context.
func storeReturnVisible(r *http.Request, outletID string) bool {
	role, _ := r.Context().Value(auth.CtxRole).(string)
	switch {
	case role == "admin":
		return true
	case role == "manager" && auth.CoverageFrom(r.Context()).Covers(outletID):
		return true
	}
	o := ctxOutlet(r)
	return o != "" && o == outletID
}

// ListStoreReturns lists Retur ke Gudang as summaries, newest first, inside scope(r). "Retur masuk"
// is status=sent with outletId=all, which only an admin or a Semua Outlet manager can widen to.
func (h *Handlers) ListStoreReturns(w http.ResponseWriter, r *http.Request) {
	if !storeReturnAccess(r) {
		httpx.Err(w, http.StatusForbidden, "missing permission: request_stock")
		return
	}
	var f read.StoreReturnFilter
	var ok bool
	if f.Status, ok = enumParam(w, r, "status", "draft", "submitted", "approved", "sent", "checked_in", "rejected", "cancelled"); !ok {
		return
	}
	// "all" is no filter; anything else must be a uuid, or Postgres answers 22P02 -> 500.
	if o := r.URL.Query().Get("outletId"); o != "" && o != "all" {
		if _, err := uuid.Parse(o); err != nil {
			httpx.Err(w, http.StatusBadRequest, "outletId tidak valid")
			return
		}
	}
	if f.Search, ok = searchParam(w, r); !ok {
		return
	}
	p, l := pageLimit(r)
	rows, total, err := h.Repo.StoreReturns(r.Context(), scope(r), f, p, l)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, api.StoreReturnListResponse{Data: rows, Meta: meta(total, p, l)})
}

// GetStoreReturn reads one Retur with lines and history; a Retur the caller may not see is a 404.
func (h *Handlers) GetStoreReturn(w http.ResponseWriter, r *http.Request) {
	if !storeReturnAccess(r) {
		httpx.Err(w, http.StatusForbidden, "missing permission: request_stock")
		return
	}
	v, err := h.Repo.StoreReturn(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		writeErr(w, r, 0, err)
		return
	}
	if !storeReturnVisible(r, v.OutletId.String()) {
		writeErr(w, r, 0, read.ErrNotFound)
		return
	}
	writeJSON(w, http.StatusOK, api.StoreReturnResponse{Data: v})
}
