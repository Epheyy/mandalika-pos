package auth

import (
	"strings"
	"testing"
	"unicode"
	"unicode/utf8"
)

func TestClassifyLoginApp(t *testing.T) {
	allowed := []string{"https://mandalika-backoffice.pages.dev", "https://localhost"}
	cases := []struct{ name, origin, want string }{
		{"android webview", "https://localhost", AppPOS},
		{"ios webview", "capacitor://localhost", AppPOS},
		{"allowed backoffice", "https://mandalika-backoffice.pages.dev", AppBackoffice},
		{"trailing slash", "https://mandalika-backoffice.pages.dev/", AppBackoffice},
		{"upper case", "HTTPS://Mandalika-Backoffice.Pages.Dev", AppBackoffice},
		{"empty", "", AppOther},
		{"null", "null", AppOther},
		{"unknown", "https://evil.example", AppOther},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := ClassifyLoginApp(c.origin, allowed); got != c.want {
				t.Fatalf("ClassifyLoginApp(%q) = %q, want %q", c.origin, got, c.want)
			}
		})
	}
}

func TestEmailSnapshot(t *testing.T) {
	const masked = "(bukan format email)"
	long := strings.Repeat("a", 243) + "@example.com"   // 255 chars
	max254 := strings.Repeat("a", 242) + "@example.com" // 254 bytes
	cases := []struct{ name, in, want string }{
		{"normalizes", " Rey@Mandalika.co.id ", "rey@mandalika.co.id"},
		{"password word", "rahasia123", masked},
		{"password with at", "Mandalika@2024", masked},
		{"password short at", "Budi@123", masked},
		{"no dotted domain", "rey@localhost", masked},
		{"inner space", "rey @x.id", masked},
		{"two ats", "a@b@c", masked},
		{"no local part", "@x.id", masked},
		{"no domain", "rey@", masked},
		{"too long", long, masked},
		{"empty", "", ""},
		{"NUL in local part", "a\x00@x.id", masked},
		{"numeric tld", "budi@123.45", masked},
		{"password with at, no dot", "Rahasia@abc", masked},
		{"exactly 254 bytes", max254, max254},
	}
	if len(max254) != 254 {
		t.Fatalf("max254 fixture length %d", len(max254))
	}
	if len(long) != 255 {
		t.Fatalf("fixture length %d", len(long))
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := EmailSnapshot(c.in); got != c.want {
				t.Fatalf("EmailSnapshot(%q) = %q, want %q", c.in, got, c.want)
			}
		})
	}
}

func TestTrimUserAgent(t *testing.T) {
	huge := strings.Repeat("Mozilla/5.0 🙂\x00\x1b", 10000/16)
	got := TrimUserAgent(huge)
	if n := utf8.RuneCountInString(got); n > 256 || n == 0 {
		t.Fatalf("rune count = %d", n)
	}
	if !utf8.ValidString(got) {
		t.Fatal("result is not valid UTF-8")
	}
	for _, r := range got {
		if unicode.IsControl(r) {
			t.Fatalf("control rune %U in result", r)
		}
	}
	chrome := "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
	if got := TrimUserAgent(chrome); got != chrome {
		t.Fatalf("normal UA changed: %q", got)
	}
	exact := strings.Repeat("é", 256)
	if got := TrimUserAgent(exact); got != exact {
		t.Fatalf("256-rune input changed: %d runes", utf8.RuneCountInString(got))
	}
	if got := TrimUserAgent(strings.Repeat("é", 300)); utf8.RuneCountInString(got) != 256 {
		t.Fatalf("300-rune input: rune count = %d, want 256", utf8.RuneCountInString(got))
	}
	if got := TrimUserAgent("bad\xffbytes"); !utf8.ValidString(got) {
		t.Fatalf("invalid UTF-8 kept: %q", got)
	}
}
