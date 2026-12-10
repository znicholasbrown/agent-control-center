#!/usr/bin/env bash
# Unit tests for the status page's filter query (node:test).
# Run: tests/web-query.test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node --test "$ROOT/tests/web-query.test.ts"
