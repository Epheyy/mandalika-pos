package handlers

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/httpx"
	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/write"
)

// Stok Masuk/Keluar documents. Writes take the outlet from the active outlet (never the body);
// reads and the approve/reject/cancel pre-read use the caller's scope, so another outlet's
// document is a 404. No PIN is asked on approval.

const msgStockIONoOutlet = "tidak ada outlet aktif"

// stockIOOutcome builds the {"data": document} body of a stock-io write.
func stockIOOutcome(id string) func(context.Context, read.RowQuerier) (json.RawMessage, error) {
	return func(ctx context.Context, q read.RowQuerier) (json.RawMessage, error) {
		v, err := read.StockIODocumentOn(ctx, q, read.Scope{CrossAll: true}, id)
		if err != nil {
			return nil, err
		}
		return json.Marshal(api.StockIoDocumentResponse{Data: v})
	}
}

// stockIOErr answers the typed refusals (409 / 403). Validation (apperr.Rejected, 400) and
// not-found (404) fall to the shared mapping, which keeps the domain text.
func stockIOErr(r *http.Request) func(http.ResponseWriter, error) bool {
	return func(w http.ResponseWriter, err error) bool {
		return countConflict(w, r, err) || inventoryErr(r)(w, err)
	}
}

// visibleStockIO reads the document through the caller's scope and answers 404 (or 500) itself.
func (h *Handlers) visibleStockIO(w http.ResponseWriter, r *http.Request, id string) (api.StockIoDocument, bool) {
	d, err := h.Repo.StockIODocument(r.Context(), scope(r), id)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return d, false
	}
	return d, true
}

// stockIOWriteOutlet answers 400 when the request has no active outlet.
func stockIOWriteOutlet(w http.ResponseWriter, r *http.Request) (string, bool) {
	outlet := ctxOutlet(r)
	if outlet == "" {
		httpx.Err(w, http.StatusBadRequest, msgStockIONoOutlet)
		return "", false
	}
	return outlet, true
}

func (h *Handlers) ListStockIO(w http.ResponseWriter, r *http.Request) {
	status := r.URL.Query().Get("status")
	switch status {
	case "", "draft", "pending_approval", "posted", "rejected", "cancelled":
	default:
		httpx.Err(w, http.StatusBadRequest, "status tidak valid")
		return
	}
	p, l := pageLimit(r)
	rows, total, err := h.Repo.StockIODocuments(r.Context(), scope(r), read.StockIOFilter{Status: status}, p, l)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, api.StockIoListResponse{Data: rows, Meta: meta(total, p, l)})
}

func (h *Handlers) GetStockIO(w http.ResponseWriter, r *http.Request) {
	d, ok := h.visibleStockIO(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, api.StockIoDocumentResponse{Data: d})
}

func (h *Handlers) CreateStockIO(w http.ResponseWriter, r *http.Request) {
	if !requireIdempotencyKey(w, r) {
		return
	}
	outlet, ok := stockIOWriteOutlet(w, r)
	if !ok {
		return
	}
	in, ok := decodeWrite[write.StockIOInput](w, r)
	if !ok {
		return
	}
	uid := callerUserID(r)
	var id string
	h.keyedMutated(w, r, keyedWrite{
		OpType: "bo.stock_io.create", Payload: map[string]any{"outlet": outlet, "body": in}, Status: http.StatusCreated,
		Unkeyed: func() error { return errKeyRequired },
		Effect: func(ctx context.Context, tx pgx.Tx) (err error) {
			id, err = h.Write.CreateStockIOTx(ctx, tx, outlet, uid, in)
			return err
		},
		Outcome: func(ctx context.Context, q read.RowQuerier) (json.RawMessage, error) {
			return stockIOOutcome(id)(ctx, q)
		},
		OnErr: stockIOErr(r),
	})
}

func (h *Handlers) UpdateStockIO(w http.ResponseWriter, r *http.Request) {
	if !requireIdempotencyKey(w, r) {
		return
	}
	outlet, ok := stockIOWriteOutlet(w, r)
	if !ok {
		return
	}
	in, ok := decodeWrite[write.StockIOInput](w, r)
	if !ok {
		return
	}
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	h.keyedMutated(w, r, keyedWrite{
		OpType: "bo.stock_io.update", Payload: map[string]any{"id": id, "outlet": outlet, "body": in},
		Unkeyed: func() error { return errKeyRequired },
		Effect: func(ctx context.Context, tx pgx.Tx) error {
			return h.Write.UpdateStockIOTx(ctx, tx, id, outlet, uid, in)
		},
		Outcome: stockIOOutcome(id),
		OnErr:   stockIOErr(r),
	})
}

func (h *Handlers) SubmitStockIO(w http.ResponseWriter, r *http.Request) {
	if !requireIdempotencyKey(w, r) {
		return
	}
	outlet, ok := stockIOWriteOutlet(w, r)
	if !ok {
		return
	}
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	h.keyedMutated(w, r, keyedWrite{
		OpType: "bo.stock_io.submit", Payload: map[string]any{"id": id, "outlet": outlet},
		Unkeyed: func() error { return errKeyRequired },
		Effect: func(ctx context.Context, tx pgx.Tx) error {
			return h.Write.SubmitStockIOTx(ctx, tx, id, outlet, uid)
		},
		Outcome: stockIOOutcome(id),
		OnErr:   stockIOErr(r),
	})
}

// decodeStockIONote reads the optional note of an approve or cancel body.
func decodeStockIONote(w http.ResponseWriter, r *http.Request) (string, bool) {
	var body struct {
		Note string `json:"note"`
	}
	if err := decodeOptionalBody(r, &body); err != nil {
		writeDecodeErr(w, err)
		return "", false
	}
	if len(body.Note) > maxApprovalNoteLen {
		httpx.Err(w, http.StatusBadRequest, "invalid body")
		return "", false
	}
	return body.Note, true
}

func (h *Handlers) ApproveStockIO(w http.ResponseWriter, r *http.Request) {
	if !requireIdempotencyKey(w, r) {
		return
	}
	note, ok := decodeStockIONote(w, r)
	if !ok {
		return
	}
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	if _, ok := h.visibleStockIO(w, r, id); !ok {
		return
	}
	h.keyedMutated(w, r, keyedWrite{
		OpType: "bo.stock_io.approve", Payload: map[string]any{"id": id, "note": note},
		Unkeyed: func() error { return errKeyRequired },
		Effect: func(ctx context.Context, tx pgx.Tx) error {
			return h.Write.ApproveStockIOTx(ctx, tx, id, uid, note)
		},
		Outcome: stockIOOutcome(id),
		OnErr:   stockIOErr(r),
	})
}

func (h *Handlers) RejectStockIO(w http.ResponseWriter, r *http.Request) {
	if !requireIdempotencyKey(w, r) {
		return
	}
	if r.ContentLength == 0 { // no body at all is a missing note, not a malformed body
		httpx.Err(w, http.StatusBadRequest, "catatan penolakan wajib diisi")
		return
	}
	note, ok := decodeRejectNote(w, r)
	if !ok {
		return
	}
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	if _, ok := h.visibleStockIO(w, r, id); !ok {
		return
	}
	h.keyedMutated(w, r, keyedWrite{
		OpType: "bo.stock_io.reject", Payload: map[string]any{"id": id, "note": note},
		Unkeyed: func() error { return errKeyRequired },
		Effect: func(ctx context.Context, tx pgx.Tx) error {
			return h.Write.RejectStockIOTx(ctx, tx, id, uid, note)
		},
		Outcome: stockIOOutcome(id),
		OnErr:   stockIOErr(r),
	})
}

// CancelStockIO needs no active outlet: it acts on the document's own outlet, after the scope
// pre-read has shown the caller can see it.
func (h *Handlers) CancelStockIO(w http.ResponseWriter, r *http.Request) {
	if !requireIdempotencyKey(w, r) {
		return
	}
	note, ok := decodeStockIONote(w, r)
	if !ok {
		return
	}
	id, uid := chi.URLParam(r, "id"), callerUserID(r)
	doc, ok := h.visibleStockIO(w, r, id)
	if !ok {
		return
	}
	outlet := doc.OutletId.String()
	h.keyedMutated(w, r, keyedWrite{
		OpType: "bo.stock_io.cancel", Payload: map[string]any{"id": id, "note": note},
		Unkeyed: func() error { return errKeyRequired },
		Effect: func(ctx context.Context, tx pgx.Tx) error {
			return h.Write.CancelStockIOTx(ctx, tx, id, outlet, uid, note)
		},
		Outcome: stockIOOutcome(id),
		OnErr:   stockIOErr(r),
	})
}
