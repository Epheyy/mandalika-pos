package ota

import (
	"encoding/json"
	"net/url"
	"regexp"
)

const maxAppVersionLen = 32

var appVersionRe = regexp.MustCompile(`^[0-9]+(\.[0-9]+){1,3}$`)

// ReportedVersion is what a tablet says it runs. nil means unknown (not sent or invalid); the
// server never refuses a request over a bad version.
type ReportedVersion struct {
	AppVersion        *string
	NativeVersionCode *int
}

// CleanAppVersion accepts a dotted numeric version (2 to 4 parts) or "builtin", at most 32 chars.
func CleanAppVersion(s string) (string, bool) {
	if len(s) > maxAppVersionLen || (s != builtinVersion && !appVersionRe.MatchString(s)) {
		return "", false
	}
	return s, true
}

// ReportedFromQuery reads appVersion and nativeVersionCode. sent is true when either key is
// present, even if its value is invalid.
func ReportedFromQuery(q url.Values) (v ReportedVersion, sent bool) {
	_, hasApp := q["appVersion"]
	_, hasCode := q["nativeVersionCode"]
	if s, ok := CleanAppVersion(q.Get("appVersion")); ok {
		v.AppVersion = &s
	}
	if n, ok := ParseVersionCode(json.RawMessage(q.Get("nativeVersionCode"))); ok {
		v.NativeVersionCode = &n
	}
	return v, hasApp || hasCode
}

// ReportedFromJSON reads the same pair from JSON fields. appVersion must be a JSON string.
func ReportedFromJSON(appVersion, nativeVersionCode json.RawMessage) (v ReportedVersion) {
	var s string
	if json.Unmarshal(appVersion, &s) == nil {
		if clean, ok := CleanAppVersion(s); ok {
			v.AppVersion = &clean
		}
	}
	if n, ok := ParseVersionCode(nativeVersionCode); ok {
		v.NativeVersionCode = &n
	}
	return v
}
