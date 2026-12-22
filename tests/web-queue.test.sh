#!/usr/bin/env bash
# Unit tests for the status page's queue logic (node:test).
# Run: tests/web-queue.test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node --test "$ROOT/tests/web-queue.test.ts"
