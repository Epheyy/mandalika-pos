package receiptlink

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

// TestDefaultsRenderBaselines pins that DefaultPageText renders the sample pages byte-for-byte as
// the page did before the text became editable (testdata/baseline-*.html, never regenerate).
func TestDefaultsRenderBaselines(t *testing.T) {
	render := func(status int, d PageData) string {
		rec := httptest.NewRecorder()
		RenderReceipt(rec, status, d)
		return rec.Body.String()
	}
	noSales := mockData(samplePNG)
	noSales.Salesman = ""
	bad := mockData(samplePNG)
	bad.Stars, bad.PraiseChoices, bad.ProblemChoices = FormChoices(0, []string{"ramah", "paham_produk"}, DefaultPageText())
	bad.Comment, bad.Error = "Wanginya pas.", "Pilih jumlah bintang terlebih dahulu."
	thanks := mockData(samplePNG)
	thanks.Rated, thanks.RatedStars, thanks.RatedStarRow = true, 5, StarRow(5)
	thanks.RatedTags = []string{"Ramah", "Membantu", "Paham produk", "Cepat"}
	thanks.RatedComment = "Mbak Anggun sabar sekali menjelaskan, wanginya pas."
	cases := map[string]string{
		"baseline-1-form.html":          render(200, mockData(samplePNG)),
		"baseline-1b-form-nologo.html":  render(200, mockData("")),
		"baseline-1c-form-nosales.html": render(200, noSales),
		"baseline-2-error.html":         render(400, bad),
		"baseline-3-thanks.html":        render(200, thanks),
	}
	for name, got := range cases {
		want, err := os.ReadFile("testdata/" + name)
		if err != nil {
			t.Fatal(err)
		}
		if got != string(want) {
			t.Errorf("%s differs from the baseline", name)
		}
	}
}

func TestResolve(t *testing.T) {
	var s StoredPageText
	if err := json.Unmarshal([]byte(`{"receiptTitle":"Nota","showTags":false,"bogus":1,"tagLabels":{"ramah":"Ramah & sopan","zzz":"x"}}`), &s); err != nil {
		t.Fatal(err)
	}
	got := s.Resolve()
	def := DefaultPageText()
	if got.ReceiptTitle != "Nota" || got.ShowTags || got.TagLabels["ramah"] != "Ramah & sopan" {
		t.Errorf("stored keys not applied: %+v", got)
	}
	if _, ok := got.TagLabels["zzz"]; ok || len(got.TagLabels) != 9 {
		t.Error("unknown tag code must be ignored")
	}
	if got.Greeting != def.Greeting || !got.ShowFooter || got.TagLabels["cepat"] != "Cepat" {
		t.Error("missing keys must fall back to the defaults")
	}
	if !(StoredPageText{}).Resolve().IsDefault() || !StoredFrom(def).Resolve().IsDefault() || got.IsDefault() {
		t.Error("IsDefault / StoredFrom round trip")
	}
}

func TestCleanText(t *testing.T) {
	if got := CleanText("  Halo\r\n\t dunia\x00 "); got != "Halodunia" {
		t.Errorf("CleanText = %q", got)
	}
	d := DefaultPageText()
	d.ReceiptTitle, d.TagLabels["ramah"] = " Nota\n", " Ramah\t"
	c := d.Cleaned()
	if c.ReceiptTitle != "Nota" || c.TagLabels["ramah"] != "Ramah" || d.ReceiptTitle != " Nota\n" {
		t.Error("Cleaned must clean a copy")
	}
}

func TestValidatePageText(t *testing.T) {
	rep := strings.Repeat
	cases := []struct {
		name       string
		edit       func(*PageText)
		field, msg string
	}{
		{"defaults ok", func(*PageText) {}, "", ""},
		{"title at limit", func(p *PageText) { p.ReceiptTitle = rep("a", 40) }, "", ""},
		{"title too long", func(p *PageText) { p.ReceiptTitle = rep("a", 41) }, "receiptTitle", "Judul struk maksimal 40 karakter"},
		{"title empty", func(p *PageText) { p.ReceiptTitle = " " }, "receiptTitle", "Judul struk tidak boleh kosong"},
		{"greeting too long", func(p *PageText) { p.Greeting = rep("a", 61) }, "greeting", "Sapaan maksimal 60 karakter"},
		{"greeting empty with switch on", func(p *PageText) { p.Greeting = "" }, "greeting", "Sapaan tidak boleh kosong"},
		{"greeting empty with switch off", func(p *PageText) { p.Greeting, p.ShowGreeting = "", false }, "", ""},
		{"greeting may hold pelanggan", func(p *PageText) { p.Greeting = "Hai {pelanggan}!" }, "", ""},
		{"greeting rejects sales", func(p *PageText) { p.Greeting = "Hai {sales}" }, "greeting", "Placeholder {sales} tidak dikenal"},
		{"prompt may hold sales", func(p *PageText) { p.PromptSales = "Nilai {sales}" }, "", ""},
		{"prompt rejects pelanggan", func(p *PageText) { p.PromptSales = "{pelanggan}" }, "promptSales", "Placeholder {pelanggan} tidak dikenal"},
		{"no-sales prompt rejects sales", func(p *PageText) { p.PromptNoSales = "{sales}" }, "promptNoSales", "Placeholder {sales} tidak dikenal"},
		{"footer unknown placeholder", func(p *PageText) { p.FooterText = "x {total}" }, "footerText", "Placeholder {total} tidak dikenal"},
		{"footer empty with switch off", func(p *PageText) { p.FooterText, p.ShowFooter = "", false }, "", ""},
		{"headings empty with tags off", func(p *PageText) { p.PraiseHeading, p.ProblemHeading, p.ShowTags = "", "", false }, "", ""},
		{"heading empty with tags on", func(p *PageText) { p.ProblemHeading = "" }, "problemHeading", "Judul tag 1-3 bintang tidak boleh kosong"},
		{"comment label empty with comment off", func(p *PageText) { p.CommentLabel, p.ShowComment = "", false }, "", ""},
		{"hint empty with hint off", func(p *PageText) { p.OptionalHint, p.ShowOptionalHint = "", false }, "", ""},
		{"hint empty with hint on", func(p *PageText) { p.OptionalHint = "" }, "optionalHint", "Petunjuk opsional tidak boleh kosong"},
		{"newline refused", func(p *PageText) { p.SubmitLabel = "a\nb" }, "submitLabel", "Tombol kirim harus satu baris"},
		{"line separator refused", func(p *PageText) { p.ThanksText = "a b" }, "thanksText", "Terima kasih harus satu baris"},
		{"submit too long", func(p *PageText) { p.SubmitLabel = rep("a", 31) }, "submitLabel", "Tombol kirim maksimal 30 karakter"},
		{"tag label at limit", func(p *PageText) { p.TagLabels["ramah"] = rep("é", 30) }, "", ""},
		{"tag label too long", func(p *PageText) { p.TagLabels["cepat"] = rep("a", 31) }, "tagLabels.cepat", "Label tag Cepat maksimal 30 karakter"},
		{"tag label empty", func(p *PageText) { p.TagLabels["lama_menunggu"] = "" }, "tagLabels.lama_menunggu", "Label tag Lama menunggu tidak boleh kosong"},
		{"tag label placeholder", func(p *PageText) { p.TagLabels["ramah"] = "{sales}" }, "tagLabels.ramah", "Placeholder {sales} tidak dikenal"},
	}
	for _, c := range cases {
		p := DefaultPageText()
		c.edit(&p)
		field, msg := ValidatePageText(p)
		if field != c.field || msg != c.msg {
			t.Errorf("%s: got (%q, %q), want (%q, %q)", c.name, field, msg, c.field, c.msg)
		}
	}
}

func renderText(d PageData) string {
	rec := httptest.NewRecorder()
	RenderReceipt(rec, 200, d)
	return rec.Body.String()
}

func TestEditedTextsRender(t *testing.T) {
	p := DefaultPageText()
	p.ReceiptTitle, p.Greeting, p.StarsLegend = "Nota belanja", "Selamat datang {pelanggan}", "Nilai kami"
	p.PraiseHeading, p.ProblemHeading, p.CommentLabel = "Yang bagus?", "Yang buruk?", "Catatan"
	p.OptionalHint, p.SubmitLabel, p.FooterText = "(opsional)", "Kirim", "Khusus Anda."
	p.TagLabels["ramah"] = "Ramah & sopan"
	d := mockData(samplePNG)
	d.Text, d.PromptTitle = p, PromptTitle("Anggun", p)
	d.Stars, d.PraiseChoices, d.ProblemChoices = FormChoices(0, nil, p)
	body := renderText(d)
	for _, want := range []string{
		"<title>Nota belanja MANDALIKA AEON BSD</title>", `<h2 id="struk-h">Nota belanja</h2>`,
		"Selamat datang Rina", "<legend>Nilai kami</legend>", "<legend>Yang bagus? (opsional)</legend>",
		"<legend>Yang buruk? (opsional)</legend>", "<span>Catatan (opsional)</span>",
		">Kirim</button>", `class="foot">Khusus Anda.</p>`, "Ramah &amp; sopan", "Bagaimana pelayanan Anggun?",
	} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %q", want)
		}
	}
	d.Rated, d.RatedStars, d.RatedStarRow = true, 5, StarRow(5)
	p.ThanksText = "Makasih ya"
	d.Text = p
	if !strings.Contains(renderText(d), "Makasih ya") {
		t.Error("thanks text missing")
	}
}

func TestEverySwitchOff(t *testing.T) {
	p := DefaultPageText()
	p.ShowGreeting, p.ShowSalesRow, p.ShowPayment, p.ShowTags = false, false, false, false
	p.ShowComment, p.ShowFooter = false, false
	d := mockData(samplePNG)
	d.Text = p
	body := renderText(d)
	for _, gone := range []string{"Halo, Rina", `class="hello"`, "<dt>Sales</dt>", "Pembayaran:", `class="tg `, `name="tags"`,
		`name="comment"`, "Komentar", `class="foot"`, "Tautan ini khusus"} {
		if strings.Contains(body, gone) {
			t.Errorf("%q must be hidden", gone)
		}
	}
	for _, kept := range []string{`name="stars"`, "Kirim penilaian", "Aurora Eau de Parfum", "Rp 391.500", "Bagaimana pelayanan Anggun?", "<dt>Pesanan</dt>"} {
		if !strings.Contains(body, kept) {
			t.Errorf("%q must stay", kept)
		}
	}
}

func TestOptionalHintOff(t *testing.T) {
	p := DefaultPageText()
	p.ShowOptionalHint = false
	d := mockData(samplePNG)
	d.Text = p
	body := renderText(d)
	if strings.Contains(body, "boleh dikosongkan") || !strings.Contains(body, "<legend>Apa yang berkesan?</legend>") ||
		!strings.Contains(body, "<span>Komentar</span>") {
		t.Error("hint must disappear from both headings and the comment label")
	}
}

func TestAdminTextsAreEscaped(t *testing.T) {
	p := DefaultPageText()
	p.ReceiptTitle = `<b>Nota</b> "x"`
	p.Greeting = `<i>{pelanggan}</i>`
	p.PromptSales = `Nilai {sales} "ok"`
	p.FooterText = `<script>alert(1)</script>`
	p.TagLabels["cepat"] = `<u>Cepat</u>`
	d := mockData(samplePNG)
	d.Salesman = "<script>x</script>"
	d.Text, d.PromptTitle = p, PromptTitle("<script>x</script>", p)
	d.Stars, d.PraiseChoices, d.ProblemChoices = FormChoices(0, nil, p)
	body := renderText(d)
	if strings.Contains(strings.ToLower(body), "<script") || strings.Contains(body, "<b>Nota") || strings.Contains(body, "<i>") || strings.Contains(body, "<u>") {
		t.Error("admin text produced markup")
	}
	for _, want := range []string{"&lt;b&gt;Nota&lt;/b&gt; &#34;x&#34;", "&lt;i&gt;Rina&lt;/i&gt;",
		"Nilai &lt;script&gt;x&lt;/script&gt; &#34;ok&#34;", "&lt;script&gt;alert(1)&lt;/script&gt;", "&lt;u&gt;Cepat&lt;/u&gt;"} {
		if !strings.Contains(body, want) {
			t.Errorf("missing escaped %q", want)
		}
	}
}

func TestPromptTitleAndGreeting(t *testing.T) {
	p := DefaultPageText()
	if PromptTitle("", p) != "Bagaimana pelayanan kami?" || PromptTitle("Rina", p) != "Bagaimana pelayanan Rina?" {
		t.Error("PromptTitle defaults")
	}
	if p.GreetingFor("") != "" || p.GreetingFor("Budi") != "Halo, Budi" {
		t.Error("GreetingFor")
	}
}

// TestFormatCharactersRemovedAndRefused pins that bidi overrides, zero-width characters and the BOM
// can neither reverse nor blank what the customer sees.
func TestFormatCharactersRemovedAndRefused(t *testing.T) {
	for _, r := range []rune{0x202E, 0x202A, 0x2066, 0x2069, 0x200B, 0x200D, 0xFEFF} {
		in := "Nota" + string(r) + "X"
		if got := CleanText(in); got != "NotaX" {
			t.Errorf("CleanText(%U) = %q, want NotaX", r, got)
		}
		p := DefaultPageText()
		p.ReceiptTitle = in
		if field, _ := ValidatePageText(p); field != "receiptTitle" {
			t.Errorf("ValidatePageText accepted %U in the title (field %q)", r, field)
		}
	}
	p := DefaultPageText()
	p.SubmitLabel = CleanText("\u200B")
	if field, msg := ValidatePageText(p); field != "submitLabel" || !strings.Contains(msg, "tidak boleh kosong") {
		t.Errorf("zero-width-only button text: got %q %q", field, msg)
	}
}

// TestPlaceholderLookalikeNamesStayLiteral pins one substitution per field: a salesman named
// "{pelanggan}" or a customer named "{sales}" is shown as typed.
func TestPlaceholderLookalikeNamesStayLiteral(t *testing.T) {
	text := DefaultPageText()
	if got := PromptTitle("{pelanggan}", text); got != "Bagaimana pelayanan {pelanggan}?" {
		t.Errorf("PromptTitle = %q", got)
	}
	if got := text.GreetingFor("{sales}"); got != "Halo, {sales}" {
		t.Errorf("GreetingFor = %q", got)
	}
}

// TestThanksStateFollowsSwitches pins that hidden tags and comment stay hidden after rating too.
func TestThanksStateFollowsSwitches(t *testing.T) {
	d := mockData(samplePNG)
	d.Rated, d.RatedStars, d.RatedStarRow = true, 2, StarRow(2)
	d.RatedTags, d.RatedComment = []string{"Kurang ramah"}, "Lama sekali"
	d.Text.ShowTags, d.Text.ShowComment = false, false
	rec := httptest.NewRecorder()
	RenderReceipt(rec, 200, d)
	body := rec.Body.String()
	if strings.Contains(body, "Kurang ramah") || strings.Contains(body, "Lama sekali") {
		t.Error("thank-you state shows hidden tags or comment")
	}
	if !strings.Contains(body, d.Text.ThanksText) {
		t.Error("thank-you text missing")
	}
}

// TestPageTextJSONIsCamelCase pins the wire names shared with StoredPageText and the field keys
// ValidatePageText reports.
func TestPageTextJSONIsCamelCase(t *testing.T) {
	b, err := json.Marshal(DefaultPageText())
	if err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{`"receiptTitle"`, `"showOptionalHint"`, `"submitLabel"`, `"tagLabels"`, `"footerText"`} {
		if !strings.Contains(string(b), k) {
			t.Errorf("PageText JSON lacks %s", k)
		}
	}
	var s StoredPageText
	if err := json.Unmarshal(b, &s); err != nil {
		t.Fatal(err)
	}
	if got := s.Resolve(); !got.IsDefault() {
		t.Error("PageText JSON does not round-trip through StoredPageText")
	}
}
