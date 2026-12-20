#!/usr/bin/env bash
# Tests for guard.sh with FAKE connection strings only. Run: bash scripts/staging/guard.test.sh
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=guard.sh
source "$here/guard.sh"
FAILS=0
PROD="postgresql://postgres.prodref:pw1@aws-0-ap.pooler.supabase.com:5432/postgres"
PROD_DIRECT="postgresql://postgres:pw1@db.prodref.supabase.co:5432/postgres"
NEON="postgres://neon_owner:pw2@ep-x.neon.tech/neondb?sslmode=require"
STG="postgresql://postgres.stgref:pw3@aws-0-ap.pooler.supabase.com:5432/postgres"
t() { # name want(0|1) target prod...
  local name="$1" want="$2"; shift 2
  staging_assert_target "$@" >/dev/null 2>&1; local rc=$?
  { [ "$want" = 0 ] && [ $rc -eq 0 ]; } || { [ "$want" = 1 ] && [ $rc -ne 0 ]; } && echo "PASS: $name" || { echo "FAIL: $name (rc=$rc)"; FAILS=$((FAILS+1)); }
}
t "distinct staging project passes" 0 "$STG" "$PROD" "$NEON"
t "identical to production refused" 1 "$PROD" "$PROD" "$NEON"
t "identical to the Neon URL refused" 1 "$NEON" "$PROD" "$NEON"
t "same database, other password refused" 1 "postgresql://postgres.prodref:other@aws-0-ap.pooler.supabase.com:5432/postgres?sslmode=require" "$PROD" "$NEON"
t "same project, transaction pooler port refused" 1 "postgresql://postgres.prodref:pw1@aws-0-ap.pooler.supabase.com:6543/postgres" "$PROD" "$NEON"
t "same project, direct host refused" 1 "$PROD_DIRECT" "$PROD" "$NEON"
t "same project, host in upper case and no port refused" 1 "postgresql://postgres.prodref:pw1@AWS-0-AP.pooler.supabase.com/postgres" "$PROD" "$NEON"
t "production given as direct host, target via pooler refused" 1 "postgresql://postgres.prodref:x@aws-0-ap.pooler.supabase.com:6543/postgres" "$PROD_DIRECT" "$NEON"
t "target without a project ref refused" 1 "postgresql://someone:pw@other.example.com:5432/postgres" "$PROD" "$NEON"
t "keyword production URL refused (cannot compare)" 1 "$STG" "host=h dbname=d password=x" "$NEON"
t "empty target refused" 1 "" "$PROD" "$NEON"
t "unreadable production URL refused" 1 "$STG" "$PROD" ""
t "no production URL given refused" 1 "$STG"
t "keyword DSN target refused" 1 "host=h dbname=d password=x" "$PROD" "$NEON"
t "two @ target refused" 1 "postgres://u:p@w@h:5432/d" "$PROD" "$NEON"
out=$(staging_assert_target "$PROD" "$PROD" 2>&1); case "$out" in *pw1*|*prodref*) echo "FAIL: message leaks the URL"; FAILS=$((FAILS+1));; *) echo "PASS: refusal message shows no URL";; esac
[ "$FAILS" -eq 0 ] || { echo "$FAILS failure(s)"; exit 1; }
echo "all passed"
