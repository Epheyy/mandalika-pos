#!/usr/bin/env bash
# Unit tests for require-green-ci.sh: the git/gh seams are stubbed with shell functions.
# Run: bash scripts/lib/require-green-ci.test.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=require-green-ci.sh
source "$HERE/require-green-ci.sh"

FAILS=0
SHA40="0123456789abcdef0123456789abcdef01234567"

# Default stubs = everything green; each case overrides one seam.
reset_stubs() {
  _rgc_tree_clean() { return 0; }
  _rgc_head_sha() { echo "$SHA40"; }
  _rgc_branch() { echo "main"; }
  _rgc_fetch() { return 0; }
  _rgc_in_remote() { return 0; }
  _rgc_have_gh() { return 0; }
  _rgc_remote_default() { echo "main"; }
  _rgc_tracking_exists() { return 0; }
  _rgc_run_state() { printf "completed|success|https://example.test/run/1
"; }
  unset RELEASE_SHA
}

# expect <name> <0|1>  (0 = require_green_ci should succeed)
expect() {
  local name="$1" want="$2" out rc
  out=$(require_green_ci 2>&1); rc=$?
  if { [ "$want" = 0 ] && [ $rc -eq 0 ]; } || { [ "$want" = 1 ] && [ $rc -ne 0 ]; }; then
    echo "PASS: $name"
  else
    echo "FAIL: $name (rc=$rc, want_success=$want)"; echo "$out" | sed 's/^/    /'; FAILS=$((FAILS + 1))
  fi
  LAST_OUT="$out"
}

reset_stubs; _rgc_tree_clean() { return 1; }
expect "dirty tracked tree fails" 1

reset_stubs; _rgc_in_remote() { return 1; }
expect "HEAD not in any remote branch fails" 1

reset_stubs; _rgc_branch() { echo HEAD; }
expect "detached HEAD contained in a remote branch passes" 0

reset_stubs; _rgc_branch() { echo HEAD; }; _rgc_in_remote() { return 1; }
expect "detached HEAD not in a remote branch fails" 1

reset_stubs; _rgc_fetch() { return 1; }
expect "fetch failure fails" 1

reset_stubs; _rgc_have_gh() { return 1; }
expect "missing gh fails" 1

reset_stubs; _rgc_run_state() { [ "$1" = backend.yml ] && printf "completed|failure|https://example.test/run/2
" || printf "completed|success|u
"; }
expect "one gate failed fails" 1
case "$LAST_OUT" in *backend.yml*) ;; *) echo "FAIL: failure message names the gate"; FAILS=$((FAILS + 1));; esac

reset_stubs; _rgc_run_state() { [ "$1" = postgres.yml ] && printf "in_progress|none|https://example.test/run/3
" || printf "completed|success|u
"; }
expect "one gate in progress fails" 1
reset_stubs; _rgc_run_state() { [ "$1" = postgres.yml ] && printf "in_progress||https://example.test/run/4
" || printf "completed|success|u
"; }
expect "in-progress with empty conclusion fails" 1
case "$LAST_OUT" in *"status=in_progress conclusion=none https://example.test/run/4"*) echo "PASS: empty conclusion shown as none";; *) echo "FAIL: empty conclusion message: $LAST_OUT"; FAILS=$((FAILS + 1));; esac
reset_stubs; _rgc_run_state() { [ "$1" = postgres.yml ] && printf "in_progress|none|https://example.test/run/3
" || printf "completed|success|u
"; }
expect "in-progress with none conclusion fails" 1
case "$LAST_OUT" in *"status=in_progress conclusion=none https://example.test/run/3"*) echo "PASS: in-progress message fields";; *) echo "FAIL: in-progress message: $LAST_OUT"; FAILS=$((FAILS + 1));; esac

reset_stubs; _rgc_run_state() { [ "$1" = browser.yml ] && return 0 || printf "completed|success|u
"; }
expect "one gate missing (no run) fails" 1

reset_stubs; _rgc_run_state() { return 1; }
expect "gh query error fails" 1

reset_stubs
expect "all green succeeds" 0
# require_green_ci must run in the caller's shell for RELEASE_SHA to be exported.
reset_stubs; require_green_ci >/dev/null 2>&1
if [ "${RELEASE_SHA:-}" = "$SHA40" ]; then echo "PASS: RELEASE_SHA set on success"; else echo "FAIL: RELEASE_SHA not set"; FAILS=$((FAILS + 1)); fi
case "$LAST_OUT" in *"CI green on 0123456 (main): quality, backend, postgres, browser"*) echo "PASS: success message";; *) echo "FAIL: success message: $LAST_OUT"; FAILS=$((FAILS + 1));; esac

reset_stubs; _rgc_tree_clean() { return 1; }; require_green_ci >/dev/null 2>&1
[ -z "${RELEASE_SHA:-}" ] && echo "PASS: RELEASE_SHA unset on failure" || { echo "FAIL: RELEASE_SHA set on failure"; FAILS=$((FAILS + 1)); }

# --- require_green_ci_for_sha: no tree/branch requirement, just the four gates ---
expect_sha() {
  local name="$1" want="$2" sha="$3" rc
  require_green_ci_for_sha "$sha" >/dev/null 2>&1; rc=$?
  if { [ "$want" = 0 ] && [ $rc -eq 0 ]; } || { [ "$want" = 1 ] && [ $rc -ne 0 ]; }; then echo "PASS: $name"; else echo "FAIL: $name (rc=$rc)"; FAILS=$((FAILS + 1)); fi
}
reset_stubs; _rgc_tree_clean() { return 1; }; _rgc_in_remote() { return 1; }
expect_sha "for_sha ignores tree state, all green" 0 "$SHA40"
expect_sha "for_sha rejects non-40-hex" 1 "abc123"
expect_sha "for_sha rejects empty" 1 ""
expect_sha "for_sha rejects uppercase" 1 "0123456789ABCDEF0123456789ABCDEF01234567"
reset_stubs; _rgc_run_state() { [ "$1" = quality.yml ] && printf "completed|failure|u
" || printf "completed|success|u
"; }
expect_sha "for_sha fails when a gate failed" 1 "$SHA40"
reset_stubs; _rgc_have_gh() { return 1; }
expect_sha "for_sha fails without gh" 1 "$SHA40"

# --- deploy_branch: origin's default branch, only main ---
# expect_branch <name> <expected branch, or empty when deploy_branch must refuse>
expect_branch() {
  local name="$1" want="$2" out rc
  out=$(deploy_branch 2>/dev/null); rc=$?
  if { [ -n "$want" ] && [ $rc -eq 0 ] && [ "$out" = "$want" ]; } || { [ -z "$want" ] && [ $rc -ne 0 ] && [ -z "$out" ]; }; then
    echo "PASS: $name"
  else
    echo "FAIL: $name (rc=$rc, out='$out')"; FAILS=$((FAILS + 1))
  fi
}
reset_stubs
expect_branch "default main is the deploy branch" main
reset_stubs; _rgc_remote_default() { echo prod-hardening; }
expect_branch "the old name prod-hardening is refused after the rename" ""
reset_stubs; _rgc_remote_default() { echo feature-x; }
expect_branch "any other default branch is refused" ""
reset_stubs; _rgc_remote_default() { echo main-old; }
expect_branch "a name that only starts with main is refused" ""
reset_stubs; _rgc_remote_default() { return 1; }
expect_branch "unreadable default branch is refused" ""
reset_stubs; _rgc_remote_default() { echo main; }; _rgc_tracking_exists() { return 1; }
expect_branch "missing origin/<branch> tracking ref is refused" ""

# --- target_branch / require_sha_on_target ---
expect_target() {
  local name="$1" want="$2" target="$3" out rc
  out=$(target_branch "$target" 2>/dev/null); rc=$?
  if { [ -n "$want" ] && [ $rc -eq 0 ] && [ "$out" = "$want" ]; } || { [ -z "$want" ] && [ $rc -ne 0 ] && [ -z "$out" ]; }; then
    echo "PASS: $name"
  else
    echo "FAIL: $name (rc=$rc, out='$out')"; FAILS=$((FAILS + 1))
  fi
}
reset_stubs
expect_target "production target is main" main production
expect_target "staging target is staging" staging staging
expect_target "unknown target refused" "" prod
expect_target "empty target refused" "" ""
reset_stubs; _rgc_tracking_exists() { [ "$1" != staging ]; }
expect_target "staging refused when origin/staging is missing" "" staging
expect_target "production still works without origin/staging" main production
reset_stubs; _rgc_remote_default() { echo feature-x; }
expect_target "production refused when the default branch is not main" "" production
expect_target "staging does not depend on the default branch" staging staging

# ancestry: only origin/<target branch> counts; the ref passed to git is the full remote ref
reset_stubs; _rgc_is_ancestor() { [ "$2" = "refs/remotes/origin/main" ]; }
require_sha_on_target "$SHA40" production >/dev/null 2>&1 && echo "PASS: production sha on origin/main passes" || { echo "FAIL: production sha on origin/main"; FAILS=$((FAILS + 1)); }
require_sha_on_target "$SHA40" staging >/dev/null 2>&1 && { echo "FAIL: a main-only sha passed for staging"; FAILS=$((FAILS + 1)); } || echo "PASS: a main-only sha is refused for staging"
reset_stubs; _rgc_is_ancestor() { [ "$2" = "refs/remotes/origin/staging" ]; }
require_sha_on_target "$SHA40" staging >/dev/null 2>&1 && echo "PASS: staging sha on origin/staging passes" || { echo "FAIL: staging sha on origin/staging"; FAILS=$((FAILS + 1)); }
require_sha_on_target "$SHA40" production >/dev/null 2>&1 && { echo "FAIL: a staging-only sha passed for production"; FAILS=$((FAILS + 1)); } || echo "PASS: a staging-only sha is refused for production"
reset_stubs; _rgc_is_ancestor() { return 1; }
require_sha_on_target "$SHA40" bogus >/dev/null 2>&1 && { echo "FAIL: bogus target passed"; FAILS=$((FAILS + 1)); } || echo "PASS: bogus target refused"

# --- _rgc_run_state reads push runs only: a scheduled run on the same commit is never picked ---
out=$(
  source "$HERE/require-green-ci.sh"
  gh() { case " $* " in *" --event push "*) echo "completed|success|push" ;; *) echo "completed|failure|scheduled" ;; esac; }
  _rgc_run_state quality.yml "$SHA40"
)
if [ "$out" = "completed|success|push" ]; then echo "PASS: only push runs are read"; else echo "FAIL: run state read '$out'"; FAILS=$((FAILS + 1)); fi

[ "$FAILS" -eq 0 ] || { echo "$FAILS failure(s)"; exit 1; }
echo "all passed"
