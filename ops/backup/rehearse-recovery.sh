#!/usr/bin/env bash
# Rehearse on this machine what docs/runbooks/recovery.md does after a database is lost: a real server, the ERP stub
# (backend/cmd/erpstub), a throwaway PostgreSQL, throwaway keys, the backup job against a stand-in for Cloud Storage,
# restore.sh, db-after-restore.sh and the server again. Run by hand: bash ops/backup/rehearse-recovery.sh
# Needs what backup.test.sh needs, and Go.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../../scripts/lib/pg-test-server.sh
. "$ROOT/scripts/lib/pg-test-server.sh"
set -e # only from here: the file above expects some commands to fail
export PYTHON="${PYTHON:-python3}"
[ -z "${AGE_BIN:-}" ] || export PATH="$PATH:$(cd "$AGE_BIN" && pwd)"
command -v age >/dev/null 2>&1 && command -v age-keygen >/dev/null 2>&1 || { echo "age not found; set AGE_BIN" >&2; exit 1; }

PIDS=()
SERVER=""
cleanup() {
  for pid in "${PIDS[@]:-}" "$SERVER"; do [ -z "$pid" ] || kill "$pid" 2>/dev/null || true; done
  sleep 1
  stop_all || true
}
trap cleanup EXIT

# free_port: below 26400.
free_port() {
  local port
  while :; do
    port=$((25000 + RANDOM % 1400))
    (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null || { echo "$port"; return; }
  done
}
rand() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
wait_for() { # <url> <log>
  for _ in $(seq 1 90); do curl -s -o /dev/null "$1" && return 0; sleep 1; done
  echo "did not come up: $1" >&2; tail -n 20 "$2" >&2; return 1
}

echo "== building"
EXT=""; case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) EXT=".exe" ;; esac
mkdir "$WORK/bin" "$WORK/run" "$WORK/gcs" "$WORK/job"
for cmd in server erpstub seed; do (cd "$ROOT/backend" && go build -o "$WORK/bin/$cmd$EXT" "./cmd/$cmd"); done

API_PORT="$(free_port)"; STUB_PORT="$(free_port)"; GCS_PORT="$(free_port)"
ERP_API_KEY="$(rand 40)"; ERP_SCHEDULER_TOKEN="$(rand 48)"
SEED_ADMIN_EMAIL="rehearsal-admin@example.invalid"; SEED_ADMIN_PASSWORD="$(rand 24)"; SEED_ADMIN_NAME="Rehearsal Admin"
JWT_ACCESS_SECRET="$(rand 48)"; JWT_REFRESH_SECRET="$(rand 48)"
export ERP_API_KEY ERP_SCHEDULER_TOKEN SEED_ADMIN_EMAIL SEED_ADMIN_PASSWORD SEED_ADMIN_NAME
export REHEARSAL_API="http://127.0.0.1:$API_PORT" REHEARSAL_STUB="http://127.0.0.1:$STUB_PORT"
export REHEARSAL_STATE="$WORK/state.json"

# start_server <database> <relay on: true|false>. It runs in an empty folder, so that it cannot read backend/.env.
start_server() {
  [ -z "$SERVER" ] || { kill "$SERVER" 2>/dev/null || true; wait "$SERVER" 2>/dev/null || true; }
  (cd "$WORK/run" && exec env ENV=development PORT="$API_PORT" DATABASE_URL="$(url "$1")?sslmode=disable" REDIS_URL="" \
    JWT_ACCESS_SECRET="$JWT_ACCESS_SECRET" JWT_REFRESH_SECRET="$JWT_REFRESH_SECRET" CORS_ORIGINS="http://localhost:5173" \
    ERP_INTEGRATION_ENABLED=true ERP_RELAY_ENABLED="$2" ERP_BRAND=mandalika \
    ERP_BASE_URL="$REHEARSAL_STUB/api/integration/v1" "$WORK/bin/server$EXT") >"$WORK/server-$1-$2.log" 2>&1 &
  SERVER=$!
  wait_for "$REHEARSAL_API/livez" "$WORK/server-$1-$2.log"
}
step() { "$PYTHON" "$ROOT/ops/backup/rehearse_client.py" "$1" || { echo "rehearsal failed at: $1" >&2; exit 1; }; }

"$WORK/bin/erpstub$EXT" -addr "127.0.0.1:$STUB_PORT" -key "$ERP_API_KEY" -assigned-outlets RHL >"$WORK/stub.log" 2>&1 &
PIDS+=($!)
"$PYTHON" "$ROOT/ops/backup/fake_gcs.py" "$GCS_PORT" "$WORK/gcs" >"$WORK/gcs.log" 2>&1 &
PIDS+=($!)
wait_for "$REHEARSAL_STUB/_stub/documents" "$WORK/stub.log"

echo "== the shop before the backup"
sql postgres "CREATE DATABASE live"
(cd "$WORK/run" && DATABASE_URL="$(url live)?sslmode=disable" "$WORK/bin/seed$EXT") >"$WORK/seed.log" 2>&1 ||
  { cat "$WORK/seed.log" >&2; exit 1; }
start_server live true
step before

echo "== the backup"
for key in primary spare; do age-keygen -o "$WORK/$key.key" 2>/dev/null; done
cp -r "$ROOT/ops" "$ROOT/scripts" "$WORK/job/"
{ age-keygen -y "$WORK/primary.key"; age-keygen -y "$WORK/spare.key"; } >"$WORK/job/ops/backup/recipients.txt"
DATABASE_URL="$(url live)" DAILY_BUCKET=daily MONTHLY_BUCKET=monthly TMPDIR="$WORK" \
  GCS_ENDPOINT="http://127.0.0.1:$GCS_PORT" METADATA_ENDPOINT="http://127.0.0.1:$GCS_PORT" \
  bash "$WORK/job/ops/backup/run.sh"
COPY="$(find "$WORK/gcs/objects/daily" -type f -name '*.dump.age')"

echo "== after the backup"
step after-backup

echo "== the database is lost: restore into a new one, move the counters, serve with the relay off"
kill "$SERVER" 2>/dev/null || true; wait "$SERVER" 2>/dev/null || true; SERVER=""
new_db restored
TARGET_DATABASE_URL="$(url restored restorer)" bash "$ROOT/ops/backup/restore.sh" "$WORK/spare.key" "$COPY"
TARGET_DATABASE_URL="$(url restored restorer)" bash "$ROOT/scripts/db-after-restore.sh" >/dev/null
TARGET_DATABASE_URL="$(url restored restorer)" bash "$ROOT/scripts/db-after-restore.sh" --apply
start_server restored false
step restored

echo "== the relay on again"
start_server restored true
step relay-on
echo "rehearsal passed, $(date -u +%Y-%m-%d)"
