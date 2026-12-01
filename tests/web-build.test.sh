#!/usr/bin/env bash
# The status page is committed prebuilt (dashboard/web). This test fails when
# its source (dashboard/web-src) changed without a rebuild.
# Fix: cd dashboard/web-src && npm install && npm run build
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
want="$("$ROOT/dashboard/web-hash.sh")"
have="$(cat "$ROOT/dashboard/web/source.sha" 2>/dev/null || echo missing)"
if [ "$want" = "$have" ]; then echo "  ok      committed build matches dashboard/web-src"; echo PASS
else
  echo "  FAIL    dashboard/web is stale (source $want, build $have)"
  echo "          rebuild: cd dashboard/web-src && npm install && npm run build"
  exit 1
fi
