package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/httpx"
	"github.com/mandalika/pos-backend/internal/receiptlink"
	"github.com/mandalika/pos-backend/internal/write"
)

const (
	receiptPreviewMaxBytes = 16 << 10
	msgReceiptPageStale    = "Pengaturan diubah orang lain. Muat ulang."
	msgReceiptPageBadBody  = "Permintaan tidak valid."
)

// pageTextOrDefault decodes the stored page text; a value that does not decode or validate renders
// the defaults (logged, never a 500).
func pageTextOrDefault(raw []byte) receiptlink.PageText {
	t, err := receiptlink.ParseStored(raw)
	if err != nil {
		slog.Warn("stored receipt page text ignored, using defaults", "err", err)
	}
	return t
}

// currentPageText loads the saved page text for a request that only needs the labels.
func (h *Handlers) currentPageText(ctx context.Context) receiptlink.PageText {
	raw, _, err := h.Repo.ReceiptPageSettings(ctx)
	if err != nil {
		slog.Error("receipt page settings read failed, using defaults", "err", err)
		return receiptlink.DefaultPageText()
	}
	return pageTextOrDefault(raw)
}

func apiPageText(t receiptlink.PageText) api.ReceiptPageText {
	labels := make(map[string]string, len(t.TagLabels))
	for k, v := range t.TagLabels {
		labels[k] = v
	}
	return api.ReceiptPageText{
		ReceiptTitle: t.ReceiptTitle, Greeting: t.Greeting, ShowGreeting: t.ShowGreeting,
		ShowSalesRow: t.ShowSalesRow, ShowPayment: t.ShowPayment,
		PromptSales: t.PromptSales, PromptNoSales: t.PromptNoSales, StarsLegend: t.StarsLegend,
		PraiseHeading: t.PraiseHeading, ProblemHeading: t.ProblemHeading, ShowTags: t.ShowTags,
		CommentLabel: t.CommentLabel, ShowComment: t.ShowComment,
		OptionalHint: t.OptionalHint, ShowOptionalHint: t.ShowOptionalHint,
		SubmitLabel: t.SubmitLabel, ThanksText: t.ThanksText,
		FooterText: t.FooterText, ShowFooter: t.ShowFooter, TagLabels: labels,
	}
}

func pageTextFromAPI(a api.ReceiptPageText) receiptlink.PageText {
	return receiptlink.PageText{
		ReceiptTitle: a.ReceiptTitle, Greeting: a.Greeting, ShowGreeting: a.ShowGreeting,
		ShowSalesRow: a.ShowSalesRow, ShowPayment: a.ShowPayment,
		PromptSales: a.PromptSales, PromptNoSales: a.PromptNoSales, StarsLegend: a.StarsLegend,
		PraiseHeading: a.PraiseHeading, ProblemHeading: a.ProblemHeading, ShowTags: a.ShowTags,
		CommentLabel: a.CommentLabel, ShowComment: a.ShowComment,
		OptionalHint: a.OptionalHint, ShowOptionalHint: a.ShowOptionalHint,
		SubmitLabel: a.SubmitLabel, ThanksText: a.ThanksText,
		FooterText: a.FooterText, ShowFooter: a.ShowFooter, TagLabels: a.TagLabels,
	}
}

// cleanPageText cleans and validates an edited text. The result is the complete canonical text:
// unknown tag codes are dropped and missing ones take their default. On failure it writes the 400.
func cleanPageText(w http.ResponseWriter, in api.ReceiptPageText) (receiptlink.PageText, bool) {
	t := receiptlink.StoredFrom(pageTextFromAPI(in).Cleaned()).Resolve()
	if _, msg := receiptlink.ValidatePageText(t); msg != "" {
		httpx.Err(w, http.StatusBadRequest, msg)
		return t, false
	}
	return t, true
}

func receiptPageSettingsView(t receiptlink.PageText, version int) api.ReceiptPageSettings {
	return api.ReceiptPageSettings{
		Text: apiPageText(t), Defaults: apiPageText(receiptlink.DefaultPageText()), Version: version,
		IsDefault: t.IsDefault(), Placeholders: []string{receiptlink.PlaceholderCustomer, receiptlink.PlaceholderSales},
	}
}

// GetReceiptPageSettings is GET /settings/receipt-page.
func (h *Handlers) GetReceiptPageSettings(w http.ResponseWriter, r *http.Request) {
	raw, version, err := h.Repo.ReceiptPageSettings(r.Context())
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, receiptPageSettingsView(pageTextOrDefault(raw), version))
}

// UpdateReceiptPageSettings is PUT /settings/receipt-page. Only the cleaned, validated, canonical
// text is stored (never the request body); text equal to the defaults stores NULL.
func (h *Handlers) UpdateReceiptPageSettings(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, receiptPreviewMaxBytes)
	var in api.ReceiptPageSaveRequest
	if err := httpx.Decode(r, &in); err != nil {
		httpx.Err(w, http.StatusBadRequest, msgReceiptPageBadBody)
		return
	}
	t, ok := cleanPageText(w, in.Text)
	if !ok {
		return
	}
	var stored []byte
	if !t.IsDefault() {
		b, err := json.Marshal(receiptlink.StoredFrom(t))
		if err != nil {
			writeErr(w, r, http.StatusInternalServerError, err)
			return
		}
		stored = b
	}
	version, err := h.Write.UpdateReceiptPageSettings(r.Context(), stored, in.Version)
	if errors.Is(err, write.ErrReceiptPageStale) {
		httpx.Err(w, http.StatusConflict, msgReceiptPageStale)
		return
	}
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, receiptPageSettingsView(t, version))
}

// PreviewReceiptPage is POST /settings/receipt-page/preview: the real public template rendered from
// an unsaved draft with fixed sample data. It reads no order or customer.
func (h *Handlers) PreviewReceiptPage(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, receiptPreviewMaxBytes)
	var in api.ReceiptPagePreviewRequest
	if err := httpx.Decode(r, &in); err != nil {
		httpx.Err(w, http.StatusBadRequest, msgReceiptPageBadBody)
		return
	}
	t, ok := cleanPageText(w, in.Text)
	if !ok {
		return
	}
	html, err := receiptlink.ReceiptHTML(receiptlink.SamplePage(t, h.receiptLogo.Peek(), in.Rated))
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, api.ReceiptPagePreview{Html: html})
}
