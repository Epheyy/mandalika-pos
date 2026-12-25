#!/usr/bin/env bash
# Make the build folder of the backup image from one commit: ops/backup/context.sh <commit> <empty folder>
# Only what the job needs, with line feeds also when git on Windows would write CRLF.
set -euo pipefail

[ "$#" = 2 ] || { echo "usage: context.sh <commit> <folder>" >&2; exit 1; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
mkdir -p "$2"
git -C "$ROOT" -c core.autocrlf=false -c core.eol=lf archive "$1" \
  ops/backup/Dockerfile ops/backup/run.sh ops/backup/upload.py ops/backup/recipients.txt scripts/db-backup.sh scripts/dsn-label.sh scripts/lib/pg-archive.sh scripts/staging/guard.sh |
  tar -x -C "$2"
cp "$2/ops/backup/Dockerfile" "$2/Dockerfile"
