package read

import (
	"reflect"
	"testing"
)

func TestWeekdayOccurrences(t *testing.T) {
	cases := []struct {
		name     string
		from, to string
		want     [7]int
		wantErr  bool
	}{
		{"november 2026 starts on a sunday", "2026-11-01", "2026-11-30", [7]int{5, 4, 4, 4, 4, 4, 5}, false},
		{"single wednesday", "2026-12-02", "2026-12-02", [7]int{0, 0, 1, 0, 0, 0, 0}, false},
		{"four whole weeks", "2026-11-05", "2026-12-02", [7]int{4, 4, 4, 4, 4, 4, 4}, false},
		{"reversed range", "2026-12-02", "2026-12-01", [7]int{}, true},
		{"bad date", "2026-13-01", "2026-12-01", [7]int{}, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := WeekdayOccurrences(c.from, c.to)
			if (err != nil) != c.wantErr {
				t.Fatalf("err=%v wantErr=%v", err, c.wantErr)
			}
			if !c.wantErr && !reflect.DeepEqual(got, c.want) {
				t.Fatalf("got %v want %v", got, c.want)
			}
		})
	}
}
