#!/usr/bin/env bash
# Unit tests for the status page's live connection control (node:test).
# Run: tests/web-live.test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node --test "$ROOT/tests/web-live.test.ts"
