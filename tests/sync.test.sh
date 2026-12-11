#!/usr/bin/env bash
# Tests for bin/sync.sh around local merges.
# Builds a sandbox center with a local bare remote and checks that sync:
#   - commits and pulls nothing while a merge is in progress, so a
#     half-finished template merge is never committed as a sync commit
#   - keeps a local merge commit as a merge when it pulls, instead of
#     replaying every merged commit (which conflicts for unrelated history)
# Run: tests/sync.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/sync-test.$$"
CENTER="$TMP/center"
OTHER="$TMP/other"
trap 'rm -rf "$TMP"' EXIT
g() { git -c user.name=t -c user.email=t@t "$@"; }

git init -q --bare -b main "$TMP/remote.git"
git init -q -b main "$TMP/seed"
(cd "$TMP/seed" && mkdir projects && echo seed >projects/INDEX.md &&
  g add -A && g commit -qm seed && g push -q "$TMP/remote.git" main)
git clone -q "$TMP/remote.git" "$CENTER"
git clone -q "$TMP/remote.git" "$OTHER"
mkdir -p "$CENTER/bin"
cp "$ROOT/bin/sync.sh" "$ROOT/bin/template-remote.sh" "$CENTER/bin/"
echo 'bin/' >"$CENTER/.git/info/exclude"
echo '.sync.log' >>"$CENTER/.git/info/exclude"

fail=0
check() { if eval "$2"; then echo "  ok      $1"; else echo "  FAIL    $1"; fail=1; fi; }

# --- a merge in progress: sync skips ---------------------------------------
(cd "$CENTER" && g checkout -qb side && echo side >a && g add a && g commit -qm side &&
  g checkout -q main && echo main >a && g add a && g commit -qm main &&
  g merge -q side >/dev/null 2>&1; echo resolved >a; g add a)
# The conflict is resolved and staged, as when a session stops mid-merge.
check "sandbox has a merge in progress" '[ -f "$CENTER/.git/MERGE_HEAD" ]'
before="$(git -C "$CENTER" rev-parse HEAD)"
echo note >"$CENTER/projects/note.md"
"$CENTER/bin/sync.sh" push 2>/dev/null
check "push makes no commit during a merge" '[ "$(git -C "$CENTER" rev-parse HEAD)" = "$before" ]'
check "merge is still in progress after push" '[ -f "$CENTER/.git/MERGE_HEAD" ]'
check "nothing pushed during a merge" \
  '! git -C "$TMP/remote.git" log --oneline main | grep -q main'
(cd "$CENTER" && g merge --abort && g reset -q --hard origin/main && g branch -qD side && rm -f projects/note.md)

# --- a local merge commit survives a pull ------------------------------------
(cd "$CENTER" && g checkout -qb side && echo side >b && g add b && g commit -qm side &&
  g checkout -q main && echo main >c && g add c && g commit -qm main &&
  g merge -q --no-ff -m "local merge" side)
(cd "$OTHER" && echo remote >projects/remote.md && g add -A && g commit -qm remote && g push -q origin main)
"$CENTER/bin/sync.sh" pull 2>/dev/null
check "pull brings in the remote commit" '[ -f "$CENTER/projects/remote.md" ]'
check "local merge commit is still a merge" \
  '[ "$(git -C "$CENTER" rev-list --merges origin/main..HEAD | wc -l | tr -d " ")" = 1 ]'
check "no rebase left in progress" \
  '[ ! -d "$CENTER/.git/rebase-merge" ] && [ ! -d "$CENTER/.git/rebase-apply" ]'

# --- a failed pull: push is skipped ------------------------------------------
# A pre-rebase hook that refuses makes the pull fail without a conflict.
(cd "$OTHER" && g pull -q --rebase=merges origin main && echo more >projects/more.md &&
  g add -A && g commit -qm more && g push -q origin main)
printf '#!/bin/sh\nexit 1\n' >"$CENTER/.git/hooks/pre-rebase"
chmod +x "$CENTER/.git/hooks/pre-rebase"
: >"$CENTER/.sync.log"
echo local >"$CENTER/projects/local.md"
"$CENTER/bin/sync.sh" push 2>/dev/null
check "failed pull is logged" 'grep -q "PULL FAILED" "$CENTER/.sync.log"'
check "push is skipped after a failed pull" \
  'grep -q "PUSH SKIPPED" "$CENTER/.sync.log" && ! grep -q "PUSH FAILED" "$CENTER/.sync.log"'
check "local sync commit not pushed" \
  '! git -C "$TMP/remote.git" log --format=%s main | grep -q "^sync("'
rm "$CENTER/.git/hooks/pre-rebase"

exit $fail
