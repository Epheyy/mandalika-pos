# Sourced helpers for copy-prod-to-staging.sh: refuse to act on a production database.
# No side effects at source time; never prints a connection string.

_stg_sha() { printf '%s' "$1" | { sha256sum 2>/dev/null || shasum -a 256; } | cut -d' ' -f1; }

# _stg_identity <dsn>: "user@host:port/db" without password, query or fragment; empty when the string
# is not a postgres URL with one '@'. The Supabase pooler shares one host between projects, so the
# user (postgres.<project ref>) is part of the identity.
_stg_identity() {
  local dsn="$1" rest userinfo after ats
  case "$dsn" in
    postgres://*|postgresql://*) ;;
    *) return 0 ;;
  esac
  ats="${dsn//[^@]/}"
  [ "${#ats}" -eq 1 ] || return 0
  rest="${dsn#*://}"
  userinfo="${rest%%@*}"
  after="${rest#*@}"; after="${after%%\?*}"; after="${after%%\#*}"
  printf '%s@%s\n' "${userinfo%%:*}" "$after"
}

# staging_assert_target <target_dsn> <production_dsn>...
# Refuses an empty target, an unreadable production secret (the guard could not work), and a target
# equal to any production DSN by exact string, sha256 or database identity.
staging_assert_target() {
  local target="${1:-}" p tid pid
  shift || true
  [ -n "$target" ] || { echo "refused: the staging database URL is empty" >&2; return 1; }
  [ "$#" -ge 1 ] || { echo "refused: no production URL to compare with" >&2; return 1; }
  tid=$(_stg_identity "$target")
  [ -n "$tid" ] || { echo "refused: the staging database URL is not a postgres:// URL" >&2; return 1; }
  for p in "$@"; do
    [ -n "$p" ] || { echo "refused: a production URL could not be read, so the guard cannot work" >&2; return 1; }
    if [ "$target" = "$p" ] || [ "$(_stg_sha "$target")" = "$(_stg_sha "$p")" ]; then
      echo "refused: the target URL equals a production database URL" >&2; return 1
    fi
    pid=$(_stg_identity "$p")
    if [ -n "$pid" ] && [ "$tid" = "$pid" ]; then
      echo "refused: the target is the same database (user, host, port, name) as a production URL" >&2; return 1
    fi
  done
}
