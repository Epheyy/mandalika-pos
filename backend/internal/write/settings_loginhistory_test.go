package write

import "testing"

func TestLoginDaysForbidden(t *testing.T) {
	ninety := 90
	same := 180
	cases := []struct {
		name    string
		isAdmin bool
		sent    *int
		want    bool
	}{
		{"admin any value", true, &ninety, false},
		{"non-admin absent", false, nil, false},
		{"non-admin same as stored", false, &same, false},
		{"non-admin different", false, &ninety, true},
	}
	for _, c := range cases {
		if got := loginDaysForbidden(c.isAdmin, 180, c.sent); got != c.want {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}
