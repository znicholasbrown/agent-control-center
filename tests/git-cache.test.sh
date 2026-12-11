#!/usr/bin/env bash
# Tests for dashboard/server/git-cache.ts (node:test, local bare remotes, no network).
# Run: tests/git-cache.test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node --test "$ROOT/tests/git-cache.test.ts"
