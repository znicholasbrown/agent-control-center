#!/usr/bin/env bash
# Tests for dashboard/server/git-cache.ts (node:test, local bare remotes, no network).
# Run: tests/git-cache.test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# An empty gh config: gh is signed out, so a network pass stops after the
# fetch step and never calls GitHub. util.ts copies the environment when it
# loads, so this must be set before node starts.
GH_CONFIG_DIR="$(mktemp -d "${TMPDIR:-/tmp}/git-cache-gh.XXXXXX")"
export GH_CONFIG_DIR GH_TOKEN="" GITHUB_TOKEN=""
# A fake gh, first on PATH, so no test can reach GitHub. It is signed out
# unless a test writes $GH_STUB/prs.json; $GH_STUB/graphql.json answers the
# review thread query, and without that file the query fails.
export GH_STUB="$GH_CONFIG_DIR/stub"
mkdir -p "$GH_STUB"
cat >"$GH_STUB/gh" <<'STUB'
#!/usr/bin/env bash
[ -f "$GH_STUB/prs.json" ] || exit 1
case "$1 $2" in
  "auth status") exit 0 ;;
  "pr list") cat "$GH_STUB/prs.json" ;;
  "release list") echo "[]" ;;
  "api graphql")
    printf '%s\n' "$*" >>"$GH_STUB/graphql.args"
    [ -f "$GH_STUB/graphql.json" ] || { echo "stub: graphql failed" >&2; exit 1; }
    cat "$GH_STUB/graphql.json" ;;
  *) exit 1 ;;
esac
STUB
chmod +x "$GH_STUB/gh"
export PATH="$GH_STUB:$PATH"
trap 'rm -rf "$GH_CONFIG_DIR"' EXIT
node --test "$ROOT/tests/git-cache.test.ts"
