#!/usr/bin/env bash
# Unit tests for cloudrun.sh target selection and the staging-service guard (gcloud is stubbed).
# Run: bash scripts/lib/cloudrun.test.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=cloudrun.sh
source "$HERE/cloudrun.sh"
FAILS=0
ok() { echo "PASS: $1"; }
bad() { echo "FAIL: $1"; FAILS=$((FAILS + 1)); }

[ "$SERVICE" = mandalika-pos ] && [ "$TARGET" = production ] && [ "$DEFAULT_MAX_INSTANCES" = 4 ] && ok "sourcing alone is production" || bad "sourcing alone is production"
cr_target staging; [ "$SERVICE" = mandalika-pos-staging ] && [ "$DEFAULT_MAX_INSTANCES" = 2 ] && ok "staging service and instance cap" || bad "staging service and instance cap"
cr_target production; [ "$SERVICE" = mandalika-pos ] && [ "$DEFAULT_MAX_INSTANCES" = 4 ] && ok "back to production" || bad "back to production"
cr_target prod 2>/dev/null && bad "typo target refused" || { [ "$SERVICE" = mandalika-pos ] && ok "typo target refused, service unchanged" || bad "typo changed service"; }
cr_target "" 2>/dev/null && bad "empty target refused" || ok "empty target refused"

# service_json <service account> <db secret name or empty>
service_json() {
  python -c "
import json,sys
sa,secret=sys.argv[1],sys.argv[2]
ae=sys.argv[3] if len(sys.argv)>3 else 'staging'
env=[{'name':'APP_ENV','value':ae}] if ae!='-' else []
if secret: env.append({'name':'DATABASE_URL','valueFrom':{'secretKeyRef':{'name':secret,'key':'latest'}}})
print(json.dumps({'spec':{'template':{'spec':{'serviceAccountName':sa,'containers':[{'env':env}]}}}}))
" "$1" "$2" "${3:-staging}"
}
check() { # name want(0|1) sa secret
  GCLOUD_JSON=$(service_json "$3" "$4" "${5:-staging}")
  gcloud() { printf '%s' "$GCLOUD_JSON"; }
  cr_target staging
  cr_assert_staging_service >/dev/null 2>&1; local rc=$?
  { [ "$2" = 0 ] && [ $rc -eq 0 ]; } || { [ "$2" = 1 ] && [ $rc -ne 0 ]; } && ok "$1" || bad "$1 (rc=$rc)"
}
check "staging account + staging secret passes" 0 "mandalika-pos-staging-run@mandalika-pos.iam.gserviceaccount.com" DATABASE_URL_STAGING
check "production secret refused" 1 "mandalika-pos-staging-run@mandalika-pos.iam.gserviceaccount.com" DATABASE_URL_SUPABASE
check "old Neon secret refused" 1 "mandalika-pos-staging-run@mandalika-pos.iam.gserviceaccount.com" DATABASE_URL
check "no DATABASE_URL secret refused" 1 "mandalika-pos-staging-run@mandalika-pos.iam.gserviceaccount.com" ""
check "default compute account refused" 1 "538849926142-compute@developer.gserviceaccount.com" DATABASE_URL_STAGING
check "same name in another project refused" 1 "mandalika-pos-staging-run@other-project.iam.gserviceaccount.com" DATABASE_URL_STAGING
check "APP_ENV unset refused" 1 "mandalika-pos-staging-run@mandalika-pos.iam.gserviceaccount.com" DATABASE_URL_STAGING -
check "APP_ENV production refused" 1 "mandalika-pos-staging-run@mandalika-pos.iam.gserviceaccount.com" DATABASE_URL_STAGING production
check "look-alike account name refused" 1 "mandalika-pos-staging-run-evil@x.iam.gserviceaccount.com" DATABASE_URL_STAGING
cr_target staging
cr_assert_tag stg-x1 2>/dev/null && ok "staging tag with stg- passes" || bad "staging tag with stg- passes"
cr_assert_tag wc1217 2>/dev/null && bad "staging tag without stg- refused" || ok "staging tag without stg- refused"
cr_target production
cr_assert_tag wc1217 2>/dev/null && ok "production tag passes" || bad "production tag passes"
cr_assert_tag stg-x1 2>/dev/null && bad "production refuses stg- tag" || ok "production refuses stg- tag"
gcloud() { return 1; }; cr_target staging
cr_assert_staging_service >/dev/null 2>&1 && bad "missing service refused" || ok "missing service refused"

[ "$FAILS" -eq 0 ] || { echo "$FAILS failure(s)"; exit 1; }
echo "all passed"
