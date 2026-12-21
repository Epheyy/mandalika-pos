#!/usr/bin/env bash
# Copy production's test data into the staging database and neutralise it (S5).
# Plan: docs/plans/2026-12-20-staging-plan.md section 1. Run one subcommand per owner approval.
#
#   copy-prod-to-staging.sh inspect              read-only on production: version, size, extensions
#   copy-prod-to-staging.sh dump <file>          read-only on production: pg_dump of schema public
#   TRGM_SCHEMA=<s> CRYPTO_SCHEMA=<s> copy-prod-to-staging.sh restore <file>   WRITES staging: extensions, then the dump (single transaction)
#   copy-prod-to-staging.sh neutralise           WRITES staging: neutralise.sql, then read-back
#   copy-prod-to-staging.sh reset-admin          WRITES staging: admin password = SEED_ADMIN_PASSWORD_STAGING
#   copy-prod-to-staging.sh counts <prod|staging> order/product/shift/user counts, to compare after a restore
#
# Secrets come from GCP Secret Manager and are never printed. Production's database URLs are
# DATABASE_URL_SUPABASE and DATABASE_URL (the old Neon one); the target is DATABASE_URL_STAGING.
# Every write refuses a target equal to a production URL (scripts/staging/guard.sh) and needs the
# target's label typed back. The dump holds customer data: keep it outside the repo, delete it after the restore.
set -euo pipefail
export CLOUDSDK_CORE_DISABLE_FILE_LOGGING=1   # secrets must not land in gcloud's log files

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source=../dsn-label.sh
. "$ROOT/scripts/dsn-label.sh"
# shellcheck source=guard.sh
. "$HERE/guard.sh"

GCP_PROJECT=mandalika-pos
secret() { gcloud secrets versions access latest --project "$GCP_PROJECT" --secret="$1"; }
PSQL=(psql -X)   # -X: never run the operator's ~/.psqlrc
need() { command -v "$1" >/dev/null 2>&1 || { echo "missing tool: $1" >&2; exit 1; }; }

load_urls() {
  PROD_URL="$(secret DATABASE_URL_SUPABASE)"
  NEON_URL="$(secret DATABASE_URL)"
}
load_target() {
  load_urls
  STAGING_URL="$(secret DATABASE_URL_STAGING)"
  staging_assert_target "$STAGING_URL" "$PROD_URL" "$NEON_URL" || exit 1
  local ref typed
  ref="$(staging_ref "$STAGING_URL")"
  echo "target (staging): $(dsn_label "$STAGING_URL"), Supabase project ref: $ref"
  echo "(compare this ref with the staging project in the Supabase dashboard; production's ref is different)"
  read -r -p "type the project ref to continue: " typed </dev/stdin || { echo "no confirmation read" >&2; exit 1; }
  [ "$typed" = "$ref" ] || { echo "ref did not match; nothing was changed" >&2; exit 1; }
}

cmd="${1:-}"
case "$cmd" in
  inspect)
    need psql; load_urls
    echo "source (production): $(dsn_label "$PROD_URL")"
    "${PSQL[@]}" "$PROD_URL" -At -c "SELECT version();" \
      -c "SELECT pg_size_pretty(pg_database_size(current_database()));" \
      -c "SELECT extname||' in '||extnamespace::regnamespace FROM pg_extension ORDER BY 1;"
    ;;
  dump)
    need pg_dump; load_urls
    out="${2:?usage: dump <file>}"
    mkdir -p "$(dirname "$out")"
    out="$(cd "$(dirname "$out")" && pwd -P)/$(basename "$out")"
    [ ! -e "$out" ] || { echo "refused: $out exists" >&2; exit 1; }
    case "$out" in "$ROOT"/*) echo "refused: keep the dump (customer data) outside the repo" >&2; exit 1 ;; esac
    umask 077
    trap 'rm -f "$out"' ERR
    echo "dumping schema public from $(dsn_label "$PROD_URL") (read only; not during a production release)"
    pg_dump --no-owner --no-acl -Fc --schema=public --lock-wait-timeout=10s -f "$out" "$PROD_URL"
    trap - ERR
    echo "dump written: $out ($(wc -c <"$out") bytes). Delete it after the restore."
    ;;
  restore)
    need pg_restore; need psql; load_target
    dump="${2:?usage: restore <file>}"
    [ -f "$dump" ] || { echo "no such dump: $dump" >&2; exit 1; }
    # The dump's index definitions name pg_trgm's schema, so staging must create the extensions in the
    # same schemas as production first. Read them with `inspect` and pass them:
    # TRGM_SCHEMA (pg_trgm, e.g. public) and CRYPTO_SCHEMA (pgcrypto, e.g. extensions).
    trgm="${TRGM_SCHEMA:?set TRGM_SCHEMA to the schema production keeps pg_trgm in (see inspect)}"
    crypto="${CRYPTO_SCHEMA:?set CRYPTO_SCHEMA to the schema production keeps pgcrypto in (see inspect)}"
    [[ "$trgm" =~ ^[a-z_][a-z0-9_]*$ && "$crypto" =~ ^[a-z_][a-z0-9_]*$ ]] || { echo "TRGM_SCHEMA and CRYPTO_SCHEMA must be plain schema names" >&2; exit 1; }
    "${PSQL[@]}" "$STAGING_URL" -v ON_ERROR_STOP=1 -q \
      -c "CREATE SCHEMA IF NOT EXISTS $crypto" \
      -c "CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA $crypto" \
      -c "CREATE SCHEMA IF NOT EXISTS $trgm" \
      -c "CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA $trgm"
    list="$(mktemp)"; trap 'rm -f "$list"' EXIT
    # Supabase already has schema public: drop its CREATE SCHEMA entry from the restore list.
    pg_restore -l "$dump" | grep -v -e ' SCHEMA - public ' -e ' COMMENT - SCHEMA public ' >"$list"
    pg_restore --no-owner --no-acl --single-transaction --exit-on-error -L "$list" -d "$STAGING_URL" "$dump"
    # Marker: only a database filled by this restore has it; neutralise and reset-admin refuse without it.
    "${PSQL[@]}" "$STAGING_URL" -v ON_ERROR_STOP=1 -q \
      -c "CREATE TABLE public._staging_copy (restored_at timestamptz NOT NULL DEFAULT now())" \
      -c "INSERT INTO public._staging_copy DEFAULT VALUES" -c "ANALYZE"
    echo "restore ok; run: counts staging, then neutralise"
    ;;
  neutralise)
    need psql; load_target
    "${PSQL[@]}" "$STAGING_URL" -v ON_ERROR_STOP=1 -q -f "$HERE/neutralise.sql"
    echo "neutralise ok (read-back inside the transaction passed)"
    ;;
  reset-admin)
    need go; need psql; load_target
    admin_email="${SEED_ADMIN_EMAIL:?set SEED_ADMIN_EMAIL to the production admin email (the one ota-release.sh logs in with)}"
    marker=$("${PSQL[@]}" "$STAGING_URL" -At -c "SELECT to_regclass('public._staging_copy') IS NOT NULL")
    [ "$marker" = t ] || { echo "refused: public._staging_copy is missing, this is not a restored staging copy" >&2; exit 1; }
    pw="$(secret SEED_ADMIN_PASSWORD_STAGING)"
    # cmd/seed reads these from the environment, set only for this child process. Run it from the commit
    # you are about to deploy: seed also runs migrations. The flag needs APP_ENV=staging (S2).
    ( cd "$ROOT/backend" && DATABASE_URL="$STAGING_URL" SEED_ADMIN_PASSWORD="$pw" SEED_ADMIN_EMAIL="$admin_email" APP_ENV=staging go run ./cmd/seed -reset-admin-password )
    unset pw
    ;;
  counts)
    need psql; load_urls
    case "${2:-}" in
      prod) url="$PROD_URL" ;;
      staging) STAGING_URL="$(secret DATABASE_URL_STAGING)"; staging_assert_target "$STAGING_URL" "$PROD_URL" "$NEON_URL" || exit 1; url="$STAGING_URL" ;;
      *) echo "usage: counts <prod|staging>" >&2; exit 1 ;;
    esac
    echo "$(dsn_label "$url")"
    "${PSQL[@]}" "$url" -At -c "SELECT 'orders='||count(*) FROM orders UNION ALL SELECT 'products='||count(*) FROM products UNION ALL SELECT 'shifts='||count(*) FROM shifts UNION ALL SELECT 'users='||count(*) FROM users UNION ALL SELECT 'outlets='||count(*) FROM outlets;"
    ;;
  *)
    sed -n 2,13p "$0" | sed 's/^# \{0,1\}//' >&2
    exit 1
    ;;
esac
