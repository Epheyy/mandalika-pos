package write

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestUpdateAppSettingsReorderBounds(t *testing.T) {
	var repo *Repo // the bounds are checked before any database access
	cases := []struct {
		key  string
		vals []int
		msg  string
	}{
		{"leadTimeDays", []int{0, 61}, "Lead time harus 1–60 hari."},
		{"coverDays", []int{0, 91}, "Hari cakupan harus 1–90 hari."},
		{"safetyDays", []int{-1, 31}, "Stok pengaman harus 0–30 hari."},
	}
	for _, c := range cases {
		for _, v := range c.vals {
			raw, _ := json.Marshal(map[string]any{c.key: v})
			err := repo.UpdateAppSettingsBy(context.Background(), "", true, raw)
			if err == nil || !strings.Contains(err.Error(), c.msg) {
				t.Fatalf("%s %d: err = %v, want %q", c.key, v, err, c.msg)
			}
		}
	}
}
