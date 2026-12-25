#!/usr/bin/env bash
# Set up the daily backup in Google Cloud (owner's approval needed). Run from the repository in Git Bash:
#
#   ops/backup/setup.sh --alert-email <address>            shows every step, changes nothing
#   ops/backup/setup.sh --apply --alert-email <address>    does it; only a commit of main whose checks passed
#   ops/backup/setup.sh --lock-monthly                     shows the lock of the monthly retention, changes nothing
#   ops/backup/setup.sh --apply --lock-monthly             locks it for good; asks first
#
# What the steps are: docs/runbooks/backup.md. The logic is in setup.py.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PY="${PYTHON:-python}"
cd "$ROOT"

APPLY=""
LOCK=""
for arg in "$@"; do
  case "$arg" in --apply) APPLY=1 ;; --lock-monthly) LOCK=1 ;; esac
done
# A dry run and the lock deploy nothing, so they need no image folder and no commit.
if [ -z "$APPLY" ] || [ -n "$LOCK" ]; then exec "$PY" ops/backup/setup.py "$@"; fi

# shellcheck source=../../scripts/lib/require-green-ci.sh
. scripts/lib/require-green-ci.sh
# The job's own tests run in backup.yml, which is not one of the release gates for the server.
REQUIRED_CI_WORKFLOWS="$REQUIRED_CI_WORKFLOWS backup.yml"
require_green_ci || exit 1
require_sha_on_target "$RELEASE_SHA" production || exit 1

# A path inside the repository: Windows programs understand it, and it is removed at the end.
FOLDER="$(mktemp -d ./.backup-image.XXXXXX)"
trap 'rm -rf "$FOLDER"' EXIT
bash ops/backup/context.sh "$RELEASE_SHA" "$FOLDER"
"$PY" ops/backup/setup.py "$@" --source "$FOLDER" --commit "$RELEASE_SHA"
