package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/mandalika/pos-backend/internal/api"
	"github.com/mandalika/pos-backend/internal/auth"
	"github.com/mandalika/pos-backend/internal/config"
	mw "github.com/mandalika/pos-backend/internal/middleware"
	"github.com/mandalika/pos-backend/internal/receiptlink"
)

// receiptPageRouter wires the three routes behind auth + manage_settings, as server.go does. The
// preview and the validation failures never reach the database, so Repo and Write stay nil.
func receiptPageRouter(secret []byte) http.Handler {
	h := &Handlers{}
	r := chi.NewRouter()
	r.Group(func(r chi.Router) {
		r.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}), mw.RequirePermission("manage_settings"))
		r.Put("/settings/receipt-page", h.UpdateReceiptPageSettings)
		r.Post("/settings/receipt-page/preview", h.PreviewReceiptPage)
	})
	return r
}

func receiptPageDo(t *testing.T, router http.Handler, secret []byte, method, path, body string, perms ...string) *httptest.ResponseRecorder {
	t.Helper()
	tok, err := auth.IssueAccess(secret, time.Hour, "00000000-0000-4000-8f88-0000000000b4", "manager", "", perms)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+tok)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func previewBody(t *testing.T, mutate func(*api.ReceiptPageText), rated bool) string {
	t.Helper()
	text := apiPageText(receiptlink.DefaultPageText())
	if mutate != nil {
		mutate(&text)
	}
	b, err := json.Marshal(api.ReceiptPagePreviewRequest{Text: text, Rated: rated})
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestReceiptPagePreview(t *testing.T) {
	secret := []byte("RECEIPT-PAGE-SYNTHETIC-SECRET-0123456789")
	router := receiptPageRouter(secret)
	const path = "/settings/receipt-page/preview"

	if rec := receiptPageDo(t, router, secret, http.MethodPost, path, previewBody(t, nil, false), "view_reports"); rec.Code != 403 {
		t.Fatalf("without manage_settings = %d", rec.Code)
	}

	rec := receiptPageDo(t, router, secret, http.MethodPost, path, previewBody(t, func(a *api.ReceiptPageText) {
		a.ReceiptTitle = "<b>Struk</b> \"x\""
		a.PromptSales = "Bagaimana {sales}?"
		a.ShowOptionalHint = false
		a.ShowFooter = false
	}, false), "manage_settings")
	if rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("preview = %d cache=%q", rec.Code, rec.Header().Get("Cache-Control"))
	}
	var out api.ReceiptPagePreview
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.Html, "<script") || strings.Contains(out.Html, "<b>Struk</b>") || !strings.Contains(out.Html, "&lt;b&gt;Struk&lt;/b&gt;") {
		t.Fatal("preview must escape the title and hold no script")
	}
	if !strings.Contains(out.Html, "Bagaimana Anggun?") || strings.Contains(out.Html, "boleh dikosongkan") || strings.Contains(out.Html, "Tautan ini khusus") {
		t.Fatal("preview must apply the draft (sales name, hint off, footer off)")
	}

	rated := receiptPageDo(t, router, secret, http.MethodPost, path, previewBody(t, nil, true), "manage_settings")
	if rated.Code != 200 || !strings.Contains(rated.Body.String(), "penilaian sudah diterima") {
		t.Fatalf("rated preview = %d", rated.Code)
	}

	// Unknown placeholders and oversize bodies are refused.
	bad := receiptPageDo(t, router, secret, http.MethodPost, path, previewBody(t, func(a *api.ReceiptPageText) { a.Greeting = "Halo {nama}" }, false), "manage_settings")
	if bad.Code != 400 || !strings.Contains(bad.Body.String(), "Placeholder {nama} tidak dikenal") {
		t.Fatalf("unknown placeholder = %d %s", bad.Code, bad.Body)
	}
	big := receiptPageDo(t, router, secret, http.MethodPost, path, previewBody(t, func(a *api.ReceiptPageText) { a.FooterText = strings.Repeat("a", 17<<10) }, false), "manage_settings")
	if big.Code != 400 || !strings.Contains(big.Body.String(), "Permintaan tidak valid.") {
		t.Fatalf("over 16 KiB = %d %s", big.Code, big.Body)
	}
}

func TestReceiptPagePreviewOmittedKeysKeepDefaults(t *testing.T) {
	secret := []byte("RECEIPT-PAGE-SYNTHETIC-SECRET-0123456789")
	router := receiptPageRouter(secret)
	rec := receiptPageDo(t, router, secret, http.MethodPost, "/settings/receipt-page/preview", `{"text":{"showFooter":false}}`, "manage_settings")
	if rec.Code != 200 {
		t.Fatalf("preview = %d %s", rec.Code, rec.Body)
	}
	var out api.ReceiptPagePreview
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.Html, "Tautan ini khusus") || !strings.Contains(out.Html, "boleh dikosongkan") {
		t.Fatal("explicit false must apply and an omitted switch must keep its default (hint on)")
	}
}

func TestReceiptPagePreviewBrand(t *testing.T) {
	secret := []byte("RECEIPT-PAGE-SYNTHETIC-SECRET-0123456789")
	body := previewBody(t, nil, false)
	run := func(read func(context.Context) (string, string, error)) string {
		h := &Handlers{receiptBrandRead: read}
		r := chi.NewRouter()
		r.Group(func(r chi.Router) {
			r.Use(mw.RequireAuth(&config.Config{AccessSecret: secret}), mw.RequirePermission("manage_settings"))
			r.Post("/p", h.PreviewReceiptPage)
		})
		rec := receiptPageDo(t, r, secret, http.MethodPost, "/p", body, "manage_settings")
		if rec.Code != 200 {
			t.Fatalf("preview = %d %s", rec.Code, rec.Body)
		}
		return rec.Body.String()
	}
	if got := run(func(context.Context) (string, string, error) { return "", "FLAMBOYAN", nil }); !strings.Contains(got, "FLAMBOYAN") {
		t.Fatal("preview must show documents_brand_name")
	}
	got := run(func(context.Context) (string, string, error) { return "", "", errors.New("db down") })
	if strings.Contains(got, "FLAMBOYAN") || !strings.Contains(got, "MANDALIKA AEON BSD") {
		t.Fatal("a failed read must fall back to the sample outlet name, not 500")
	}
}

func TestReceiptPageSaveValidation(t *testing.T) {
	secret := []byte("RECEIPT-PAGE-SYNTHETIC-SECRET-0123456789")
	router := receiptPageRouter(secret)
	put := func(mutate func(*api.ReceiptPageText), perms ...string) *httptest.ResponseRecorder {
		text := apiPageText(receiptlink.DefaultPageText())
		mutate(&text)
		b, _ := json.Marshal(api.ReceiptPageSaveRequest{Text: text, Version: 0})
		return receiptPageDo(t, router, secret, http.MethodPut, "/settings/receipt-page", string(b), perms...)
	}
	if rec := put(func(*api.ReceiptPageText) {}, "view_reports"); rec.Code != 403 {
		t.Fatalf("without manage_settings = %d", rec.Code)
	}
	cases := []struct {
		name   string
		mutate func(*api.ReceiptPageText)
		want   string
	}{
		{"too long", func(a *api.ReceiptPageText) { a.ReceiptTitle = strings.Repeat("a", 41) }, "Judul struk maksimal 40 karakter"},
		{"empty", func(a *api.ReceiptPageText) { a.SubmitLabel = "  " }, "Tombol kirim tidak boleh kosong"},
		{"placeholder", func(a *api.ReceiptPageText) { a.FooterText = "Halo {sales}" }, "Placeholder {sales} tidak dikenal"},
		{"tag label", func(a *api.ReceiptPageText) { a.TagLabels["ramah"] = strings.Repeat("a", 31) }, "maksimal 30 karakter"},
	}
	for _, c := range cases {
		rec := put(c.mutate, "manage_settings")
		if rec.Code != 400 || !strings.Contains(rec.Body.String(), c.want) {
			t.Errorf("%s = %d %s", c.name, rec.Code, rec.Body)
		}
	}
	const badBody = "Permintaan tidak valid."
	for name, body := range map[string]string{
		"unknown top-level key": `{"text":{},"version":0,"extra":1}`,
		"omitted version":       `{"text":{}}`,
		"over 16 KiB":           `{"text":{"footerText":"` + strings.Repeat("a", 17<<10) + `"},"version":0}`,
	} {
		rec := receiptPageDo(t, router, secret, http.MethodPut, "/settings/receipt-page", body, "manage_settings")
		if rec.Code != 400 || !strings.Contains(rec.Body.String(), badBody) {
			t.Errorf("%s = %d %s", name, rec.Code, rec.Body)
		}
	}
}

func TestPageTextOrDefaultFallsBack(t *testing.T) {
	if got := pageTextOrDefault([]byte(`{"receiptTitle":"` + strings.Repeat("x", 99) + `"}`)); !got.IsDefault() {
		t.Fatal("invalid stored text must fall back to defaults")
	}
	if got := pageTextOrDefault([]byte(`{"optionalHint":"","showOptionalHint":false}`)); got.ShowOptionalHint {
		t.Fatal("valid stored text must apply")
	}
}
