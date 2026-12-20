package config

import (
	"strings"
	"testing"
)

func TestParseAppEnv(t *testing.T) {
	tests := []struct {
		raw     string
		env     string
		set     bool
		wantBad string
	}{
		{"", AppEnvProduction, false, ""},
		{"  ", AppEnvProduction, false, ""},
		{"production", AppEnvProduction, true, ""},
		{"Staging", AppEnvStaging, true, ""},
		{" staging ", AppEnvStaging, true, ""},
		{"stagng", AppEnvProduction, true, "stagng"},
		{"prod", AppEnvProduction, true, "prod"},
	}
	for _, tt := range tests {
		env, set, bad := parseAppEnv(tt.raw)
		if env != tt.env || set != tt.set || bad != tt.wantBad {
			t.Errorf("parseAppEnv(%q) = (%q,%v,%q), want (%q,%v,%q)", tt.raw, env, set, bad, tt.env, tt.set, tt.wantBad)
		}
	}
}

func TestValidateAppEnv(t *testing.T) {
	const stagingLink = "https://mandalika-pos-staging-538849926142.asia-southeast2.run.app"
	tests := []struct {
		name    string
		mutate  func(*Config)
		wantErr string
	}{
		{"unset APP_ENV is production and passes", func(c *Config) {}, ""},
		{"explicit production passes", func(c *Config) { c.AppEnv = AppEnvProduction; c.appEnvSet = true }, ""},
		{"typo is refused, never production", func(c *Config) { c.appEnvBad = "stagng" }, "APP_ENV"},
		{"staging with its own link passes", func(c *Config) {
			c.AppEnv = AppEnvStaging
			c.PublicLinkBaseURL = stagingLink
		}, ""},
		{"staging with PUBLIC_LINK_BASE_URL unset is refused", func(c *Config) {
			c.AppEnv = AppEnvStaging
			c.publicLinkUnset = true
			c.PublicLinkBaseURL = DefaultPublicLinkBaseURL
		}, "PUBLIC_LINK_BASE_URL"},
		{"staging pointing at production's address is refused", func(c *Config) {
			c.AppEnv = AppEnvStaging
			c.PublicLinkBaseURL = DefaultPublicLinkBaseURL
		}, "PUBLIC_LINK_BASE_URL"},
		{"staging with an upper-case production host is refused", func(c *Config) {
			c.AppEnv = AppEnvStaging
			c.PublicLinkBaseURL = "https://MANDALIKA-POS-538849926142.asia-southeast2.run.app"
		}, "PUBLIC_LINK_BASE_URL"},
		{"staging with production's host and port is refused", func(c *Config) {
			c.AppEnv = AppEnvStaging
			c.PublicLinkBaseURL = "https://mandalika-pos-538849926142.asia-southeast2.run.app:443"
		}, "PUBLIC_LINK_BASE_URL"},
		{"staging with production's host and a path is refused", func(c *Config) {
			c.AppEnv = AppEnvStaging
			c.PublicLinkBaseURL = DefaultPublicLinkBaseURL + "/x"
		}, "PUBLIC_LINK_BASE_URL"},
		{"production with the default link still passes", func(c *Config) {
			c.PublicLinkBaseURL = DefaultPublicLinkBaseURL
			c.publicLinkUnset = true
		}, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := base("production")
			tt.mutate(c)
			err := c.Validate()
			if tt.wantErr == "" {
				if err != nil {
					t.Fatalf("want nil, got %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
				t.Fatalf("want error containing %q, got %v", tt.wantErr, err)
			}
		})
	}
}

func TestLoadAppEnvAndSentryEnvironment(t *testing.T) {
	tests := []struct {
		name      string
		appEnv    string
		sentryEnv string
		env       string
		want      string
		wantStage bool
	}{
		{"nothing set keeps ENV as before", "", "", "production", "production", false},
		{"development keeps ENV", "", "", "development", "development", false},
		{"APP_ENV staging names Sentry", "staging", "", "production", "staging", true},
		{"SENTRY_ENVIRONMENT wins", "staging", "qa", "production", "qa", true},
		{"SENTRY_ENVIRONMENT alone", "", "qa", "production", "qa", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("APP_ENV", tt.appEnv)
			t.Setenv("SENTRY_ENVIRONMENT", tt.sentryEnv)
			t.Setenv("ENV", tt.env)
			t.Setenv("PUBLIC_LINK_BASE_URL", "https://staging.example.test")
			c := Load()
			if got := c.SentryEnvironment(); got != tt.want {
				t.Errorf("SentryEnvironment() = %q, want %q", got, tt.want)
			}
			if c.IsStaging() != tt.wantStage {
				t.Errorf("IsStaging() = %v, want %v", c.IsStaging(), tt.wantStage)
			}
		})
	}
}

func TestLoadStagingBlankLinkIsRefused(t *testing.T) {
	t.Setenv("APP_ENV", "staging")
	t.Setenv("PUBLIC_LINK_BASE_URL", "")
	c := Load()
	err := c.Validate()
	if err == nil || !strings.Contains(err.Error(), "PUBLIC_LINK_BASE_URL") {
		t.Fatalf("blank link on staging must be refused, got %v", err)
	}
}
