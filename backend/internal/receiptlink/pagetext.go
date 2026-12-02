package receiptlink

import (
	"fmt"
	"reflect"
	"strings"
	"unicode"
	"unicode/utf8"
)

// PageText is every admin-editable text and switch of the public receipt page. Texts are plain
// text: they reach the page only through html/template escaping.
type PageText struct {
	ReceiptTitle     string            `json:"receiptTitle"` // <h2> and the <title> prefix
	Greeting         string            `json:"greeting"`     // may hold {pelanggan}
	ShowGreeting     bool              `json:"showGreeting"`
	ShowSalesRow     bool              `json:"showSalesRow"`
	ShowPayment      bool              `json:"showPayment"`
	PromptSales      string            `json:"promptSales"` // may hold {sales}
	PromptNoSales    string            `json:"promptNoSales"`
	StarsLegend      string            `json:"starsLegend"`
	PraiseHeading    string            `json:"praiseHeading"`
	ProblemHeading   string            `json:"problemHeading"`
	ShowTags         bool              `json:"showTags"`
	CommentLabel     string            `json:"commentLabel"`
	ShowComment      bool              `json:"showComment"`
	OptionalHint     string            `json:"optionalHint"` // appended to both tag headings and the comment label
	ShowOptionalHint bool              `json:"showOptionalHint"`
	SubmitLabel      string            `json:"submitLabel"`
	ThanksText       string            `json:"thanksText"`
	FooterText       string            `json:"footerText"`
	ShowFooter       bool              `json:"showFooter"`
	TagLabels        map[string]string `json:"tagLabels"` // tag code -> label, all nine codes
}

// Placeholders a page text may hold, per field.
const (
	PlaceholderCustomer = "{pelanggan}"
	PlaceholderSales    = "{sales}"
)

// TagLabelMaxRunes is the longest tag label.
const TagLabelMaxRunes = 30

// DefaultPageText is today's page copy, every section shown.
func DefaultPageText() PageText {
	labels := make(map[string]string, len(PraiseTags)+len(ProblemTags))
	for _, set := range [][]Tag{PraiseTags, ProblemTags} {
		for _, t := range set {
			labels[t.Code] = t.Label
		}
	}
	return PageText{
		ReceiptTitle: "Struk digital", Greeting: "Halo, {pelanggan}", ShowGreeting: true,
		ShowSalesRow: true, ShowPayment: true,
		PromptSales: "Bagaimana pelayanan {sales}?", PromptNoSales: "Bagaimana pelayanan kami?",
		StarsLegend: "Beri bintang", PraiseHeading: "Apa yang berkesan?", ProblemHeading: "Apa yang kurang?",
		ShowTags: true, CommentLabel: "Komentar", ShowComment: true,
		OptionalHint: "(boleh dikosongkan)", ShowOptionalHint: true,
		SubmitLabel: "Kirim penilaian", ThanksText: "Terima kasih, penilaian sudah diterima",
		FooterText: "Tautan ini khusus untuk pesanan Anda.", ShowFooter: true,
		TagLabels: labels,
	}
}

// IsDefault reports whether t equals DefaultPageText.
func (t PageText) IsDefault() bool { return reflect.DeepEqual(t, DefaultPageText()) }

// TagLabel is the label of a tag code under this text; a code missing from TagLabels falls back to
// the default label ("" when the code is unknown).
func (t PageText) TagLabel(code string) string {
	if l, ok := t.TagLabels[code]; ok {
		return l
	}
	return TagLabel(code)
}

// GreetingFor is the greeting line for a customer's first name ("" when the greeting is off or
// there is no name).
func (t PageText) GreetingFor(firstName string) string {
	if !t.ShowGreeting || firstName == "" {
		return ""
	}
	return strings.ReplaceAll(t.Greeting, PlaceholderCustomer, firstName)
}

// PromptTitle is the heading of the rating card: PromptSales with {sales} replaced by the
// salesperson's name, or PromptNoSales when there is none. Plain string replacement; the result is
// escaped by html/template like any text.
func PromptTitle(salesman string, t PageText) string {
	if salesman == "" {
		return t.PromptNoSales
	}
	return strings.ReplaceAll(t.PromptSales, PlaceholderSales, salesman)
}

// WithHint is a tag heading or the comment label: the text, plus the optional hint when it is on.
func (t PageText) WithHint(text string) string {
	if t.ShowOptionalHint && t.OptionalHint != "" {
		return text + " " + t.OptionalHint
	}
	return text
}

// StoredPageText is the JSON shape kept in the database. Every field is optional; a missing key
// falls back to the default, so fields added later need no migration.
type StoredPageText struct {
	ReceiptTitle     *string           `json:"receiptTitle,omitempty"`
	Greeting         *string           `json:"greeting,omitempty"`
	ShowGreeting     *bool             `json:"showGreeting,omitempty"`
	ShowSalesRow     *bool             `json:"showSalesRow,omitempty"`
	ShowPayment      *bool             `json:"showPayment,omitempty"`
	PromptSales      *string           `json:"promptSales,omitempty"`
	PromptNoSales    *string           `json:"promptNoSales,omitempty"`
	StarsLegend      *string           `json:"starsLegend,omitempty"`
	PraiseHeading    *string           `json:"praiseHeading,omitempty"`
	ProblemHeading   *string           `json:"problemHeading,omitempty"`
	ShowTags         *bool             `json:"showTags,omitempty"`
	CommentLabel     *string           `json:"commentLabel,omitempty"`
	ShowComment      *bool             `json:"showComment,omitempty"`
	OptionalHint     *string           `json:"optionalHint,omitempty"`
	ShowOptionalHint *bool             `json:"showOptionalHint,omitempty"`
	SubmitLabel      *string           `json:"submitLabel,omitempty"`
	ThanksText       *string           `json:"thanksText,omitempty"`
	FooterText       *string           `json:"footerText,omitempty"`
	ShowFooter       *bool             `json:"showFooter,omitempty"`
	TagLabels        map[string]string `json:"tagLabels,omitempty"`
}

// Resolve fills every missing key from the defaults. Unknown tag codes are ignored (unknown JSON
// keys are dropped by the decoder).
func (s StoredPageText) Resolve() PageText {
	t := DefaultPageText()
	str := func(dst *string, src *string) {
		if src != nil {
			*dst = *src
		}
	}
	flag := func(dst *bool, src *bool) {
		if src != nil {
			*dst = *src
		}
	}
	str(&t.ReceiptTitle, s.ReceiptTitle)
	str(&t.Greeting, s.Greeting)
	flag(&t.ShowGreeting, s.ShowGreeting)
	flag(&t.ShowSalesRow, s.ShowSalesRow)
	flag(&t.ShowPayment, s.ShowPayment)
	str(&t.PromptSales, s.PromptSales)
	str(&t.PromptNoSales, s.PromptNoSales)
	str(&t.StarsLegend, s.StarsLegend)
	str(&t.PraiseHeading, s.PraiseHeading)
	str(&t.ProblemHeading, s.ProblemHeading)
	flag(&t.ShowTags, s.ShowTags)
	str(&t.CommentLabel, s.CommentLabel)
	flag(&t.ShowComment, s.ShowComment)
	str(&t.OptionalHint, s.OptionalHint)
	flag(&t.ShowOptionalHint, s.ShowOptionalHint)
	str(&t.SubmitLabel, s.SubmitLabel)
	str(&t.ThanksText, s.ThanksText)
	str(&t.FooterText, s.FooterText)
	flag(&t.ShowFooter, s.ShowFooter)
	for code, label := range s.TagLabels {
		if _, known := t.TagLabels[code]; known {
			t.TagLabels[code] = label
		}
	}
	return t
}

// StoredFrom is the complete stored form of a text (every key present).
func StoredFrom(t PageText) StoredPageText {
	labels := make(map[string]string, len(t.TagLabels))
	for k, v := range t.TagLabels {
		labels[k] = v
	}
	return StoredPageText{
		ReceiptTitle: &t.ReceiptTitle, Greeting: &t.Greeting, ShowGreeting: &t.ShowGreeting,
		ShowSalesRow: &t.ShowSalesRow, ShowPayment: &t.ShowPayment,
		PromptSales: &t.PromptSales, PromptNoSales: &t.PromptNoSales, StarsLegend: &t.StarsLegend,
		PraiseHeading: &t.PraiseHeading, ProblemHeading: &t.ProblemHeading, ShowTags: &t.ShowTags,
		CommentLabel: &t.CommentLabel, ShowComment: &t.ShowComment,
		OptionalHint: &t.OptionalHint, ShowOptionalHint: &t.ShowOptionalHint,
		SubmitLabel: &t.SubmitLabel, ThanksText: &t.ThanksText,
		FooterText: &t.FooterText, ShowFooter: &t.ShowFooter, TagLabels: labels,
	}
}

// bannedRune is a character an admin text may not hold: control characters (newlines and tabs
// included), the line/paragraph separators U+2028/2029 and format characters (Unicode Cf: bidi
// overrides U+202A-202E and U+2066-2069, zero-width U+200B-200F, U+FEFF), which could reverse or
// blank what the customer sees.
func bannedRune(r rune) bool {
	return unicode.IsControl(r) || r == 0x2028 || r == 0x2029 || unicode.Is(unicode.Cf, r)
}

// CleanText makes an admin text one plain line: invalid UTF-8 and banned characters are removed,
// then spaces are trimmed.
func CleanText(s string) string {
	s = strings.ToValidUTF8(s, "")
	s = strings.Map(func(r rune) rune {
		if bannedRune(r) {
			return -1
		}
		return r
	}, s)
	return strings.TrimSpace(s)
}

// Cleaned is t with CleanText applied to every text and tag label.
func (t PageText) Cleaned() PageText {
	out := t
	for _, p := range []*string{&out.ReceiptTitle, &out.Greeting, &out.PromptSales, &out.PromptNoSales,
		&out.StarsLegend, &out.PraiseHeading, &out.ProblemHeading, &out.CommentLabel, &out.OptionalHint,
		&out.SubmitLabel, &out.ThanksText, &out.FooterText} {
		*p = CleanText(*p)
	}
	out.TagLabels = make(map[string]string, len(t.TagLabels))
	for k, v := range t.TagLabels {
		out.TagLabels[k] = CleanText(v)
	}
	return out
}

// textRule is one validated text field.
type textRule struct {
	field, label string // JSON key and the Bahasa Indonesia name
	max          int
	value        string
	required     bool   // empty is refused
	allow        string // the one placeholder this field may hold ("" = none)
}

// ValidatePageText returns the JSON key of the first bad field and a Bahasa Indonesia message, or
// "", "" when the text is usable. The caller cleans first (Cleaned); a newline or control character
// left in a text is refused.
func ValidatePageText(t PageText) (field, msg string) {
	rules := []textRule{
		{"receiptTitle", "Judul struk", 40, t.ReceiptTitle, true, ""},
		{"greeting", "Sapaan", 60, t.Greeting, t.ShowGreeting, PlaceholderCustomer},
		{"promptSales", "Pertanyaan (dengan sales)", 80, t.PromptSales, true, PlaceholderSales},
		{"promptNoSales", "Pertanyaan (tanpa sales)", 80, t.PromptNoSales, true, ""},
		{"starsLegend", "Judul bintang", 40, t.StarsLegend, true, ""},
		{"praiseHeading", "Judul tag 4-5 bintang", 60, t.PraiseHeading, t.ShowTags, ""},
		{"problemHeading", "Judul tag 1-3 bintang", 60, t.ProblemHeading, t.ShowTags, ""},
		{"commentLabel", "Komentar", 40, t.CommentLabel, t.ShowComment, ""},
		{"optionalHint", "Petunjuk opsional", 40, t.OptionalHint, t.ShowOptionalHint, ""},
		{"submitLabel", "Tombol kirim", 30, t.SubmitLabel, true, ""},
		{"thanksText", "Terima kasih", 80, t.ThanksText, true, ""},
		{"footerText", "Teks kaki", 120, t.FooterText, t.ShowFooter, ""},
	}
	for _, set := range [][]Tag{PraiseTags, ProblemTags} {
		for _, tag := range set {
			rules = append(rules, textRule{"tagLabels." + tag.Code, "Label tag " + tag.Label, TagLabelMaxRunes, t.TagLabel(tag.Code), true, ""})
		}
	}
	for _, r := range rules {
		if m := r.check(); m != "" {
			return r.field, m
		}
	}
	return "", ""
}

func (r textRule) check() string {
	if strings.IndexFunc(r.value, bannedRune) >= 0 || !utf8.ValidString(r.value) {
		return r.label + " harus satu baris"
	}
	if strings.TrimSpace(r.value) == "" {
		if r.required {
			return r.label + " tidak boleh kosong"
		}
		return ""
	}
	if utf8.RuneCountInString(r.value) > r.max {
		return fmt.Sprintf("%s maksimal %d karakter", r.label, r.max)
	}
	for _, m := range placeholderRE.FindAllString(r.value, -1) {
		if m != r.allow {
			return "Placeholder " + m + " tidak dikenal"
		}
	}
	return ""
}
