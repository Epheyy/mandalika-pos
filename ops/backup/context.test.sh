#!/usr/bin/env bash
# Tests for context.sh, on the last commit. Run: bash ops/backup/context.test.sh
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILS=0
check() { local name="$1"; shift; if "$@"; then echo "PASS: $name"; else echo "FAIL: $name"; FAILS=$((FAILS + 1)); fi; }
is() { [ "$1" = "$2" ] || { echo "    got '$1', want '$2'"; return 1; }; }

check "the build folder is made" bash "$ROOT/ops/backup/context.sh" HEAD "$WORK/context"
check "it holds exactly the files of the job" is \
  "$(cd "$WORK/context" && find . -type f | sed 's|^\./||' | LC_ALL=C sort | tr '\n' ' ')" \
  "Dockerfile ops/backup/Dockerfile ops/backup/recipients.txt ops/backup/run.sh ops/backup/upload.py scripts/db-backup.sh scripts/dsn-label.sh scripts/lib/pg-archive.sh scripts/staging/guard.sh "
check "no file has a carriage return" is "$(cd "$WORK/context" && find . -type f | while read -r f; do [ "$(tr -cd '\r' <"$f" | wc -c)" -eq 0 ] || echo "$f"; done)" ""
check "the image is the one of the PostgreSQL gate" is \
  "$(sed -nE 's/^FROM .*@(sha256:[0-9a-f]{64})$/\1/p' "$WORK/context/Dockerfile")" \
  "$(sed -nE 's/^IMAGE_DIGEST = "(sha256:[0-9a-f]{64})"$/\1/p' "$ROOT/scripts/ci/postgres_gate.py")"

[ "$FAILS" -eq 0 ] || { echo "$FAILS failure(s)"; exit 1; }
echo "all passed"
