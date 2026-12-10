#!/usr/bin/env bash
# Unit tests for the pure functions of dashboard/server (node:test).
# Run: tests/server-unit.test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node --test "$ROOT/tests/server-unit.test.ts"
