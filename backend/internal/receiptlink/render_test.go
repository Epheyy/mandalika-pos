package receiptlink

import (
	"html/template"
	"net/http/httptest"
	"strings"
	"testing"
)

const testLogo = template.URL("data:image/png;base64,iVBORw0KGgo=")

func TestPageLogo(t *testing.T) {
	with := sampleData()
	with.Logo = testLogo
	rec := httptest.NewRecorder()
	RenderReceipt(rec, 200, with)
	body := rec.Body.String()
	if !strings.Contains(body, `<img class="logo" src="data:image/png;base64,`) {
		t.Error("logo img missing")
	}
	if strings.Contains(body, "ZgotmplZ") {
		t.Error("data URI was rewritten to #ZgotmplZ")
	}
	rec = httptest.NewRecorder()
	RenderReceipt(rec, 200, sampleData())
	if strings.Contains(rec.Body.String(), "<img") {
		t.Error("no logo, no img")
	}
}

func TestKeptStringsAndFields(t *testing.T) {
	d := sampleData()
	d.Error = "Pilih jumlah bintang terlebih dahulu."
	rec := httptest.NewRecorder()
	RenderReceipt(rec, 400, d)
	body := rec.Body.String()
	for _, want := range []string{
		"Struk digital", "Outlet", "Waktu", "Pesanan", "Subtotal", "Diskon", "Total", "Pembayaran:",
		"Beri bintang", "Apa yang berkesan? (boleh dikosongkan)", "Komentar (boleh dikosongkan)",
		"Tautan ini khusus untuk pesanan Anda.", `name="stars"`, `name="tags"`, `name="comment"`,
		`id="s5"`, `id="t-paham_produk"`, ` required`, `role="alert"`, d.Error,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %q", want)
		}
	}
	if rec.Code != 400 {
		t.Errorf("status %d", rec.Code)
	}
}

func TestStatePages(t *testing.T) {
	for _, logo := range []template.URL{"", testLogo} {
		a, b := httptest.NewRecorder(), httptest.NewRecorder()
		RenderGone(a, logo)
		RenderGone(b, logo)
		if a.Code != 404 || a.Body.String() != b.Body.String() {
			t.Errorf("404 must be byte-identical (logo %q)", logo)
		}
		for name, rec := range map[string]*httptest.ResponseRecorder{"404": a} {
			if strings.Contains(rec.Body.String(), "ZgotmplZ") || strings.Contains(strings.ToLower(rec.Body.String()), "<script") {
				t.Errorf("%s page bad", name)
			}
		}
		if (logo != "") != strings.Contains(a.Body.String(), "<img") {
			t.Error("logo presence")
		}
	}
	lim := httptest.NewRecorder()
	RenderRateLimited(lim, testLogo)
	if lim.Code != 429 || !strings.Contains(lim.Body.String(), "Terlalu banyak permintaan") ||
		!strings.Contains(lim.Body.String(), "Tunggu sekitar satu menit, lalu buka lagi halaman ini.") ||
		!strings.Contains(lim.Body.String(), `class="btn" href=""`) {
		t.Error("429 page")
	}
	un := httptest.NewRecorder()
	RenderUnavailable(un, "")
	if un.Code != 503 || un.Header().Get("Retry-After") != "5" || !strings.Contains(un.Body.String(), "Halaman belum dapat ditampilkan") ||
		!strings.Contains(un.Body.String(), "Coba lagi sebentar lagi.") {
		t.Error("503 page")
	}
	for _, rec := range []*httptest.ResponseRecorder{lim, un} {
		h := rec.Header()
		if h.Get("Cache-Control") != "no-store" || !strings.Contains(h.Get("Content-Security-Policy"), "img-src 'self' data:") {
			t.Error("public headers missing")
		}
	}
}

func TestSalesRow(t *testing.T) {
	render := func(salesman string) string {
		d := sampleData()
		d.Salesman = salesman
		rec := httptest.NewRecorder()
		RenderReceipt(rec, 200, d)
		return rec.Body.String()
	}
	body := render("Rina Putri")
	if !strings.Contains(body, "<dt>Sales</dt><dd>Rina Putri</dd>") {
		t.Error("Sales row missing")
	}
	if strings.Index(body, "<dt>Pesanan</dt>") > strings.Index(body, "<dt>Sales</dt>") {
		t.Error("Sales row must come after Pesanan")
	}
	if esc := render(`<i>x</i>`); strings.Contains(esc, "<i>x</i>") || !strings.Contains(esc, "&lt;i&gt;x&lt;/i&gt;") {
		t.Error("salesman must be escaped")
	}
	if strings.Contains(render(""), "<dt>Sales</dt>") {
		t.Error("no salesperson, no Sales row")
	}
}

func TestTagsForBoundaries(t *testing.T) {
	for stars, wantProblem := range map[int]bool{0: false, 1: true, 2: true, 3: true, 4: false, 5: false} {
		got := TagsFor(stars)
		if (len(got) == len(ProblemTags) && got[0].Code == ProblemTags[0].Code) != wantProblem {
			t.Errorf("TagsFor(%d) problem=%v, want %v", stars, !wantProblem, wantProblem)
		}
	}
	for _, c := range []string{"kurang_ramah", "kurang_membantu", "kurang_paham_produk", "lama_menunggu", "produk_tidak_sesuai"} {
		if !IsProblemTag(c) || TagLabel(c) == "" {
			t.Errorf("%s must be a labelled problem tag", c)
		}
	}
	if IsProblemTag("ramah") || TagLabel("ramah") != "Ramah" || TagLabel("bogus") != "" {
		t.Error("praise tag classification")
	}
}

func TestRateFormGroupsAndOrder(t *testing.T) {
	d := sampleData()
	d.Stars, d.PraiseChoices, d.ProblemChoices = FormChoices(2, []string{"kurang_ramah"}, DefaultPageText())
	rec := httptest.NewRecorder()
	RenderReceipt(rec, 200, d)
	body := rec.Body.String()
	for _, want := range []string{
		"Beri bintang", "Apa yang berkesan? (boleh dikosongkan)", "Apa yang kurang? (boleh dikosongkan)",
		`class="tg tg-good"`, `class="tg tg-bad"`, `value="kurang_ramah" checked`, `id="s2" value="2" required checked`,
		"Kurang ramah", "Kurang membantu", "Kurang paham produk", "Lama menunggu", "Produk tidak sesuai",
	} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %q", want)
		}
	}
	for _, c := range []string{"ramah", "membantu", "paham_produk", "cepat", "kurang_ramah", "kurang_membantu", "kurang_paham_produk", "lama_menunggu", "produk_tidak_sesuai"} {
		if !strings.Contains(body, `id="t-`+c+`"`) {
			t.Errorf("missing checkbox t-%s", c)
		}
	}
	// The general sibling combinator needs the radios before .stars and both groups in the markup.
	radio, stars, good, bad := strings.Index(body, `id="s1"`), strings.Index(body, `class="stars"`), strings.Index(body, `class="tg tg-good"`), strings.Index(body, `class="tg tg-bad"`)
	if !(radio >= 0 && radio < stars && stars < good && good < bad) {
		t.Errorf("order radios %d, stars %d, good %d, bad %d", radio, stars, good, bad)
	}
	if strings.Contains(strings.ToLower(body), "<script") || strings.Contains(body, " onclick") || strings.Contains(body, ":has(") {
		t.Error("no script, no inline handler, no :has()")
	}
	if !strings.Contains(body, "#s3:checked~.tg-bad") || !strings.Contains(body, "#s4:checked~.tg-good") {
		t.Error("group switch CSS missing")
	}
}

func TestPublicCSPUnchanged(t *testing.T) {
	rec := httptest.NewRecorder()
	SetPublicHeaders(rec)
	const want = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
	if got := rec.Header().Get("Content-Security-Policy"); got != want {
		t.Errorf("CSP changed: %q", got)
	}
}
