# Sourced helpers for copy-prod-to-staging.sh: refuse to act on a production database.
# No side effects at source time; never prints a connection string.

_stg_sha() { printf '%s' "$1" | { sha256sum 2>/dev/null || shasum -a 256; } | cut -d' ' -f1; }

# _stg_parse <dsn>: prints "ref|user|host|port|db" (lower-case host/user, default port 5432), or
# nothing when the string is not a postgres URL with exactly one '@'. ref is the Supabase project ref,
# taken from the user "postgres.<ref>" (poolers) or the host "db.<ref>.supabase.co" (direct), else empty.
# The pooler shares one host between projects and the port changes with the pooler mode (5432 session,
# 6543 transaction), so the ref is what identifies a project.
_stg_parse() {
  local dsn="$1" rest userinfo after ats user hostport host port db ref
  case "$dsn" in
    postgres://*|postgresql://*) ;;
    *) return 0 ;;
  esac
  ats="${dsn//[^@]/}"
  [ "${#ats}" -eq 1 ] || return 0
  rest="${dsn#*://}"
  userinfo="${rest%%@*}"
  after="${rest#*@}"; after="${after%%\?*}"; after="${after%%\#*}"
  user="$(printf '%s' "${userinfo%%:*}" | tr 'A-Z' 'a-z')"
  hostport="${after%%/*}"
  db="${after#*/}"; [ "$db" != "$after" ] || db=""
  host="$(printf '%s' "${hostport%%:*}" | tr 'A-Z' 'a-z')"
  port="${hostport#*:}"; [ "$port" != "$hostport" ] || port=5432
  ref=""
  case "$user" in postgres.*) ref="${user#postgres.}" ;; esac
  if [ -z "$ref" ]; then
    case "$host" in db.*.supabase.co) ref="${host#db.}"; ref="${ref%.supabase.co}" ;; esac
  fi
  printf '%s|%s|%s|%s|%s\n' "$ref" "$user" "$host" "$port" "$db"
}

# staging_ref <dsn>: the Supabase project ref of a DSN (empty when none).
staging_ref() { local p; p=$(_stg_parse "$1"); printf '%s\n' "${p%%|*}"; }

# staging_assert_target <target_dsn> <production_dsn>...
# Refuses: an empty or unparsable target; a target without a Supabase project ref (the comparison would
# be meaningless); a production URL that cannot be parsed (the guard could not work); a target equal to
# any production URL by exact string, sha256, project ref, or user+host+database.
staging_assert_target() {
  local target="${1:-}" p tp pp tref pref
  shift || true
  [ -n "$target" ] || { echo "refused: the staging database URL is empty" >&2; return 1; }
  [ "$#" -ge 1 ] || { echo "refused: no production URL to compare with" >&2; return 1; }
  tp=$(_stg_parse "$target")
  [ -n "$tp" ] || { echo "refused: the staging database URL is not a postgres:// URL" >&2; return 1; }
  tref="${tp%%|*}"
  [ -n "$tref" ] || { echo "refused: the staging URL carries no Supabase project ref (user postgres.<ref> or host db.<ref>.supabase.co)" >&2; return 1; }
  for p in "$@"; do
    [ -n "$p" ] || { echo "refused: a production URL could not be read, so the guard cannot work" >&2; return 1; }
    if [ "$target" = "$p" ] || [ "$(_stg_sha "$target")" = "$(_stg_sha "$p")" ]; then
      echo "refused: the target URL equals a production database URL" >&2; return 1
    fi
    pp=$(_stg_parse "$p")
    [ -n "$pp" ] || { echo "refused: a production URL is not a postgres:// URL, so the guard cannot compare it" >&2; return 1; }
    pref="${pp%%|*}"
    if [ -n "$pref" ] && [ "$pref" = "$tref" ]; then
      echo "refused: the target is the same Supabase project as a production URL" >&2; return 1
    fi
    # user|host|db, ignoring the port (pooler mode) and the project ref
    if [ "$(printf '%s' "$tp" | cut -d'|' -f2,3,5)" = "$(printf '%s' "$pp" | cut -d'|' -f2,3,5)" ]; then
      echo "refused: the target is the same database (user, host, name) as a production URL" >&2; return 1
    fi
  done
}
