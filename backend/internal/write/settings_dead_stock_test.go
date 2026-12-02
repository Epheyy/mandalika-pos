package write

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestUpdateAppSettingsDeadStockDaysBounds(t *testing.T) {
	var repo *Repo // the bounds are checked before any database access
	for _, days := range []int{6, 366, 0, -1} {
		raw, _ := json.Marshal(map[string]any{"deadStockDays": days})
		err := repo.UpdateAppSettingsBy(context.Background(), "", true, raw)
		if err == nil || !strings.Contains(err.Error(), "Batas stok mati harus 7–365 hari.") {
			t.Fatalf("deadStockDays %d: err = %v, want the bounds message", days, err)
		}
	}
}
