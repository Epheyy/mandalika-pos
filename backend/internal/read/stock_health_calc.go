package read

// DaysOfInventory is how many days the on-hand stock lasts at the rate of the last sellingDays
// days: stock*sellingDays/soldLast30 in whole days, never taken from a rounded average (R5).
// Nothing sold gives nil (shown "-") even when nothing is on hand; stock at or below zero with
// sales gives 0.
func DaysOfInventory(stock, soldLast30, sellingDays int) *int {
	if soldLast30 <= 0 {
		return nil
	}
	days := 0
	if stock > 0 {
		days = stock * sellingDays / soldLast30
	}
	return &days
}
