package service

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

type spinGoldenCase struct {
	Name   string `json:"name"`
	Promos []struct {
		ID         string `json:"id"`
		Type       string `json:"type"`
		BXGYConfig *struct {
			BuyProductIDs []string `json:"buyProductIds"`
			GetProductIDs []string `json:"getProductIds"`
		} `json:"bxgyConfig"`
	} `json:"promos"`
	Lines []struct {
		ProductID         string  `json:"productId"`
		VariantSize       string  `json:"variantSize"`
		BundleGroup       *int    `json:"bundleGroup"`
		IsReward          bool    `json:"isReward"`
		RewardPromotionID *string `json:"rewardPromotionId"`
	} `json:"lines"`
	Groups []*string `json:"groups"`
}

// Same fixture file is read by the POS saleLineData.spin.test.ts. Never edit it to match an engine.
func TestRefundGroupsSpinGolden(t *testing.T) {
	raw, err := os.ReadFile("testdata/spin_refund_groups_golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []spinGoldenCase
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) != 5 {
		t.Fatalf("fixture count = %d, want 5", len(cases))
	}
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			infos := map[string]*refundGroupInfo{}
			for _, p := range c.Promos {
				switch p.Type {
				case "spin_wheel":
					infos[p.ID] = &refundGroupInfo{kind: "spin", promoID: p.ID}
				case "buy_x_get_y":
					infos[p.ID] = &refundGroupInfo{kind: "bxgy", promoID: p.ID, bxgy: &BXGYConfig{BuyQuantity: 1, GetQuantity: 1,
						BuyProductIDs: p.BXGYConfig.BuyProductIDs, GetProductIDs: p.BXGYConfig.GetProductIDs}}
				}
			}
			var items []OrderItem
			for _, l := range c.Lines {
				it := OrderItem{ProductID: l.ProductID, VariantSize: l.VariantSize, Quantity: 1, IsReward: l.IsReward}
				if l.BundleGroup != nil {
					it.BundleGroup = *l.BundleGroup
				}
				if l.RewardPromotionID != nil {
					it.RewardPromotionID = *l.RewardPromotionID
					it.group = infos[*l.RewardPromotionID]
				}
				items = append(items, it)
			}
			if len(c.Groups) != len(items) {
				t.Fatalf("fixture has %d groups for %d lines", len(c.Groups), len(items))
			}
			want := make([]string, len(items))
			for i := range want {
				if c.Groups[i] != nil {
					want[i] = *c.Groups[i]
				}
			}
			if got := refundGroups(items); !reflect.DeepEqual(got, want) {
				t.Fatalf("got %v want %v", got, want)
			}
		})
	}
}
