#!/usr/bin/env bash
# ensure-deps.sh: install the status page's node modules when they are
# missing or older than dashboard/web-src/package-lock.json.
#
# The server runs the page from source through Vite, so it needs these
# modules. bin/dashboard runs this before every start, so a fresh clone or a
# pull that changed the lock file needs no extra step. A stamp file in
# node_modules records the lock file's hash from the last install.
set -euo pipefail
WEB_SRC="$(cd "$(dirname "$0")/web-src" && pwd)"
LOCK="$WEB_SRC/package-lock.json"
STAMP="$WEB_SRC/node_modules/.cc-lock.sha"

want="$(shasum -a 256 <"$LOCK" | cut -d' ' -f1)"
[ "$(cat "$STAMP" 2>/dev/null || true)" = "$want" ] && exit 0

command -v npm >/dev/null 2>&1 || {
  echo "error: npm is required to install the status page's modules (it comes with Node.js)" >&2
  exit 1
}
echo "installing dashboard dependencies (npm ci)..." >&2
(cd "$WEB_SRC" && npm ci --no-audit --no-fund --loglevel=error) >&2
echo "$want" >"$STAMP"
