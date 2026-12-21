#!/usr/bin/env bash
# Tests for bin/wt-new branch setup.
# Builds a sandbox center with a local bare remote and checks that a
# fresh goal worktree gets a branch with NO upstream. With no upstream,
# a user's push.autoSetupRemote makes the first `git push` create the
# same-name remote branch; an inherited origin/main upstream makes
# `git push` fail under push.default=simple.
# Run: tests/wt-new.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/wt-new-test.$$"
CENTER="$TMP/center"
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$CENTER/bin" "$CENTER/templates" "$CENTER/projects/demo/code"
cp "$ROOT/bin/wt-new" "$CENTER/bin/wt-new"
cp "$ROOT/bin/goal-new" "$CENTER/bin/goal-new"
cp "$ROOT/templates/goal.md" "$CENTER/templates/goal.md"
: >"$CENTER/projects/demo/PROJECT.md"

git init -q --bare -b main "$TMP/remote.git"
git init -q -b main "$TMP/seed"
(cd "$TMP/seed" &&
  echo x >file &&
  git add file &&
  git -c user.name=t -c user.email=t@t commit -qm seed &&
  git push -q "$TMP/remote.git" main)
git clone -q "$TMP/remote.git" "$CENTER/projects/demo/code/repo/main"

fail=0
if ! "$CENTER/bin/wt-new" repo task-x --project demo >/dev/null 2>&1; then
  echo "  FAIL    wt-new exited non-zero"
  exit 1
fi

WT="$CENTER/projects/demo/code/repo/task-x"
if [ -d "$WT" ]; then
  echo "  ok      worktree created"
else
  echo "  FAIL    worktree created"
  fail=1
fi

upstream="$(git -C "$WT" rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' 2>/dev/null || true)"
if [ -z "$upstream" ]; then
  echo "  ok      fresh goal branch has no upstream"
else
  echo "  FAIL    fresh goal branch has no upstream (got: $upstream)"
  fail=1
fi

# --- template has no binding placeholders ---------------------------------
if grep -qE '\{\{(REPO_NAME|BRANCH)\}\}' "$ROOT/templates/goal.md"; then
  echo "  FAIL    template has no binding placeholders"
  fail=1
else
  echo "  ok      template has no binding placeholders"
fi

# --- fresh goal file gets the binding ---------------------------------------
H1="$CENTER/projects/demo/goals/task-x.md"
if grep -q '^repo: repo$' "$H1" &&
   grep -q '^branch: task-x$' "$H1" &&
   [ "$(awk '/^worktrees:$/{getline; print; exit}' "$H1")" = "  - code/repo/task-x" ]; then
  echo "  ok      fresh goal file bound"
else
  echo "  FAIL    fresh goal file bound"
  fail=1
fi

# --- pre-existing unbound goal file gains binding, body preserved -----------
H2="$CENTER/projects/demo/goals/task-y.md"
cat >"$H2" <<'EOF'
---
goal: task-y
project: demo
status: active
updated: 2026-01-01
---

# task-y

Body line to preserve.
EOF
body_before="$(awk '/^---$/{f++; next} f>=2' "$H2")"
"$CENTER/bin/wt-new" repo task-y --project demo >/dev/null 2>&1
body_after="$(awk '/^---$/{f++; next} f>=2' "$H2")"
if grep -q '^  - code/repo/task-y$' "$H2" && grep -q '^worktrees:$' "$H2" &&
   grep -q '^repo: repo$' "$H2" &&
   [ "$body_before" = "$body_after" ]; then
  echo "  ok      unbound goal file gains binding, body preserved"
else
  echo "  FAIL    unbound goal file gains binding, body preserved"
  fail=1
fi

# --- a 'branch: none' goal file is healed ------------------------------------
H3="$CENTER/projects/demo/goals/task-z.md"
cat >"$H3" <<'EOF'
---
goal: task-z
project: demo
repo: repo
branch: none
status: active
updated: 2026-01-01
---

# task-z
EOF
"$CENTER/bin/wt-new" repo task-z --project demo >/dev/null 2>&1
if grep -q '^  - code/repo/task-z$' "$H3" &&
   grep -q '^branch: task-z$' "$H3" &&
   ! grep -q ': none$' "$H3"; then
  echo "  ok      none binding healed"
else
  echo "  FAIL    none binding healed"
  fail=1
fi

# --- a second worktree is appended; repo: and branch: stay -------------------
H4="$CENTER/projects/demo/goals/task-w.md"
cat >"$H4" <<'EOF'
---
goal: task-w
project: demo
repo: repo
branch: other-branch
worktrees:
  - code/repo/other-goal
status: active
updated: 2026-01-01
---

# task-w
EOF
"$CENTER/bin/wt-new" repo task-w --project demo >/dev/null 2>&1
want="$(printf '%s\n' '---' 'goal: task-w' 'project: demo' 'repo: repo' 'branch: other-branch' 'worktrees:' '  - code/repo/other-goal' '  - code/repo/task-w' 'status: active')"
if [ "$(head -9 "$H4")" = "$want" ]; then
  echo "  ok      second worktree appended to the list"
else
  echo "  FAIL    second worktree appended to the list"
  fail=1
fi

# --- a worktree in another repo joins the same list ----------------------------
git clone -q "$TMP/remote.git" "$CENTER/projects/demo/code/repo2/main"
"$CENTER/bin/wt-new" repo2 task-x --project demo >/dev/null 2>&1
if [ "$(awk '/^worktrees:$/{f=1; next} f && /^  - /{print; next} f{exit}' "$H1")" = "$(printf '  - code/repo/task-x\n  - code/repo2/task-x')" ] &&
   grep -q '^repo: repo$' "$H1"; then
  echo "  ok      worktree in a second repo appended"
else
  echo "  FAIL    worktree in a second repo appended"
  fail=1
fi

# --- an empty list at the end of the frontmatter -------------------------------
H5="$CENTER/projects/demo/goals/task-v.md"
printf -- '---\ngoal: task-v\nproject: demo\nworktrees: []\n---\n\n# task-v\n' >"$H5"
"$CENTER/bin/wt-new" repo task-v --project demo >/dev/null 2>&1
if [ "$(cat "$H5")" = "$(printf -- '---\ngoal: task-v\nproject: demo\nworktrees:\n  - code/repo/task-v\n---\n\n# task-v')" ]; then
  echo "  ok      empty list gains the worktree"
else
  echo "  FAIL    empty list gains the worktree"
  fail=1
fi

# --- the old key worktree: is refused before anything is created -------------
H6="$CENTER/projects/demo/goals/task-u.md"
printf -- '---\ngoal: task-u\nproject: demo\nworktree: code/repo/elsewhere\n---\n' >"$H6"
cp "$H6" "$H6.orig"
if ! "$CENTER/bin/wt-new" repo task-u --project demo >/dev/null 2>"$TMP/task-u.err" &&
   cmp -s "$H6" "$H6.orig" && grep -q "migrate-goals" "$TMP/task-u.err" &&
   [ ! -e "$CENTER/projects/demo/code/repo/task-u" ]; then
  echo "  ok      old key refused, nothing created"
else
  echo "  FAIL    old key refused, nothing created"
  fail=1
fi

# --- a slug goal-new refuses creates nothing ---------------------------------
if ! "$CENTER/bin/wt-new" repo _bad --project demo >/dev/null 2>&1 &&
   [ ! -e "$CENTER/projects/demo/code/repo/_bad" ] &&
   ! git -C "$CENTER/projects/demo/code/repo/main" show-ref --verify --quiet refs/heads/_bad; then
  echo "  ok      refused slug: no worktree, no branch"
else
  echo "  FAIL    refused slug: no worktree, no branch"
  fail=1
fi

exit $fail
