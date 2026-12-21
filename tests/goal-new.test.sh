#!/usr/bin/env bash
# Tests for bin/goal-new: it writes a goal file from the template,
# fills the title, description, and ticket verbatim, and never overwrites.
# Run: tests/goal-new.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/goal-new-test.$$"
CENTER="$TMP/center"
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$CENTER/bin" "$CENTER/templates" "$CENTER/projects/demo"
cp "$ROOT/bin/goal-new" "$CENTER/bin/goal-new" 2>/dev/null
cp "$ROOT/templates/goal.md" "$CENTER/templates/goal.md"
: >"$CENTER/projects/demo/PROJECT.md"
H="$CENTER/projects/demo/goals"

fail=0
check() { # check <name> <shell condition>
  if eval "$2"; then echo "  ok      $1"; else echo "  FAIL    $1"; fail=1; fi
}
run() { out="$("$@" 2>"$TMP/err")"; rc=$?; err="$(cat "$TMP/err")"; }
one_err() { [ "$(printf '%s\n' "$err" | grep -c .)" = 1 ] && [[ "$err" == error:* ]]; }

# --- plain goal ------------------------------------------------------------
run "$CENTER/bin/goal-new" fix-login --project demo
F="$H/fix-login.md"
check "exits 0 and prints the goal file path" '[ $rc = 0 ] && [ "$out" = "$F" ]'
check "frontmatter names the goal and project" 'grep -qx "goal: fix-login" "$F" && grep -qx "project: demo" "$F"'
check "status line is exactly active" 'grep -qx "status: active" "$F"'
check "updated is today" 'grep -qx "updated: $(date +%F)" "$F"'
check "heading is the slug" 'grep -qx "# fix-login" "$F"'
check "no ticket key without --ticket" '! grep -q "^ticket:" "$F"'
check "no placeholders left" '! grep -q "{{" "$F"'

# --- title, description, and ticket----------------------------------------------
DESCRIPTION=$'Users land on /a & b | c\\d\nsecond line'
run "$CENTER/bin/goal-new" redirect --project demo --title 'Fix the login redirect' --description "$DESCRIPTION" --ticket ENG-12
F2="$H/redirect.md"
check "exits 0 with title, description, ticket" '[ $rc = 0 ]'
check "heading is the title" 'grep -qx "# Fix the login redirect" "$F2"'
check "description is verbatim" 'grep -qxF "Users land on /a & b | c\\d" "$F2" && grep -qx "second line" "$F2"'
check "Goal section comment is gone" '! awk "/^## Goal/{g=1;next} /^## /{g=0} g" "$F2" | grep -q "<!--"'
check "ticket in the frontmatter" 'awk "NR>1 && /^---/{exit} {print}" "$F2" | grep -qx "ticket: ENG-12"'

# --- refusals ------------------------------------------------------------------
sum="$(cksum <"$F")"
run "$CENTER/bin/goal-new" fix-login --project demo
check "taken slug exits 2 with one error line" '[ $rc = 2 ] && one_err'
check "taken slug leaves the file unchanged" '[ "$(cksum <"$F")" = "$sum" ]'
run "$CENTER/bin/goal-new" a/b --project demo
check "slug with a slash exits 2" '[ $rc = 2 ] && one_err && [ ! -e "$H/a" ]'
run "$CENTER/bin/goal-new" -x --project demo
check "slug starting with - exits 2" '[ $rc = 2 ] && one_err && [ ! -e "$H/-x.md" ]'
run "$CENTER/bin/goal-new" t1 --project nope
check "unknown project exits 2" '[ $rc = 2 ] && one_err'

# --- project from the current directory ------------------------------------------
mkdir -p "$CENTER/projects/demo/notes"
(cd "$CENTER/projects/demo/notes" && "$CENTER/bin/goal-new" from-cwd >/dev/null 2>&1)
check "project found from the current directory" '[ -f "$H/from-cwd.md" ]'
(cd / && "$CENTER/bin/goal-new" nowhere >/dev/null 2>&1); rc=$?
check "outside a project without --project exits 2" '[ $rc = 2 ]'

exit $fail
