#!/usr/bin/env bash
# Tests for bin/migrate-goals: it moves handoffs/ to goals/, renames the
# task key in goal files and stored records, turns the worktree: key into
# the worktrees: list, reduces chats to one goal,
# keeps file times, and changes nothing on a second run.
# Run: tests/migrate-goals.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/migrate-goals-test.$$"
C="$TMP/center"
trap 'rm -rf "$TMP"' EXIT
command -v jq >/dev/null 2>&1 || { echo "  SKIP    jq missing"; exit 0; }

fail=0
check() { # check <name> <shell condition>
  if eval "$2"; then echo "  ok      $1"; else echo "  FAIL    $1"; fail=1; fi
}
run() { out="$("$ROOT/bin/migrate-goals" "$@" 2>"$TMP/err")"; rc=$?; err="$(cat "$TMP/err")"; }
mtime() { stat -f %m "$1" 2>/dev/null || stat -c %Y "$1"; }
# Every file under the center with its content hash and mtime.
fingerprint() { (cd "$C" && find . -type f -print0 | sort -z | xargs -0 -I{} sh -c 'printf "%s %s " "{}" "$(stat -f %m "{}" 2>/dev/null || stat -c %Y "{}")"; shasum "{}"'); }

# --- a center from before the rename ---------------------------------------
P="$C/projects/demo"
mkdir -p "$P/handoffs" "$P/notes" "$P/code/repo/main" "$C/projects/other/handoffs" "$C/projects/other/goals" \
  "$C/memory/global" "$C/.state/sessions" "$C/.state/dispatch/d1" "$C/.state/chat/c1" "$C/.state/chat/c2" "$C/.state/chat/c3"
printf -- '---\ntask: fix-login\nproject: demo\nstatus: active\n---\n\n# fix-login\n\nSee handoffs/other.md.\n' >"$P/handoffs/fix-login.md"
printf -- '---\ntask: old\ngoal: kept\n---\n' >"$P/handoffs/both.md"
printf 'No frontmatter.\ntask: stays\n' >"$P/handoffs/plain.md"
touch -t 202601011200 "$P/handoffs/fix-login.md"
# worktree: x becomes worktrees: [x]; none goes; an existing list gains it once
printf -- '---\ntask: wt1\nproject: demo\nrepo: repo\nworktree: code/repo/wt1  # bound\nstatus: active\n---\n\nworktree: body stays\n' >"$P/handoffs/wt1.md"
printf -- '---\nproject: demo\nworktree: none\nstatus: active\n---\n' >"$P/handoffs/wt-none.md"
printf -- '---\nproject: demo\nworktrees:\n  - code/repo/a\nworktree: "code/repo/b"\nstatus: active\n---\n' >"$P/handoffs/wt-both.md"
printf -- '---\nproject: demo\nworktree: code/repo/a\nworktrees:\n  - code/repo/a\n---\n' >"$P/handoffs/wt-dup.md"
touch -t 202601011200 "$P/handoffs/wt1.md"
printf 'Read projects/demo/handoffs/fix-login.md and templates/handoff.md; myhandoffs/x stays.\nThe handoffs/ folder stays.\nhandoffs/a.md becomes goals/a.md\n' >"$P/notes/2026-01-01-n.md"
printf 'In code: handoffs/a.md\n' >"$P/code/repo/main/README.md"
printf 'See [x](../../projects/demo/handoffs/fix-login.md).\n' >"$C/memory/global/m.md"
touch -t 202601011200 "$C/memory/global/m.md"
# other: one file in both folders and the same, one in both and different
printf 'same\n' >"$C/projects/other/handoffs/same.md"; printf 'same\n' >"$C/projects/other/goals/same.md"
printf 'old\n' >"$C/projects/other/handoffs/clash.md"; printf 'new\n' >"$C/projects/other/goals/clash.md"

cat >"$C/.state/sessions/s1.json" <<'JSON'
{
  "version": 1,
  "session_id": "s1",
  "task": "demo/fix-login",
  "pid": 1
}
JSON
printf '{\n  "version": 1,\n  "task": "demo/a",\n  "goal": "demo/b"\n}\n' >"$C/.state/sessions/s2.json"
printf '{\n  "version": 1,\n  "goal": null\n}\n' >"$C/.state/sessions/s3.json"
printf '{\n  "dispatch_id": "d1",\n  "task": "demo/fix-login",\n  "cwd": "/x"\n}\n' >"$C/.state/dispatch/d1/meta.json"
# c1: three attached at the end (b re-attached last); c2: one; c3: new format already
jq -n '{chat_id: "c1", project: "demo", events: [
  {type: "attach", task: "demo/a", by: "user", at: "2026-12-01T10:00:00Z"},
  {type: "attach", task: "demo/b", by: "claude", at: "2026-12-01T11:00:00Z"},
  {type: "attach", task: "demo/c", by: "codex", at: "2026-12-01T12:00:00Z"},
  {type: "detach", task: "demo/b", by: "user", at: "2026-12-01T13:00:00Z"},
  {type: "attach", task: "demo/b", by: "claude", at: "2026-12-01T14:00:00Z"}]}' >"$C/.state/chat/c1/meta.json"
jq -n '{chat_id: "c2", project: "demo", events: [
  {type: "attach", task: "demo/a", by: "user", at: "2026-12-01T10:00:00Z"},
  {type: "attach", task: "demo/b", by: "user", at: "2026-12-01T11:00:00Z"},
  {type: "detach", task: "demo/a", by: "user", at: "2026-12-01T12:00:00Z"}]}' >"$C/.state/chat/c2/meta.json"
jq -n '{chat_id: "c3", project: "demo", events: [{type: "attach", goal: "demo/a", by: "user", at: "2026-12-01T10:00:00Z"}]}' >"$C/.state/chat/c3/meta.json"
s3_before="$(shasum "$C/.state/sessions/s3.json")"
c3_before="$(shasum "$C/.state/chat/c3/meta.json")"

# --- first run --------------------------------------------------------------
run "$C"
check "exits 1 when a file is in both folders and differs" '[ $rc = 1 ]'
check "names the clash in one error line" '[ "$(printf "%s\n" "$err" | grep -c .)" = 1 ] && [[ "$err" == *"projects/other/handoffs/clash.md"* ]]'
check "keeps both clashing files and the old folder" '[ "$(cat "$C/projects/other/handoffs/clash.md")" = old ] && [ "$(cat "$C/projects/other/goals/clash.md")" = new ]'
check "drops a file already in goals/ with the same content" '[ ! -e "$C/projects/other/handoffs/same.md" ] && [ -f "$C/projects/other/goals/same.md" ]'
check "moves handoffs/ to goals/" '[ ! -e "$P/handoffs" ] && [ -f "$P/goals/fix-login.md" ] && [ -f "$P/goals/plain.md" ]'
check "renames the frontmatter key" 'grep -qx "goal: fix-login" "$P/goals/fix-login.md" && ! grep -q "^task:" "$P/goals/fix-login.md"'
check "leaves task: when goal: is already set" 'grep -qx "task: old" "$P/goals/both.md" && grep -qx "goal: kept" "$P/goals/both.md"'
check "leaves task: outside frontmatter" 'grep -qx "task: stays" "$P/goals/plain.md"'
check "keeps the goal file mtime" '[ "$(mtime "$P/goals/fix-login.md")" = "$(mtime "$C/memory/global/m.md")" ]'
check "worktree: becomes a one-item list in place" \
  '[ "$(cat "$P/goals/wt1.md")" = "$(printf -- "---\ngoal: wt1\nproject: demo\nrepo: repo\nworktrees:\n  - code/repo/wt1\nstatus: active\n---\n\nworktree: body stays")" ]'
check "worktree: none is dropped" '[ "$(cat "$P/goals/wt-none.md")" = "$(printf -- "---\nproject: demo\nstatus: active\n---")" ]'
check "worktree: joins an existing list" \
  '[ "$(cat "$P/goals/wt-both.md")" = "$(printf -- "---\nproject: demo\nworktrees:\n  - code/repo/a\n  - code/repo/b\nstatus: active\n---")" ]'
check "worktree: already in the list is not added twice" \
  '[ "$(cat "$P/goals/wt-dup.md")" = "$(printf -- "---\nproject: demo\nworktrees:\n  - code/repo/a\n---")" ]'
check "keeps the mtime of a converted goal file" '[ "$(mtime "$P/goals/wt1.md")" = "$(mtime "$C/memory/global/m.md")" ]'
check "rewrites handoffs/ paths in goal files" 'grep -q "See goals/other.md." "$P/goals/fix-login.md"'
check "rewrites handoffs/ paths in notes, not other words" \
  'grep -qx "Read projects/demo/goals/fix-login.md and templates/handoff.md; myhandoffs/x stays." "$P/notes/2026-01-01-n.md"'
check "leaves a bare folder name" 'grep -qx "The handoffs/ folder stays." "$P/notes/2026-01-01-n.md"'
check "leaves a line that names both folders" 'grep -qx "handoffs/a.md becomes goals/a.md" "$P/notes/2026-01-01-n.md"'
check "rewrites handoffs/ paths in memory" 'grep -q "projects/demo/goals/fix-login.md" "$C/memory/global/m.md"'
check "leaves code/ trees alone" 'grep -q "handoffs/a.md" "$P/code/repo/main/README.md"'

check "session: task becomes goal in place" \
  '[ "$(jq -c "[keys_unsorted, .goal]" "$C/.state/sessions/s1.json")" = "[[\"version\",\"session_id\",\"goal\",\"pid\"],\"demo/fix-login\"]" ]'
check "session: an existing goal wins" '[ "$(jq -c . "$C/.state/sessions/s2.json")" = "{\"version\":1,\"goal\":\"demo/b\"}" ]'
check "session: a new record is untouched" '[ "$(shasum "$C/.state/sessions/s3.json")" = "$s3_before" ]'
check "dispatch: task becomes goal" '[ "$(jq -c . "$C/.state/dispatch/d1/meta.json")" = "{\"dispatch_id\":\"d1\",\"goal\":\"demo/fix-login\",\"cwd\":\"/x\"}" ]'
check "chat: no event keeps task" '! jq -e "any(.events[]; has(\"task\"))" "$C"/.state/chat/*/meta.json >/dev/null'
check "chat: several goals keep the latest attached" \
  '[ "$(jq -c "[.events[5:][] | [.type, .goal, .by, .at]]" "$C/.state/chat/c1/meta.json")" = "[[\"detach\",\"demo/a\",\"claude\",\"2026-12-01T14:00:00Z\"],[\"detach\",\"demo/c\",\"claude\",\"2026-12-01T14:00:00Z\"]]" ]'
check "chat: one goal gets no new events" '[ "$(jq ".events | length" "$C/.state/chat/c2/meta.json")" = 3 ]'
check "chat: a new-format chat is untouched" '[ "$(shasum "$C/.state/chat/c3/meta.json")" = "$c3_before" ]'

# --- second run: resolve the clash, then nothing changes --------------------
rm "$C/projects/other/handoffs/clash.md"
run "$C"
check "second run exits 0 once the clash is gone" '[ $rc = 0 ] && [ ! -e "$C/projects/other/handoffs" ]'
before="$(fingerprint)"
run "$C"
check "third run exits 0 and says nothing to migrate" '[ $rc = 0 ] && [ "$out" = "migrate-goals: nothing to migrate" ] && [ -z "$err" ]'
check "third run changes no file" '[ "$(fingerprint)" = "$before" ]'

# --- a failed rewrite leaves the file as it was -----------------------------
mkdir -p "$TMP/bad/.state/sessions"
printf '{"task": "demo/a"}\n' >"$TMP/bad/.state/sessions/s.json"
mkdir -p "$TMP/fakebin"; printf '#!/bin/sh\ncase "$*" in *rename*) exit 3;; esac\nexec %s "$@"\n' "$(command -v jq)" >"$TMP/fakebin/jq"; chmod +x "$TMP/fakebin/jq"
out="$(PATH="$TMP/fakebin:$PATH" "$ROOT/bin/migrate-goals" "$TMP/bad" 2>"$TMP/err")"; rc=$?; err="$(cat "$TMP/err")"
check "a failed rewrite exits 1 and names the file" '[ $rc = 1 ] && [[ "$err" == *"could not rewrite .state/sessions/s.json"* ]]'
check "a failed rewrite keeps the file" '[ "$(cat "$TMP/bad/.state/sessions/s.json")" = "{\"task\": \"demo/a\"}" ] && [ -z "$(ls -A "$TMP/bad/.state/sessions" | grep -v "^s.json$")" ]'

# --- a center with no projects or state -------------------------------------
mkdir -p "$TMP/empty"
run "$TMP/empty"
check "an empty center has nothing to migrate" '[ $rc = 0 ] && [ "$out" = "migrate-goals: nothing to migrate" ]'

exit $fail
