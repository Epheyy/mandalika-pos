package read

import (
	"reflect"
	"testing"
)

func TestMergePeriodCompare(t *testing.T) {
	a := PeriodFigures{
		Outlets: []PeriodOutletFigures{
			{OutletID: "j", OutletName: "J", NetSales: 270000, Transactions: 2},
			{OutletID: "m", OutletName: "M", NetSales: 50000, Transactions: 1},
		},
		Products: []PeriodProductFigures{
			{ProductID: "p1", ProductName: "P1", Quantity: 5, Revenue: 250000},
			{ProductID: "p2", ProductName: "P2", Quantity: 1, Revenue: 50000},
		},
	}
	b := PeriodFigures{
		Outlets: []PeriodOutletFigures{{OutletID: "j", OutletName: "J old", NetSales: 210000, Transactions: 2}},
		Products: []PeriodProductFigures{
			{ProductID: "p1", ProductName: "P1 old", Quantity: 2, Revenue: 120000},
			{ProductID: "p3", ProductName: "P3", Quantity: 2, Revenue: 60000},
		},
	}
	outlets, products := MergePeriodCompare(a, b)
	wantO := []PeriodCompareOutlet{
		{OutletID: "j", OutletName: "J", NetSalesA: 270000, NetSalesB: 210000, TransactionsA: 2, TransactionsB: 2},
		{OutletID: "m", OutletName: "M", NetSalesA: 50000, TransactionsA: 1},
	}
	wantP := []PeriodCompareProduct{
		{ProductID: "p1", ProductName: "P1", QuantityA: 5, QuantityB: 2, RevenueA: 250000, RevenueB: 120000},
		{ProductID: "p2", ProductName: "P2", QuantityA: 1, RevenueA: 50000},
		{ProductID: "p3", ProductName: "P3", QuantityB: 2, RevenueB: 60000},
	}
	if !reflect.DeepEqual(outlets, wantO) {
		t.Fatalf("outlets=%+v want %+v", outlets, wantO)
	}
	if !reflect.DeepEqual(products, wantP) {
		t.Fatalf("products=%+v want %+v", products, wantP)
	}

	// B-only rows take B's name and order by B when A ties at zero.
	o2, p2 := MergePeriodCompare(PeriodFigures{}, PeriodFigures{
		Outlets:  []PeriodOutletFigures{{OutletID: "x", OutletName: "X", NetSales: 5}, {OutletID: "y", OutletName: "Y", NetSales: 9}},
		Products: []PeriodProductFigures{{ProductID: "q", ProductName: "Q", Revenue: 1}},
	})
	if len(o2) != 2 || o2[0].OutletID != "y" || o2[1].OutletName != "X" || len(p2) != 1 || p2[0].ProductName != "Q" {
		t.Fatalf("b-only merge: %+v %+v", o2, p2)
	}

	eo, ep := MergePeriodCompare(PeriodFigures{}, PeriodFigures{})
	if eo == nil || ep == nil || len(eo) != 0 || len(ep) != 0 {
		t.Fatalf("empty merge must be non-nil empty slices: %#v %#v", eo, ep)
	}
}
