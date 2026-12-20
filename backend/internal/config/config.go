package config

import (
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

// MaxTrustedProxyHops is the largest TRUSTED_PROXY_HOPS accepted; anything
// higher is clearly a misconfiguration.
const MaxTrustedProxyHops = 10

// Deployment identity (env APP_ENV): which deployment this server is, separate from ENV, which
// switches the boot safety checks. Unset means production, so nothing changes for the live service.
const (
	AppEnvProduction = "production"
	AppEnvStaging    = "staging"
)

type Config struct {
	Port string
	Env  string
	// AppEnv is APP_ENV (production when unset). The staging guards in Validate key off it, never
	// off SENTRY_ENVIRONMENT or ENV. appEnvSet records an explicit value (it names the Sentry
	// environment); appEnvBad is set for any value other than production or staging.
	AppEnv    string
	appEnvSet bool
	appEnvBad string
	// sentryEnv is SENTRY_ENVIRONMENT when set.
	sentryEnv string
	// publicLinkUnset is true when PUBLIC_LINK_BASE_URL was blank: the link origin then silently
	// falls back to production's address, which a staging server must refuse.
	publicLinkUnset bool
	CORSOrigins     []string
	DatabaseURL     string
	// RedisURL: unset = local dev default; set-but-empty = Redis disabled (the
	// cache is optional; Postgres is the auth authority).
	RedisURL string
	// redisURLUnset is true when REDIS_URL is absent from the environment (as
	// opposed to set-but-empty); Validate warns about it in production.
	redisURLUnset    bool
	RedisDialTimeout time.Duration
	RedisOpTimeout   time.Duration
	AccessSecret     []byte
	RefreshSecret    []byte
	AccessTTL        time.Duration
	RefreshTTL       time.Duration
	SeedAdminEmail   string
	SeedAdminPass    string
	SeedAdminName    string
	CloudinaryName   string
	CloudinaryKey    string
	CloudinarySecret string
	SentryDSN        string
	RateLimitRPS     int
	RateLimitBurst   int
	// TrustedProxyHops is the number of trusted proxies appending to
	// X-Forwarded-For, counted from the right:
	//   1 = Cloud Run default *.run.app URL (Google front end appends one entry)
	//   2 = behind an external HTTPS load balancer (appends client + LB)
	//   0 = local dev / direct connections (ignore X-Forwarded-For)
	// A negative value means TRUSTED_PROXY_HOPS was not a non-negative integer;
	// Validate rejects it, and also anything above MaxTrustedProxyHops.
	TrustedProxyHops int
	// SyncLegacyEnvelopeUntil is the instant after which /sync/batch refuses items
	// that carry no capture-time envelope (A04). Zero = unset: accept and warn.
	SyncLegacyEnvelopeUntil time.Time
	// syncLegacyUntilBad is set when SYNC_LEGACY_ENVELOPE_UNTIL did not parse;
	// Validate fails fast so a typo can never silently mean "no cutoff".
	syncLegacyUntilBad bool
	// SyncStockSeqOff is the SYNC_STOCK_SEQ=off kill switch (A15 Phase B): the server stops
	// sending stockSeq on /sync/version, /sync/pull and batch results (the counter keeps
	// counting); tablets fall back to Phase A plus auto-pull. Any other value = on.
	SyncStockSeqOff bool
	// DBMaxConns is the pgxpool size PER INSTANCE (env DB_MAX_CONNS, default
	// DefaultDBMaxConns). Budget: Cloud Run max-instances x DBMaxConns client
	// connections must fit the Neon pooled endpoint (deploy-backend.sh: 4 x 10 = 40).
	DBMaxConns int
	// dbMaxConnsBad is set when DB_MAX_CONNS is not an integer >= 1; Validate fails
	// fast so a typo never silently means "pgx default".
	dbMaxConnsBad bool
	// XOLookupLimit / XOLookupWindow: per-user budget of the A18 cross-outlet lookup (env
	// XO_LOOKUP_LIMIT default 20, XO_LOOKUP_WINDOW_SECONDS default 600). A bad value fails Validate.
	XOLookupLimit  int
	XOLookupWindow time.Duration
	xoLookupBad    string
	// PublicLinkBaseURL is the origin of the customer receipt/rating links (env PUBLIC_LINK_BASE_URL,
	// default DefaultPublicLinkBaseURL): https only (http only for localhost outside production),
	// host required, no query or fragment, no trailing slash. Never derived from the Host header.
	PublicLinkBaseURL string
	publicLinkBad     string
	// ERPIntegrationEnabled is the ERP_INTEGRATION_ENABLED kill switch (true only for
	// "true"/"1", any case): the catalog pull, stock reads and outbox relay stay off
	// unless it is set. Default false.
	ERPIntegrationEnabled bool
	// erpEnabledBad is set when ERP_INTEGRATION_ENABLED was a non-empty value that is
	// not a boolean; Validate fails fast so a typo never silently means "off".
	erpEnabledBad bool
	// ERPOutletPushEnabled is the ERP_OUTLET_PUSH_ENABLED switch (true only for "true"/"1"):
	// the pull then also creates unlinked active POS outlets in the ERP. It has an effect
	// only together with ERPIntegrationEnabled. Default false.
	ERPOutletPushEnabled bool
	// erpOutletPushBad is set when ERP_OUTLET_PUSH_ENABLED was a non-empty non-boolean.
	erpOutletPushBad bool
	// ERPBaseURL is ERP_BASE_URL: the ERP Integration API base INCLUDING the version
	// prefix, e.g. https://erp.example.com/api/integration/v1.
	ERPBaseURL string
	// ERPAPIKey is ERP_API_KEY, the bearer key for the ERP Integration API. Secret.
	ERPAPIKey string
	// ERPSchedulerToken is ERP_SCHEDULER_TOKEN: the shared secret Cloud Scheduler sends
	// to the /internal/erp/* endpoints. Secret; empty = those endpoints stay closed.
	ERPSchedulerToken string
}

// MinERPSchedulerTokenLen is the shortest ERP_SCHEDULER_TOKEN accepted in production.
const MinERPSchedulerTokenLen = 32

// DefaultDBMaxConns is the per-instance pool size when DB_MAX_CONNS is unset.
const DefaultDBMaxConns = 10

// MaxDBMaxConns caps DB_MAX_CONNS; anything larger is a misconfiguration (and the
// pool size is an int32, so an absurd value must never wrap).
const MaxDBMaxConns = 100

func getenv(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func redisURLUnset() bool {
	_, ok := os.LookupEnv("REDIS_URL")
	return !ok
}

// redisURL distinguishes unset (dev default) from explicitly empty (disabled).
func redisURL() string {
	if v, ok := os.LookupEnv("REDIS_URL"); ok {
		return strings.TrimSpace(v)
	}
	return "redis://localhost:6379/0"
}

func atoi(k string, def int) int {
	if v := os.Getenv(k); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}

func splitTrim(s string) []string {
	parts := strings.Split(s, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// parseHops parses TRUSTED_PROXY_HOPS: unset/blank defaults to 1; anything
// that is not a non-negative integer yields -1 so Validate fails fast.
func parseHops(v string) int {
	v = strings.TrimSpace(v)
	if v == "" {
		return 1
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 0 {
		return -1
	}
	return n
}

// parseDBMaxConns parses DB_MAX_CONNS: blank defaults to DefaultDBMaxConns; anything
// that is not an integer in [1, MaxDBMaxConns] is rejected (ok=false) so Validate
// fails fast.
func parseDBMaxConns(v string) (n int, ok bool) {
	v = strings.TrimSpace(v)
	if v == "" {
		return DefaultDBMaxConns, true
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 1 || n > MaxDBMaxConns {
		return 0, false
	}
	return n, true
}

// Defaults and bounds of the A18 cross-outlet lookup limit.
const (
	DefaultXOLookupLimit         = 20
	DefaultXOLookupWindowSeconds = 600
	maxXOLookupLimit             = 10000
	maxXOLookupWindowSeconds     = 86400
)

// parseXOLookup reads XO_LOOKUP_LIMIT (1..10000) and XO_LOOKUP_WINDOW_SECONDS (1..86400); blank uses
// the default. bad names the first invalid variable ("" when both are fine).
func parseXOLookup(limitV, windowV string) (limit int, window time.Duration, bad string) {
	limit, window = DefaultXOLookupLimit, DefaultXOLookupWindowSeconds*time.Second
	if v := strings.TrimSpace(limitV); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > maxXOLookupLimit {
			return limit, window, "XO_LOOKUP_LIMIT must be an integer between 1 and 10000"
		}
		limit = n
	}
	if v := strings.TrimSpace(windowV); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > maxXOLookupWindowSeconds {
			return limit, window, "XO_LOOKUP_WINDOW_SECONDS must be an integer between 1 and 86400"
		}
		window = time.Duration(n) * time.Second
	}
	return limit, window, ""
}

// DefaultPublicLinkBaseURL is the link origin when PUBLIC_LINK_BASE_URL is unset (the Cloud Run
// run.app URL; a custom domain later only changes this variable).
const DefaultPublicLinkBaseURL = "https://mandalika-pos-538849926142.asia-southeast2.run.app"

// parseAppEnv reads APP_ENV: blank = production (not explicit); production or staging (case-insensitive);
// anything else is bad, and the returned bad value names it for the Validate message.
func parseAppEnv(raw string) (env string, set bool, bad string) {
	v := strings.ToLower(strings.TrimSpace(raw))
	switch v {
	case "":
		return AppEnvProduction, false, ""
	case AppEnvProduction, AppEnvStaging:
		return v, true, ""
	}
	return AppEnvProduction, true, raw
}

// isDefaultLinkHost reports whether raw is on production's link host (case, a default port or a path
// do not make it a different host).
func isDefaultLinkHost(raw string) bool {
	u, err := url.Parse(raw)
	d, derr := url.Parse(DefaultPublicLinkBaseURL)
	if err != nil || derr != nil {
		return true // unreadable: fail closed
	}
	return strings.EqualFold(u.Hostname(), d.Hostname())
}

// IsStaging reports a server deployed as staging (APP_ENV=staging).
func (c *Config) IsStaging() bool { return c.AppEnv == AppEnvStaging }

// SentryEnvironment names the Sentry environment: SENTRY_ENVIRONMENT, else an explicit APP_ENV,
// else ENV (the behaviour before APP_ENV existed).
func (c *Config) SentryEnvironment() string {
	if c.sentryEnv != "" {
		return c.sentryEnv
	}
	if c.appEnvSet && c.appEnvBad == "" {
		return c.AppEnv
	}
	return c.Env
}

// parsePublicLinkBase validates PUBLIC_LINK_BASE_URL. Blank uses the default. https only; plain http
// is accepted for localhost outside production (local smoke). The result has no trailing slash.
// bad names the problem ("" when fine).
func parsePublicLinkBase(raw string, prod bool) (base, bad string) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return DefaultPublicLinkBaseURL, ""
	}
	const msg = "PUBLIC_LINK_BASE_URL must be an https URL with a host, no query or fragment"
	u, err := url.Parse(v)
	if err != nil || u.Host == "" || u.Hostname() == "" || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery || u.User != nil {
		return DefaultPublicLinkBaseURL, msg
	}
	local := u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"
	switch {
	case u.Scheme == "https":
	case u.Scheme == "http" && local && !prod:
	default:
		return DefaultPublicLinkBaseURL, msg
	}
	return strings.TrimRight(u.Scheme+"://"+u.Host+u.EscapedPath(), "/"), ""
}

// parseLegacyUntil parses SYNC_LEGACY_ENVELOPE_UNTIL: blank = unset (zero time),
// otherwise RFC 3339 or a bare YYYY-MM-DD, which means 00:00 UTC of that day, i.e.
// 07:00 WIB: write an explicit offset (e.g. 2026-11-01T00:00:00+07:00) for a WIB midnight.
func parseLegacyUntil(v string) (t time.Time, ok bool) {
	v = strings.TrimSpace(v)
	if v == "" {
		return time.Time{}, true
	}
	if t, err := time.Parse(time.RFC3339, v); err == nil {
		return t, true
	}
	if t, err := time.Parse("2006-01-02", v); err == nil {
		return t, true
	}
	return time.Time{}, false
}

// Load reads .env (if present) then environment. Env always overrides .env.
func Load() *Config {
	_ = godotenv.Load()
	legacyUntil, legacyOK := parseLegacyUntil(os.Getenv("SYNC_LEGACY_ENVELOPE_UNTIL"))
	dbMaxConns, dbMaxConnsOK := parseDBMaxConns(os.Getenv("DB_MAX_CONNS"))
	xoLimit, xoWindow, xoBad := parseXOLookup(os.Getenv("XO_LOOKUP_LIMIT"), os.Getenv("XO_LOOKUP_WINDOW_SECONDS"))
	envName := getenv("ENV", "development")
	appEnv, appEnvSet, appEnvBad := parseAppEnv(os.Getenv("APP_ENV"))
	linkBase, linkBad := parsePublicLinkBase(os.Getenv("PUBLIC_LINK_BASE_URL"), strings.EqualFold(envName, "production"))
	erpEnabled, erpEnabledOK := parseERPEnabled(os.Getenv("ERP_INTEGRATION_ENABLED"))
	erpPush, erpPushOK := parseERPEnabled(os.Getenv("ERP_OUTLET_PUSH_ENABLED"))
	return &Config{
		DBMaxConns:        dbMaxConns,
		dbMaxConnsBad:     !dbMaxConnsOK,
		XOLookupLimit:     xoLimit,
		XOLookupWindow:    xoWindow,
		xoLookupBad:       xoBad,
		AppEnv:            appEnv,
		appEnvSet:         appEnvSet,
		appEnvBad:         appEnvBad,
		sentryEnv:         strings.TrimSpace(os.Getenv("SENTRY_ENVIRONMENT")),
		publicLinkUnset:   strings.TrimSpace(os.Getenv("PUBLIC_LINK_BASE_URL")) == "",
		PublicLinkBaseURL: linkBase,
		publicLinkBad:     linkBad,
		Port:              getenv("PORT", "8080"),
		Env:               getenv("ENV", "development"),
		CORSOrigins:       splitTrim(getenv("CORS_ORIGINS", "http://localhost:5173")),
		DatabaseURL:       getenv("DATABASE_URL", "postgres://mandalika:mandalika@localhost:5432/mandalika_pos?sslmode=disable"),
		RedisURL:          redisURL(),
		redisURLUnset:     redisURLUnset(),
		RedisDialTimeout:  time.Duration(atoi("REDIS_DIAL_TIMEOUT_MS", 1000)) * time.Millisecond,
		RedisOpTimeout:    time.Duration(atoi("REDIS_OP_TIMEOUT_MS", 500)) * time.Millisecond,
		AccessSecret:      []byte(getenv("JWT_ACCESS_SECRET", "dev-access")),
		RefreshSecret:     []byte(getenv("JWT_REFRESH_SECRET", "dev-refresh")),
		AccessTTL:         time.Duration(atoi("JWT_ACCESS_TTL_MIN", 15)) * time.Minute,
		RefreshTTL:        time.Duration(atoi("JWT_REFRESH_TTL_HOURS", 168)) * time.Hour,
		SeedAdminEmail:    getenv("SEED_ADMIN_EMAIL", "admin@mandalika.local"),
		SeedAdminPass:     getenv("SEED_ADMIN_PASSWORD", ""),
		SeedAdminName:     getenv("SEED_ADMIN_NAME", "Administrator"),
		CloudinaryName:    getenv("CLOUDINARY_CLOUD_NAME", ""),
		CloudinaryKey:     getenv("CLOUDINARY_API_KEY", ""),
		CloudinarySecret:  getenv("CLOUDINARY_API_SECRET", ""),
		SentryDSN:         getenv("SENTRY_DSN", ""),
		RateLimitRPS:      atoi("RATE_LIMIT_RPS", 20),
		RateLimitBurst:    atoi("RATE_LIMIT_BURST", 40),
		TrustedProxyHops:  parseHops(os.Getenv("TRUSTED_PROXY_HOPS")),

		SyncLegacyEnvelopeUntil: legacyUntil,
		syncLegacyUntilBad:      !legacyOK,
		SyncStockSeqOff:         parseStockSeqOff(os.Getenv("SYNC_STOCK_SEQ")),

		ERPIntegrationEnabled: erpEnabled,
		erpEnabledBad:         !erpEnabledOK,
		ERPOutletPushEnabled:  erpPush,
		erpOutletPushBad:      !erpPushOK,
		ERPBaseURL:            strings.TrimSpace(os.Getenv("ERP_BASE_URL")),
		ERPAPIKey:             strings.TrimSpace(os.Getenv("ERP_API_KEY")),
		ERPSchedulerToken:     strings.TrimSpace(os.Getenv("ERP_SCHEDULER_TOKEN")),
	}
}

// parseERPEnabled reads ERP_INTEGRATION_ENABLED (and ERP_OUTLET_PUSH_ENABLED): "true"/"1" (any case, trimmed) is
// on, empty/"false"/"0" is off; anything else is off with ok=false so Validate fails.
func parseERPEnabled(v string) (enabled, ok bool) {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "true", "1":
		return true, true
	case "", "false", "0":
		return false, true
	}
	return false, false
}

// parseStockSeqOff reports whether SYNC_STOCK_SEQ is exactly "off" (any case).
func parseStockSeqOff(v string) bool { return strings.EqualFold(strings.TrimSpace(v), "off") }

func (c *Config) IsProd() bool { return strings.EqualFold(c.Env, "production") }

// nativeOrigins are the Capacitor WebView origins that are valid in
// production CORS even though they contain "localhost".
var nativeOrigins = map[string]bool{
	"https://localhost":     true, // Capacitor Android
	"capacitor://localhost": true, // Capacitor iOS
}

// IsNativeOrigin reports whether origin is a Capacitor WebView origin (the POS app).
func IsNativeOrigin(origin string) bool { return nativeOrigins[origin] }

// weakSecrets are the committed dev defaults that must never reach production.
var weakSecrets = map[string]bool{
	"":                         true,
	"dev-access":               true,
	"dev-refresh":              true,
	"change-me-access-secret":  true,
	"change-me-refresh-secret": true,
	"change-me-now":            true,
}

// Validate fails fast in production on insecure or default configuration.
// Development keeps permissive defaults so `make run` works out of the box.
func (c *Config) Validate() error {
	if c.TrustedProxyHops < 0 {
		return errors.New("invalid config: TRUSTED_PROXY_HOPS must be an integer >= 0")
	}
	if c.TrustedProxyHops > MaxTrustedProxyHops {
		return fmt.Errorf("invalid config: TRUSTED_PROXY_HOPS must be <= %d (got %d)", MaxTrustedProxyHops, c.TrustedProxyHops)
	}
	if c.syncLegacyUntilBad {
		return errors.New("invalid config: SYNC_LEGACY_ENVELOPE_UNTIL must be RFC 3339 or YYYY-MM-DD")
	}
	if c.dbMaxConnsBad {
		return errors.New("invalid config: DB_MAX_CONNS must be an integer between 1 and 100")
	}
	if c.xoLookupBad != "" {
		return errors.New("invalid config: " + c.xoLookupBad)
	}
	if c.publicLinkBad != "" {
		return errors.New("invalid config: " + c.publicLinkBad)
	}
	if c.appEnvBad != "" {
		return fmt.Errorf("invalid config: APP_ENV must be production or staging (got %q)", c.appEnvBad)
	}
	if c.IsStaging() {
		// A staging server's customer links must never point at production (blank means production).
		if c.publicLinkUnset || isDefaultLinkHost(c.PublicLinkBaseURL) {
			return errors.New("invalid config: APP_ENV=staging needs PUBLIC_LINK_BASE_URL set to the staging address (not production's)")
		}
	}
	if err := c.validateERP(); err != nil {
		return err
	}
	if c.IsProd() && c.redisURLUnset {
		slog.Warn("REDIS_URL is unset in production: using the localhost default, which has no Redis; " +
			"the server runs degraded (in-memory rate limits, no read cache). Set REDIS_URL, or set it " +
			"to an empty string to disable Redis explicitly")
	}
	if !c.IsProd() {
		return nil
	}
	var errs []string

	if len(c.AccessSecret) < 32 || weakSecrets[string(c.AccessSecret)] {
		errs = append(errs, "JWT_ACCESS_SECRET must be strong (>=32 bytes, not a dev default)")
	}
	if len(c.RefreshSecret) < 32 || weakSecrets[string(c.RefreshSecret)] {
		errs = append(errs, "JWT_REFRESH_SECRET must be strong (>=32 bytes, not a dev default)")
	}
	if string(c.AccessSecret) == string(c.RefreshSecret) {
		errs = append(errs, "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ")
	}
	if weakSecrets[c.SeedAdminPass] {
		errs = append(errs, "SEED_ADMIN_PASSWORD must be set to a strong value")
	}

	if len(c.CORSOrigins) == 0 {
		errs = append(errs, "CORS_ORIGINS must be set in production")
	}
	for _, o := range c.CORSOrigins {
		// Capacitor's native WebView origin is https://localhost (Android)
		// or capacitor://localhost (iOS). Those are the legitimate "native
		// origins" the criterion allows — permit them exactly. Everything
		// else containing localhost/127.0.0.1 is a dev origin and rejected.
		if nativeOrigins[o] {
			continue
		}
		switch {
		case o == "*":
			errs = append(errs, "CORS_ORIGINS must not be a wildcard in production")
		case strings.Contains(o, "localhost"), strings.Contains(o, "127.0.0.1"):
			errs = append(errs, fmt.Sprintf("CORS_ORIGINS must not contain a dev/local origin in production: %s", o))
		case strings.HasPrefix(o, "http://"):
			errs = append(errs, fmt.Sprintf("CORS_ORIGINS must be https in production: %s", o))
		}
	}

	if strings.Contains(c.DatabaseURL, "sslmode=disable") {
		errs = append(errs, "DATABASE_URL must use TLS in production (use sslmode=require)")
	}
	if strings.Contains(c.DatabaseURL, "@localhost") || strings.Contains(c.DatabaseURL, "@127.0.0.1") {
		errs = append(errs, "DATABASE_URL must point at the managed database, not localhost, in production")
	}

	if c.ERPSchedulerToken != "" && len(c.ERPSchedulerToken) < MinERPSchedulerTokenLen {
		errs = append(errs, fmt.Sprintf("ERP_SCHEDULER_TOKEN must be at least %d bytes in production", MinERPSchedulerTokenLen))
	}

	if len(errs) > 0 {
		return errors.New("invalid production config:\n  - " + strings.Join(errs, "\n  - "))
	}
	return nil
}

// validateERP checks the ERP integration settings in every environment. Error
// messages never include the API key or scheduler token values.
func (c *Config) validateERP() error {
	if c.erpEnabledBad {
		return errors.New("invalid config: ERP_INTEGRATION_ENABLED must be true, false, 1 or 0")
	}
	if c.erpOutletPushBad {
		return errors.New("invalid config: ERP_OUTLET_PUSH_ENABLED must be true, false, 1 or 0")
	}
	if !c.ERPIntegrationEnabled {
		return nil
	}
	if c.ERPBaseURL == "" || c.ERPAPIKey == "" {
		return errors.New("invalid config: ERP_BASE_URL and ERP_API_KEY must be set when ERP_INTEGRATION_ENABLED is on")
	}
	u, err := url.Parse(c.ERPBaseURL)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return errors.New("invalid config: ERP_BASE_URL must be an absolute http(s) URL")
	}
	if c.IsProd() && u.Scheme != "https" {
		return errors.New("invalid production config: ERP_BASE_URL must be https")
	}
	return nil
}
