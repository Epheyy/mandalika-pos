package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestApprovalNoteLengthCountsCharacters(t *testing.T) {
	// "é" is two bytes, so 500 of them are 1000 bytes but exactly 500 characters.
	cases := []struct {
		name   string
		note   string
		wantOK bool
	}{
		{"500 multibyte characters", strings.Repeat("é", 500), true},
		{"501 multibyte characters", strings.Repeat("é", 501), false},
		{"500 ascii characters", strings.Repeat("a", 500), true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"note":"`+c.note+`"}`))
			w := httptest.NewRecorder()
			got, ok := decodeStockIONote(w, r)
			if ok != c.wantOK {
				t.Fatalf("ok=%v want %v (status %d)", ok, c.wantOK, w.Code)
			}
			if ok && got != c.note {
				t.Errorf("note changed")
			}
			if !ok && w.Code != http.StatusBadRequest {
				t.Errorf("status %d want 400", w.Code)
			}
		})
	}
	if noteTooLong(strings.Repeat("é", 500)) || !noteTooLong(strings.Repeat("é", 501)) {
		t.Error("noteTooLong must count runes")
	}
}
