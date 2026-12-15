#!/usr/bin/env bash
# Unit tests for the dispatch chat's turn grouping (node:test).
# Run: tests/web-chat.test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node --test "$ROOT/tests/web-chat.test.ts"
