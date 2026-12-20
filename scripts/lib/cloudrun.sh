# Sourced helpers for the backend deploy/promote scripts (Cloud Run service mandalika-pos,
# or mandalika-pos-staging after `cr_target staging`). Sourcing alone = production.
TARGET="production"
SERVICE="mandalika-pos"
REGION="asia-southeast2"
PROJECT="mandalika-pos"
DEFAULT_MAX_INSTANCES=4
STAGING_SERVICE_ACCOUNT_NAME="mandalika-pos-staging-run"
STAGING_DB_SECRET="DATABASE_URL_STAGING"

# cr_target <production|staging>: choose which Cloud Run service the helpers act on.
# Anything else is refused, so a typo never falls back to production silently.
cr_target() {
  case "${1:-}" in
    production) TARGET=production; SERVICE="mandalika-pos"; DEFAULT_MAX_INSTANCES=4 ;;
    staging) TARGET=staging; SERVICE="mandalika-pos-staging"; DEFAULT_MAX_INSTANCES=2 ;;
    *) echo "unknown target '${1:-}' (use production or staging)" >&2; return 1 ;;
  esac
}

# cr_assert_tag <tag>: staging tags start with "stg-", production tags never do. Traffic tags are per
# service and never removed, so a forgotten --target can never promote an old production revision that
# happens to carry the same tag name as a staging deploy.
cr_assert_tag() {
  case "$TARGET:$1" in
    staging:stg-*|production:stg-*)
      [ "$TARGET" = staging ] || { echo "refused: tags starting with stg- are for --target staging" >&2; return 1; } ;;
    staging:*) echo "refused: staging tags must start with stg- (got '$1')" >&2; return 1 ;;
  esac
}

# cr_assert_staging_service: refuse unless the service exists, runs as the dedicated staging
# service account and maps DATABASE_URL to the staging secret (never a production secret).
cr_assert_staging_service() {
  local json
  json=$(gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT" --format=json 2>/dev/null) || {
    echo "deploy refused: Cloud Run service $SERVICE does not exist yet (the first staging deploy is done by hand)" >&2
    return 1
  }
  printf '%s' "$json" | GCP_PROJECT="$PROJECT" STAGING_SA="$STAGING_SERVICE_ACCOUNT_NAME" STAGING_SECRET="$STAGING_DB_SECRET" python -c "
import sys,json,os
d=json.load(sys.stdin)
spec=d.get('spec',{}).get('template',{}).get('spec',{})
sa=spec.get('serviceAccountName','')
want=os.environ['STAGING_SA']
if sa != want+'@'+os.environ['GCP_PROJECT']+'.iam.gserviceaccount.com':
    print('deploy refused: service runs as \'%s\', not %s' % (sa, want), file=sys.stderr); sys.exit(1)
allenv=[e for c in spec.get('containers',[]) for e in c.get('env',[])]
appenv=[e.get('value','') for e in allenv if e.get('name')=='APP_ENV']
if appenv!=['staging']:
    print('deploy refused: APP_ENV must be staging on this service (found %s)' % appenv, file=sys.stderr); sys.exit(1)
envs=[e for e in allenv if e.get('name')=='DATABASE_URL']
ref=[e.get('valueFrom',{}).get('secretKeyRef',{}).get('name','') for e in envs]
if ref!=[os.environ['STAGING_SECRET']]:
    print('deploy refused: DATABASE_URL must map to secret %s (found %s)' % (os.environ['STAGING_SECRET'], ref), file=sys.stderr); sys.exit(1)
"
}

# Print the Cloud Run traffic entries as JSON.
cr_traffic_json() {
  gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT" --format=json |
    python -c "import sys,json;print(json.dumps(json.load(sys.stdin).get('status',{}).get('traffic',[])))"
}

# cr_field <field> [tag]: with no tag, the field of the entry serving 100% of traffic
# (untagged entry preferred); with a tag, the field of the entry carrying that tag.
cr_field() {
  cr_traffic_json | CR_FIELD="$1" CR_TAG="${2:-}" python -c "
import sys,json,os
t=json.load(sys.stdin); f=os.environ['CR_FIELD']; tag=os.environ['CR_TAG']
if tag:
    c=[e for e in t if e.get('tag')==tag]
else:
    c=[e for e in t if e.get('percent')==100]
print((c[0].get(f,'') if c else ''))
"
}

# cr_revision_label <tag> <label>: label value on the revision carrying that traffic tag.
cr_revision_label() {
  local rev
  rev=$(cr_field revisionName "$1")
  [ -n "$rev" ] || return 1
  gcloud run revisions describe "$rev" --region "$REGION" --project "$PROJECT" --format=json |
    CR_LABEL="$2" python -c "
import sys,json,os
print(json.load(sys.stdin).get('metadata',{}).get('labels',{}).get(os.environ['CR_LABEL'],''))
"
}
