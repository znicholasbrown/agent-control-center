#!/usr/bin/env bash
# Unit tests for the session card's worktree stages and order (node:test).
# Run: tests/web-worktree.test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node --test "$ROOT/tests/web-worktree.test.ts"
