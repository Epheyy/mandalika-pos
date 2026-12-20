#!/usr/bin/env bash
# Deploy the backend to Cloud Run WITHOUT moving traffic, then print the next steps.
#
# Usage: scripts/deploy-backend.sh <tag> [--env KEY=VALUE ...]
#
# --env values land in PLAIN Cloud Run env vars (never pass secrets; no commas allowed).
# The build context is a clean export of the tested commit (not the working tree) and the
# revision is labelled commit-sha=<sha>, which promote-backend.sh re-verifies against CI.
# Deploys only from commits on the deploy branch: origin's default branch, main (prod-hardening
# before its rename).
#
# Gate (A34): refuses unless HEAD is a clean, pushed commit whose four CI gates passed.
# This script never shifts traffic; promote with scripts/promote-backend.sh <tag> after
# smoking the tag URL.
set -euo pipefail

TAG="${1:-}"
[[ "$TAG" =~ ^[a-z][a-z0-9-]{1,38}[a-z0-9]$ ]] || {
  echo "usage: scripts/deploy-backend.sh <tag> [--env KEY=VALUE ...]  (tag: 3-40 chars, [a-z0-9-], starts with a letter, no trailing hyphen; --env is plain env, no secrets)" >&2
  exit 1
}
shift

ENV_VARS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --env)
      [[ "${2:-}" =~ ^[A-Za-z_][A-Za-z0-9_]*=[^,]*$ ]] || { echo "--env needs KEY=VALUE (no commas in the value)" >&2; exit 1; }
      ENV_VARS+=("$2"); shift 2 ;;
    *) echo "unknown argument '$1'" >&2; exit 1 ;;
  esac
done

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"
# shellcheck source=lib/require-green-ci.sh
source "$ROOT/scripts/lib/require-green-ci.sh"
# shellcheck source=lib/cloudrun.sh
source "$ROOT/scripts/lib/cloudrun.sh"
require_green_ci || exit 1
DEPLOY_BRANCH=$(deploy_branch) || exit 1
# Full ref: a local branch or tag named "origin/<x>" must not stand in for the remote one.
git merge-base --is-ancestor "$RELEASE_SHA" "refs/remotes/origin/$DEPLOY_BRANCH" || {
  echo "deploy refused: ${RELEASE_SHA:0:7} is not on origin/$DEPLOY_BRANCH (the deploy branch)" >&2
  exit 1
}

# Upload exactly the tested commit: untracked/ignored files under backend/ must not ship.
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git archive "$RELEASE_SHA" backend | tar -x -C "$TMP"

PREV=$(cr_field revisionName)
[ -n "$PREV" ] || { echo "could not determine the current 100% revision (rollback target)" >&2; exit 1; }
echo "current 100% revision (rollback target): $PREV"

# Connection budget (A32): every instance holds up to DB_MAX_CONNS (backend default 10)
# pooled connections to Neon, so MAX_INSTANCES x DB_MAX_CONNS must fit the Neon pooled
# endpoint's client limit. Default 4 x 10 = 40. Raise MAX_INSTANCES (env) only together
# with a matching DB_MAX_CONNS (--env DB_MAX_CONNS=n) that keeps the product within it.
MAX_INSTANCES="${MAX_INSTANCES:-4}"
[[ "$MAX_INSTANCES" =~ ^[1-9][0-9]*$ ]] || { echo "MAX_INSTANCES must be an integer >= 1 (got '$MAX_INSTANCES')" >&2; exit 1; }

ARGS=(--source "$TMP/backend" --labels "commit-sha=$RELEASE_SHA,deploy-tag=$TAG" --region "$REGION" --project "$PROJECT" --no-traffic --tag "$TAG" --max-instances "$MAX_INSTANCES" --quiet)
if [ ${#ENV_VARS[@]} -gt 0 ]; then
  JOINED=$(IFS=,; echo "${ENV_VARS[*]}")
  ARGS+=(--update-env-vars "$JOINED")
fi
gcloud run deploy "$SERVICE" "${ARGS[@]}"

TAG_URL=$(cr_field url "$TAG")
[ -n "$TAG_URL" ] || { echo "deployed, but could not read the tag URL for '$TAG'" >&2; exit 1; }

cat <<EOT

Deployed ${RELEASE_SHA:0:7} to tag '$TAG' (0% traffic): $TAG_URL

Next (nothing has been promoted):
  smoke:     curl -s $TAG_URL/readyz
  promote:   scripts/promote-backend.sh $TAG
             (= gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT --to-tags $TAG=100)
  rollback:  gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT --to-revisions $PREV=100
EOT
