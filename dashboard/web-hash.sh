#!/usr/bin/env bash
# web-hash.sh: one hash over the page's source files (dashboard/web-src,
# without node_modules or caches). The build writes it to web/source.sha;
# tests/web-build.test.sh compares, so a stale committed build fails a test
# on any machine, without Node or npm.
set -euo pipefail
cd "$(dirname "$0")/web-src"
find . \( -name node_modules -o -name .vite -o -name '*.tsbuildinfo' \) -prune -o -type f -print \
  | LC_ALL=C sort | while IFS= read -r f; do printf '%s  %s\n' "$(shasum -a 256 <"$f" | cut -d' ' -f1)" "$f"; done \
  | shasum -a 256 | cut -d' ' -f1
