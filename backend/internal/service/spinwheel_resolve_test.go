package service

import "testing"

func TestRewardPromotionColumn(t *testing.T) {
	cases := []struct {
		name string
		it   OrderItem
		want any
	}{
		{"spin prize", OrderItem{IsReward: true, RewardPromotionID: "S", spinPrize: true}, "S"},
		{"honoured bxgy or bundle line", OrderItem{IsReward: true, RewardPromotionID: "B", rewardPromoOK: true}, "B"},
		{"reward line the server did not honour", OrderItem{IsReward: true, RewardPromotionID: "B"}, nil},
		{"paid line carrying a stray promo id", OrderItem{RewardPromotionID: "S", spinPrize: true, rewardPromoOK: true}, nil},
		{"honoured but no promo id", OrderItem{IsReward: true, rewardPromoOK: true}, nil},
	}
	for _, c := range cases {
		got := c.it.rewardPromotionColumn()
		if got != c.want {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}
