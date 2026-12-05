package ota

import (
	"encoding/json"
	"net/url"
	"strings"
	"testing"
)

func TestCleanAppVersion(t *testing.T) {
	ok := []string{"2.29.0", "2.1", "1.2.3.4", "builtin", strings.Repeat("1", 28) + ".0.0"}
	for _, s := range ok {
		got, valid := CleanAppVersion(s)
		if !valid || got != s {
			t.Errorf("CleanAppVersion(%q) = %q,%v; want accepted unchanged", s, got, valid)
		}
	}
	bad := []string{"", "2", "2.29.0-beta", "v2.29.0", " 2.29.0", "1.2.3.4.5", "Builtin", strings.Repeat("1", 29) + ".0.0"}
	for _, s := range bad {
		if got, valid := CleanAppVersion(s); valid || got != "" {
			t.Errorf("CleanAppVersion(%q) = %q,%v; want rejected", s, got, valid)
		}
	}
}

func TestReportedFromQuery(t *testing.T) {
	type want struct {
		app  string
		code int
		sent bool
	}
	cases := []struct {
		name string
		q    string
		want want
	}{
		{"both", "appVersion=2.29.0&nativeVersionCode=14", want{"2.29.0", 14, true}},
		{"none", "", want{"", 0, false}},
		{"invalid", "appVersion=x&nativeVersionCode=0", want{"", 0, true}},
		{"code overflow", "nativeVersionCode=2147483648", want{"", 0, true}},
	}
	for _, c := range cases {
		q, err := url.ParseQuery(c.q)
		if err != nil {
			t.Fatal(err)
		}
		v, sent := ReportedFromQuery(q)
		if sent != c.want.sent {
			t.Errorf("%s: sent = %v, want %v", c.name, sent, c.want.sent)
		}
		checkReported(t, c.name, v, c.want.app, c.want.code)
	}
}

func TestReportedFromJSON(t *testing.T) {
	raw := func(s string) json.RawMessage {
		if s == "" {
			return nil
		}
		return json.RawMessage(s)
	}
	cases := []struct {
		name, app, code string
		wantApp         string
		wantCode        int
	}{
		{"both", `"2.29.0"`, `14`, "2.29.0", 14},
		{"string code", `"2.29.0"`, `"14"`, "2.29.0", 14},
		{"fractional code", `"2.29.0"`, `1.5`, "2.29.0", 0},
		{"null both", `null`, `null`, "", 0},
		{"absent both", ``, ``, "", 0},
		{"numeric version", `2.29`, `14`, "", 14},
		{"invalid version string", `"v2"`, ``, "", 0},
	}
	for _, c := range cases {
		checkReported(t, c.name, ReportedFromJSON(raw(c.app), raw(c.code)), c.wantApp, c.wantCode)
	}
}

// checkReported asserts a ReportedVersion; app "" and code 0 mean nil.
func checkReported(t *testing.T, name string, v ReportedVersion, app string, code int) {
	t.Helper()
	switch {
	case app == "" && v.AppVersion != nil:
		t.Errorf("%s: AppVersion = %q, want nil", name, *v.AppVersion)
	case app != "" && (v.AppVersion == nil || *v.AppVersion != app):
		t.Errorf("%s: AppVersion = %v, want %q", name, v.AppVersion, app)
	}
	switch {
	case code == 0 && v.NativeVersionCode != nil:
		t.Errorf("%s: NativeVersionCode = %d, want nil", name, *v.NativeVersionCode)
	case code != 0 && (v.NativeVersionCode == nil || *v.NativeVersionCode != code):
		t.Errorf("%s: NativeVersionCode = %v, want %d", name, v.NativeVersionCode, code)
	}
}
