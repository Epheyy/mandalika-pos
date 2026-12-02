package handlers

import (
	"reflect"
	"testing"

	"github.com/mandalika/pos-backend/internal/read"
	"github.com/mandalika/pos-backend/internal/receiptlink"
)

func TestCleanRatingTagsByStars(t *testing.T) {
	cases := []struct {
		name  string
		in    []string
		stars int
		want  []string
	}{
		{"low star drops praise", []string{"kurang_ramah", "ramah", "lama_menunggu"}, 2, []string{"kurang_ramah", "lama_menunggu"}},
		{"high star drops problem", []string{"kurang_ramah", "cepat", "ramah"}, 5, []string{"cepat", "ramah"}},
		{"three stars is problem set", []string{"ramah", "produk_tidak_sesuai"}, 3, []string{"produk_tidak_sesuai"}},
		{"four stars is praise set", []string{"kurang_ramah", "membantu"}, 4, []string{"membantu"}},
		{"dedupe, order and bogus", []string{"cepat", "bogus", "ramah", "cepat"}, 4, []string{"cepat", "ramah"}},
		{"no star keeps both sets", []string{"ramah", "bogus", "kurang_ramah", "ramah"}, 0, []string{"ramah", "kurang_ramah"}},
		{"nothing", nil, 1, []string{}},
	}
	for _, c := range cases {
		if got := cleanRatingTags(c.in, c.stars); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}

// TestThanksStateLabelsProblemTags pins the thank-you chips of a low-star rating: problem codes
// show their labels, an unknown stored code is skipped.
func TestThanksStateLabelsProblemTags(t *testing.T) {
	link := read.ReceiptLinkInfo{Rated: true, Stars: 2, Tags: []string{"kurang_ramah", "zzz", "lama_menunggu"}}
	p := buildReceiptPage(read.ReceiptPageData{Zone: "Asia/Jakarta"}, link, ratingForm{}, receiptlink.DefaultPageText())
	if want := []string{"Kurang ramah", "Lama menunggu"}; !reflect.DeepEqual(p.RatedTags, want) {
		t.Fatalf("RatedTags = %v, want %v", p.RatedTags, want)
	}
	if !p.Rated || p.RatedStars != 2 {
		t.Fatalf("rated state = %v/%d", p.Rated, p.RatedStars)
	}
}
