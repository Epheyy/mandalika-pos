package receiptlink

import (
	"strings"
	"testing"
)

func TestParseStored(t *testing.T) {
	def := DefaultPageText()
	if got, err := ParseStored(nil); err != nil || !got.IsDefault() {
		t.Fatalf("nil: %v %v", err, got)
	}
	got, err := ParseStored([]byte(`{"optionalHint":"","showOptionalHint":false,"unknownKey":1,"tagLabels":{"ramah":"Ramah & sopan","nope":"x"}}`))
	if err != nil {
		t.Fatal(err)
	}
	if got.ShowOptionalHint || got.TagLabels["ramah"] != "Ramah & sopan" || got.Greeting != def.Greeting {
		t.Fatalf("partial object not resolved: %+v", got)
	}
	if _, ok := got.TagLabels["nope"]; ok {
		t.Fatal("unknown tag code kept")
	}
	for _, bad := range []string{`[]`, `"x"`, `{"receiptTitle":`, `{"receiptTitle":"` + strings.Repeat("a", 41) + `"}`, `{"greeting":"Halo {x}"}`} {
		got, err := ParseStored([]byte(bad))
		if err == nil || !got.IsDefault() {
			t.Errorf("%.30q: want error and defaults, got %v %v", bad, err, got.IsDefault())
		}
	}
}

func TestSamplePageRenders(t *testing.T) {
	text := DefaultPageText()
	text.ReceiptTitle = "<b>Struk</b>"
	html, err := ReceiptHTML(SamplePage(text, "", false))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(html, "<b>Struk</b>") || !strings.Contains(html, "&lt;b&gt;Struk") || strings.Contains(html, "<script") {
		t.Fatal("title must be escaped and the page script free")
	}
	if !strings.Contains(html, "Rina") || !strings.Contains(html, "Anggun") {
		t.Fatal("sample data missing")
	}
	rated, err := ReceiptHTML(SamplePage(text, "", true))
	if err != nil || !strings.Contains(rated, text.ThanksText) {
		t.Fatalf("rated state: %v", err)
	}
}
