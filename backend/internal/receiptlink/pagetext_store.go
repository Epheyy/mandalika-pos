package receiptlink

import (
	"bytes"
	"encoding/json"
	"fmt"
	"html/template"
)

// ParseStored turns the stored JSON (app_settings.receipt_page) into the page text. Empty input is
// the defaults. A value that does not decode as an object, or whose resolved text fails
// ValidatePageText, is an error and the returned text is DefaultPageText, so a caller that only
// logs the error still renders the defaults.
func ParseStored(raw []byte) (PageText, error) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return DefaultPageText(), nil
	}
	var s StoredPageText
	if err := json.Unmarshal(raw, &s); err != nil {
		return DefaultPageText(), fmt.Errorf("decode stored page text: %w", err)
	}
	t := s.Resolve()
	if field, msg := ValidatePageText(t); field != "" {
		return DefaultPageText(), fmt.Errorf("stored page text invalid (%s): %s", field, msg)
	}
	return t, nil
}

// SamplePage is the page the Backoffice preview shows: fixed sample data (customer Rina, salesperson
// Anggun, two items), never a real order. rated selects the thank-you state.
func SamplePage(text PageText, logo template.URL, rated bool) PageData {
	stars, praise, problem := FormChoices(0, nil, text)
	d := PageData{
		Logo: logo, Brand: "MANDALIKA AEON BSD", Outlet: "MANDALIKA AEON BSD", FirstName: "Rina",
		OrderNumber: "BSD-AA0004", Salesman: "Anggun", When: "27 Nov 2026, 12:17",
		Lines: []Line{
			{Name: "Aurora Eau de Parfum", Variant: "50 ml", Qty: 1, Subtotal: "Rp 285.000"},
			{Name: "Sakura Body Mist", Variant: "100 ml", Qty: 2, Subtotal: "Rp 150.000"},
		},
		Subtotal: "Rp 435.000", Discount: "-Rp 43.500", Total: "Rp 391.500", Payment: "QRIS",
		PromptTitle: PromptTitle("Anggun", text), Stars: stars, PraiseChoices: praise, ProblemChoices: problem,
		Text: text,
	}
	if rated {
		d.Rated, d.RatedStars, d.RatedStarRow = true, 5, StarRow(5)
		d.RatedTags = []string{text.TagLabel("ramah"), text.TagLabel("membantu")}
		d.RatedComment = "Wanginya pas, terima kasih."
	}
	return d
}

// ReceiptHTML renders the receipt page to a string with the same template as RenderReceipt.
func ReceiptHTML(d PageData) (string, error) {
	var buf bytes.Buffer
	if err := tmpl.ExecuteTemplate(&buf, "page.html", d); err != nil {
		return "", fmt.Errorf("render receipt page: %w", err)
	}
	return buf.String(), nil
}
