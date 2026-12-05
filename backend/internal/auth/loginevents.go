package auth

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/mandalika/pos-backend/internal/config"
)

// LoginReason is the failure code stored in login_events.reason.
type LoginReason string

const (
	ReasonWrongPassword   LoginReason = "wrong_password"
	ReasonUnknownEmail    LoginReason = "unknown_email"
	ReasonRateLimited     LoginReason = "rate_limited"
	ReasonAccountLocked   LoginReason = "account_locked"
	ReasonPasswordChanged LoginReason = "password_changed"
	ReasonServerError     LoginReason = "server_error"
)

// App codes (login_events.app) and terminal statuses (login_events.terminal_status).
const (
	AppBackoffice, AppPOS, AppOther = "backoffice", "pos", "other"

	TerminalNone, TerminalVerified, TerminalUnverified = "none", "verified", "unverified"
)

const (
	maxEmailSnapshotLen = 254
	maxUserAgentRunes   = 256
	notAnEmail          = "(bukan format email)"
)

// LoginEvent is one login attempt to record in login_events.
type LoginEvent struct {
	Success        bool
	Reason         LoginReason
	UserID         string
	UserName       string
	Email          string
	App            string
	IP             string
	UserAgent      string
	DeviceID       string
	OutletID       string
	TerminalCode   string
	TerminalStatus string
	// AppVersion and NativeVersionCode are the tablet build, set for POS rows only.
	AppVersion        *string
	NativeVersionCode *int
}

// emailShape is applied after normalizeEmail (lower-case): a dotted domain with
// an alphabetic TLD, so a password typed into the email field is not stored.
var emailShape = regexp.MustCompile(`^[^@\s\p{C}]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$`)

// ClassifyLoginApp maps the request Origin to an app code. Native (Capacitor)
// origins win over the allowed list; comparison ignores case and one trailing slash.
func ClassifyLoginApp(origin string, allowed []string) string {
	o := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(origin), "/"))
	if o == "" {
		return AppOther
	}
	if config.IsNativeOrigin(o) {
		return AppPOS
	}
	for _, a := range allowed {
		if o == strings.ToLower(strings.TrimSuffix(strings.TrimSpace(a), "/")) {
			return AppBackoffice
		}
	}
	return AppOther
}

// EmailSnapshot returns the typed login email for the history, normalized, or a
// fixed placeholder when it is not email-shaped (it may be a password).
func EmailSnapshot(typed string) string {
	e := normalizeEmail(typed)
	if e == "" {
		return ""
	}
	if len(e) > maxEmailSnapshotLen || !emailShape.MatchString(e) {
		return notAnEmail
	}
	return e
}

// TrimUserAgent drops invalid UTF-8 and control runes and caps the result at
// 256 runes (the login_events CHECK counts characters).
func TrimUserAgent(ua string) string {
	var b strings.Builder
	n := 0
	for _, r := range ua {
		if r == utf8.RuneError || unicode.IsControl(r) {
			continue
		}
		if n == maxUserAgentRunes {
			break
		}
		b.WriteRune(r)
		n++
	}
	return b.String()
}
