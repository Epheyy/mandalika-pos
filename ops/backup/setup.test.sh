#!/usr/bin/env bash
# A dry run of setup.sh against a stand-in for gcloud: every step is shown, and Google is only asked to read.
# Run: bash ops/backup/setup.test.sh   (needs Python: PYTHON, default python3)
# Nothing here can reach the cloud: the stand-in is the only gcloud that the script can find (the test stops before it
# starts setup.sh when that is not so), and the settings folder of the real gcloud is an empty one.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PY="${PYTHON:-python3}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILS=0
OUT=""
check() { local name="$1"; shift; if "$@"; then echo "PASS: $name"; else echo "FAIL: $name"; printf '%s\n' "$OUT" | tail -n 15 | sed 's/^/    | /'; FAILS=$((FAILS + 1)); fi; }
said() { grep -q -- "$1" <<<"$OUT"; }

# The stand-in: it notes every call and answers like a project that holds nothing of the backup yet.
mkdir "$WORK/bin" "$WORK/config"
cat >"$WORK/bin/gcloud.py" <<'STUB_END'
import json, os, sys

args = sys.argv[1:]
with open(os.environ["STUB_CALLS"], "a", encoding="utf-8") as log:
    log.write(json.dumps(args) + "\n")
at = args.index("--project")
words = " ".join(a for a in args[:at] + args[at + 2:] if not a.startswith("--"))
on = ["run", "cloudscheduler", "secretmanager", "storage", "artifactregistry", "cloudbuild"]  # monitoring is off
if words == "auth list":
    answer = [{"account": "owner@example.com"}]
elif words.startswith("projects get-iam-policy"):
    answer = {"bindings": [{"role": "roles/owner", "members": ["user:owner@example.com"]}]}
elif words == "services list":
    answer = [{"config": {"name": name + ".googleapis.com"}} for name in on]
elif words == "secrets list":
    answer = [{"name": "projects/1/secrets/DATABASE_URL_SUPABASE"}]
elif words.startswith("secrets get-iam-policy"):
    answer = {}
elif "monitoring" in words:
    sys.exit("API monitoring.googleapis.com is not enabled")
elif words in ("iam service-accounts list", "storage buckets list", "run jobs list", "scheduler jobs list"):
    answer = []
else:
    sys.exit("the stand-in does not do this: " + words)
print(json.dumps(answer))
STUB_END
PY_PATH="$(command -v "$PY")"
printf '#!/usr/bin/env bash\nexec "%s" "%s" "$@"\n' "$PY_PATH" "$WORK/bin/gcloud.py" >"$WORK/bin/gcloud"
chmod +x "$WORK/bin/gcloud"
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) # Windows Python finds gcloud.cmd, not a shell script
    printf '@"%s" "%s" %%*\r\n' "$(cygpath -w "$PY_PATH")" "$(cygpath -w "$WORK/bin/gcloud.py")" >"$WORK/bin/gcloud.cmd" ;;
esac

# The stand-in first on PATH. A folder of the Google SDK is left out as well; a system folder (GitHub's machines keep a
# gcloud next to bash) has to stay, and there the stand-in wins by its place.
SAFE_PATH="$WORK/bin"
IFS=':' read -r -a folders <<<"$PATH"
for folder in "${folders[@]}"; do
  if [ ! -e "$folder/bash" ] && [ ! -e "$folder/bash.exe" ]; then
    [ ! -e "$folder/gcloud" ] && [ ! -e "$folder/gcloud.cmd" ] && [ ! -e "$folder/gcloud.exe" ] || continue
  fi
  SAFE_PATH="$SAFE_PATH:$folder"
done
export CLOUDSDK_CONFIG="$WORK/config" STUB_CALLS="$WORK/calls"
found="$(PATH="$SAFE_PATH" "$PY_PATH" -c 'import os, shutil; print(os.path.dirname(shutil.which("gcloud") or ""))' | tr -d '\r')"
if ! "$PY_PATH" -c 'import os, sys; sys.exit(0 if os.path.samefile(sys.argv[1], sys.argv[2]) else 1)' "$found" "$WORK/bin"; then
  echo "FAIL: the stand-in is not the gcloud that would be run; nothing was started" >&2
  exit 1
fi

# Every call must be one that only reads.
only_reads() {
  "$PY_PATH" - "$STUB_CALLS" <<'READ_END'
import json, sys
bad = []
for line in open(sys.argv[1], encoding="utf-8"):
    words = [a for a in json.loads(line) if not a.startswith("--")]
    if not (set(words) & {"list", "get-iam-policy"}) or "--lock-retention-period" in line:
        bad.append(" ".join(words))
print("\n".join(bad))
sys.exit(1 if bad else 0)
READ_END
}
dry() { : >"$STUB_CALLS"; OUT="$(PATH="$SAFE_PATH" PYTHON="$PY_PATH" bash "$ROOT/ops/backup/setup.sh" "$@" 2>&1)"; RC=$?; }

dry --alert-email alerts@example.com
# Until the owner's two public keys are in recipients.txt, the dry run says so and ends with 1.
ended_well() { [ "$RC" -eq 0 ] || { [ "$RC" -eq 1 ] && said "does not hold the two public keys yet"; }; }
check "a dry run goes to its end, also with a service that is still off" ended_well
for step in "services enable monitoring" "service-accounts create mandalika-backup-run" "service-accounts create mandalika-backup-start" \
  "buckets create gs://mandalika-pos-backup-daily" "buckets create gs://mandalika-pos-backup-monthly" \
  "buckets add-iam-policy-binding gs://mandalika-pos-backup-daily" "buckets add-iam-policy-binding gs://mandalika-pos-backup-monthly" \
  "secrets add-iam-policy-binding DATABASE_URL_SUPABASE" "monitoring channels create" "monitoring policies create .*backup-failed" \
  "monitoring policies create .*backup-missing" "run jobs deploy mandalika-backup" "run jobs add-iam-policy-binding mandalika-backup" \
  "scheduler jobs create http mandalika-backup-daily"; do
  check "it shows: $step" said "^WOULD RUN gcloud .*$step"
done
check "it says that nothing was changed" said "Nothing was changed"
check "Google was asked something" [ -s "$STUB_CALLS" ]
check "Google was only asked to read" only_reads

dry --lock-monthly
check "--lock-monthly without --apply does not end as done" [ "$RC" -ne 0 ]
check "--lock-monthly without --apply only reads" only_reads

# --apply must not reach the set-up unless both release gates pass. The real gates ask GitHub, so this runs a copy of
# setup.sh with stand-ins for them, for the image folder and for Python.
FAKE="$WORK/repo"
mkdir -p "$FAKE/ops/backup" "$FAKE/scripts/lib"
cp "$ROOT/ops/backup/setup.sh" "$FAKE/ops/backup/"
cat >"$FAKE/scripts/lib/require-green-ci.sh" <<'GATE_END'
REQUIRED_CI_WORKFLOWS="quality.yml"
RELEASE_SHA="abc"
require_green_ci() { echo "gates $REQUIRED_CI_WORKFLOWS" >>"$STUB_GATES"; [ "$GATE_CI" = ok ]; }
require_sha_on_target() { echo "target $1 $2" >>"$STUB_GATES"; [ "$GATE_TARGET" = ok ]; }
GATE_END
: >"$FAKE/ops/backup/context.sh"
printf '#!/usr/bin/env bash\necho "setup $*" >>"$STUB_GATES"\n' >"$WORK/bin/fake-python"
chmod +x "$WORK/bin/fake-python"
export STUB_GATES="$WORK/gates"
apply() { # <result of the checks> <result of the branch gate>
  : >"$STUB_GATES"
  OUT="$(GATE_CI="$1" GATE_TARGET="$2" PYTHON="$WORK/bin/fake-python" bash "$FAKE/ops/backup/setup.sh" --apply --alert-email alerts@example.com 2>&1)"
  RC=$?
  OUT="$OUT"$'\n'"$(cat "$STUB_GATES")"
}
apply ok ok
check "--apply asks for green checks, backup.yml included" said "^gates quality.yml backup.yml$"
check "--apply asks for a commit of the production branch" said "^target abc production$"
check "--apply starts the set-up with that commit" said "^setup ops/backup/setup.py .*--commit abc$"
apply no ok
check "--apply stops when the checks did not pass" eval '[ "$RC" -ne 0 ] && ! said "^setup "'
apply ok no
check "--apply stops for a commit that is not on the production branch" eval '[ "$RC" -ne 0 ] && ! said "^setup "'

[ "$FAILS" -eq 0 ] || { echo "$FAILS failure(s)"; exit 1; }
echo "all passed"
