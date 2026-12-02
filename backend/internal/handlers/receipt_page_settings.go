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

// receiptPageDraft is the body of PUT and preview. Text decodes into pointer fields so an omitted key
// keeps its default; the version is a pointer so an omitted one is refused instead of read as 0.
type receiptPageDraft struct {
	Text    receiptlink.StoredPageText `json:"text"`
	Version *int                       `json:"version"`
	Rated   bool                       `json:"rated"`
}

// cleanPageText resolves an edited text onto the defaults, cleans and validates it. The result is the
// complete canonical text: unknown tag codes are dropped and missing ones take their default. On
// failure it writes the 400.
func cleanPageText(w http.ResponseWriter, in receiptlink.StoredPageText) (receiptlink.PageText, bool) {
	t := receiptlink.StoredFrom(in.Resolve().Cleaned()).Resolve()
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
	var in receiptPageDraft
	if err := httpx.Decode(r, &in); err != nil || in.Version == nil {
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
	version, err := h.Write.UpdateReceiptPageSettings(r.Context(), stored, *in.Version)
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
	var in receiptPageDraft
	if err := httpx.Decode(r, &in); err != nil {
		httpx.Err(w, http.StatusBadRequest, msgReceiptPageBadBody)
		return
	}
	t, ok := cleanPageText(w, in.Text)
	if !ok {
		return
	}
	logoURL, brand := h.previewBrand(r.Context())
	page := receiptlink.SamplePage(t, h.receiptLogo.DataURI(r.Context(), logoURL), in.Rated)
	if brand != "" {
		page.Brand = brand
	}
	html, err := receiptlink.ReceiptHTML(page)
	if err != nil {
		writeErr(w, r, http.StatusInternalServerError, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, api.ReceiptPagePreview{Html: html})
}

// previewBrand reads the Dokumen logo and brand name for the preview. A failed read renders the page
// without a logo and with the sample outlet name as the brand (never a 500).
func (h *Handlers) previewBrand(ctx context.Context) (logoURL, brand string) {
	read := h.receiptBrandRead
	if read == nil && h.Repo != nil {
		read = h.Repo.ReceiptBrand
	}
	if read == nil {
		return "", ""
	}
	logoURL, brand, err := read(ctx)
	if err != nil {
		slog.Error("receipt preview brand read failed, rendering without logo", "err", err)
		return "", ""
	}
	return logoURL, brand
}
