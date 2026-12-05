package ota

import "testing"

func TestDeviceStatus(t *testing.T) {
	latest := map[int]Release{
		13: {Version: "2.27.1", URL: "u13", NativeVersionCode: 13},
		14: {Version: "2.29.0", URL: "u14", NativeVersionCode: 14},
	}
	str := func(s string) *string { return &s }
	num := func(n int) *int { return &n }
	cases := []struct {
		name       string
		v          ReportedVersion
		latest     map[int]Release
		wantStatus string
		wantLatest *string
	}{
		{"current", ReportedVersion{str("2.29.0"), num(14)}, latest, StatusUpToDate, str("2.29.0")},
		{"older bundle", ReportedVersion{str("2.28.0"), num(14)}, latest, StatusBehind, str("2.29.0")},
		{"rollback ahead of release", ReportedVersion{str("2.30.0"), num(14)}, latest, StatusUpToDate, str("2.29.0")},
		{"builtin bundle", ReportedVersion{str("builtin"), num(14)}, latest, StatusBehind, str("2.29.0")},
		{"older apk on its newest bundle", ReportedVersion{str("2.27.1"), num(13)}, latest, StatusNeedsAPK, nil},
		{"older apk no version", ReportedVersion{nil, num(13)}, latest, StatusNeedsAPK, nil},
		{"no version", ReportedVersion{nil, num(14)}, latest, StatusUnreported, str("2.29.0")},
		{"no code", ReportedVersion{str("2.29.0"), nil}, latest, StatusUnreported, nil},
		{"apk without release", ReportedVersion{str("2.1"), num(12)}, latest, StatusNeedsAPK, nil},
		{"apk without release no version", ReportedVersion{nil, num(12)}, latest, StatusNeedsAPK, nil},
		{"apk newer than any release", ReportedVersion{str("2.1"), num(15)}, latest, StatusUpToDate, nil},
		{"four part version", ReportedVersion{str("1.2.3.4"), num(14)}, latest, StatusUpToDate, str("2.29.0")},
		{"no version, code with nothing higher", ReportedVersion{nil, num(15)}, latest, StatusUnreported, nil},
		{"no version, empty map", ReportedVersion{nil, num(14)}, map[int]Release{}, StatusUnreported, nil},
		{"no releases at all", ReportedVersion{str("2.29.0"), num(14)}, map[int]Release{}, StatusUpToDate, nil},
	}
	for _, c := range cases {
		gotStatus, gotLatest := DeviceStatus(c.v, c.latest)
		if gotStatus != c.wantStatus {
			t.Errorf("%s: status = %q, want %q", c.name, gotStatus, c.wantStatus)
		}
		switch {
		case c.wantLatest == nil && gotLatest != nil:
			t.Errorf("%s: latestVersion = %q, want nil", c.name, *gotLatest)
		case c.wantLatest != nil && (gotLatest == nil || *gotLatest != *c.wantLatest):
			t.Errorf("%s: latestVersion = %v, want %q", c.name, gotLatest, *c.wantLatest)
		}
	}
}
