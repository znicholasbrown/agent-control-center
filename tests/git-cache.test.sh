#!/usr/bin/env bash
# Tests for dashboard/server/git-cache.ts (node:test, local bare remotes, no network).
# Run: tests/git-cache.test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# An empty gh config: gh is signed out, so a network pass stops after the
# fetch step and never calls GitHub. util.ts copies the environment when it
# loads, so this must be set before node starts.
GH_CONFIG_DIR="$(mktemp -d "${TMPDIR:-/tmp}/git-cache-gh.XXXXXX")"
export GH_CONFIG_DIR GH_TOKEN="" GITHUB_TOKEN=""
trap 'rm -rf "$GH_CONFIG_DIR"' EXIT
node --test "$ROOT/tests/git-cache.test.ts"
