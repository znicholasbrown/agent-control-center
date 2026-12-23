#!/usr/bin/env bash
# Unit tests for the status page's Focus target (node:test).
# Run: tests/web-focus.test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node --test "$ROOT/tests/web-focus.test.ts"
