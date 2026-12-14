#!/usr/bin/env bash
# Tests for bin/acc, the single entry point (dashboard/server/acc.ts).
# Builds a sandbox center with a version 1 Codex session record and checks
# the command list, errors, passthrough commands, and the global acc file.
# Run: tests/acc.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/acc-test.$$"
C="$TMP/center"
trap 'rm -rf "$TMP"' EXIT
command -v jq >/dev/null 2>&1 || { echo "  SKIP    jq missing"; exit 0; }

mkdir -p "$C/bin" "$C/projects/demo/handoffs" "$C/dashboard" "$C/.state/sessions"
cp -R "$ROOT/bin/." "$C/bin/"
cp -R "$ROOT/dashboard/server" "$C/dashboard/"
echo "name=sandbox" >"$C/.control-center"
printf -- '---\nname: Demo\nslug: demo\nstatus: active\nrepos: []\n---\n' >"$C/projects/demo/PROJECT.md"
NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
jq -n --arg now "$NOW" --arg cwd "$C/projects/demo" '{
  version: 1, session_id: "abcdef1234567890", agent: "codex", mode: "interactive",
  task: "demo/t1", state: "waiting", cwd: $cwd, transcript_path: null,
  started_at: $now, last_activity: $now, notification: null, turns: 1,
  turn_started: null, first_prompt: "hi", last_prompt: "hi", last_message: null,
  title: null, compactions: 0, pid: null, pid_started: null, ended_at: null,
  end_reason: null, start_source: "startup", resume_command: "codex resume x1"}' \
  >"$C/.state/sessions/abcdef1234567890.json"
jq -n --arg now "$NOW" --arg cwd "$C/projects/demo" '{
  version: 1, session_id: "ended00000000000", agent: "claude", mode: "interactive",
  task: null, state: "idle", cwd: $cwd, transcript_path: null,
  started_at: $now, last_activity: $now, notification: null, turns: 0,
  turn_started: null, first_prompt: null, last_prompt: null, last_message: null,
  title: null, compactions: 0, pid: null, pid_started: null, ended_at: $now,
  end_reason: "exited", start_source: "startup", resume_command: "claude --resume zz"}' \
  >"$C/.state/sessions/ended00000000000.json"

ACC="$C/bin/acc"
fail=0
check() { if eval "$2"; then echo "  ok      $1"; else echo "  FAIL    $1"; fail=1; fi; }

# --- help ------------------------------------------------------------------
for form in "help" ""; do
  out="$("$ACC" $form 2>&1)"; rc=$?
  check "acc ${form:-<none>} exits 0" '[ $rc = 0 ]'
  for c in help status sessions dashboard wt sync link bootstrap branch-status icons; do
    check "acc ${form:-<none>} lists $c" 'grep -qw "$c" <<<"$out"'
  done
done

# --- unknown command ---------------------------------------------------------
out="$("$ACC" nope 2>&1 >/dev/null)"; rc=$?
check "unknown command exits 2" '[ $rc = 2 ]'
check "unknown command message on stderr" 'grep -qx "acc: unknown command '"'"'nope'"'"'" <<<"$out"'
check "unknown command prints help on stderr" 'grep -qw sessions <<<"$out"'

# --- wt ----------------------------------------------------------------------
check "acc wt ls matches bin/wt-ls" '[ "$(cd "$C" && "$ACC" wt ls 2>&1)" = "$(cd "$C" && "$C/bin/wt-ls" 2>&1)" ]'
out="$("$ACC" wt 2>&1)"; rc=$?
check "acc wt alone exits 2" '[ $rc = 2 ]'
check "acc wt alone prints usage" 'grep -q "usage: acc wt" <<<"$out"'

# --- status ------------------------------------------------------------------
a="$("$ACC" status --json --no-network)"; rc=$?
check "acc status --json exits 0" '[ $rc = 0 ]'
check "acc status --json parses" 'jq -e . >/dev/null <<<"$a"'
b="$("$C/bin/status" --json --no-network)"
# the snapshot carries two time stamps that differ between runs
norm='del(.scanned_at, .assembled_at)'
check "bin/status prints the same JSON" '[ "$(jq -S "$norm" <<<"$a")" = "$(jq -S "$norm" <<<"$b")" ]'

# --- exit codes pass through --------------------------------------------------
"$ACC" branch-status >/dev/null 2>&1; rc=$?
check "acc branch-status exits with the script code (2)" '[ $rc = 2 ]'

# --- sessions ------------------------------------------------------------------
out="$("$ACC" sessions)"; rc=$?
check "acc sessions exits 0" '[ $rc = 0 ]'
check "acc sessions shows the resume command" 'grep -q "codex resume x1" <<<"$out"'
check "acc sessions shows 8 id characters and the task" 'grep -q "abcdef12 .*demo/t1" <<<"$out"'
check "acc sessions hides ended sessions" '! grep -q "ended000" <<<"$out"'
out="$("$ACC" sessions --all)"
check "acc sessions --all shows ended sessions" 'grep -q "ended000" <<<"$out"'
out="$("$ACC" sessions --json)"
check "acc sessions --json lists live sessions only" '[ "$(jq -r "[.[].id] | join(\",\")" <<<"$out")" = "abcdef1234567890" ]'
check "acc sessions --json --all includes ended" '[ "$("$ACC" sessions --json --all | jq length)" = 2 ]'
check "acc sessions --json keeps resume" '[ "$(jq -r ".[] | select(.id == \"abcdef1234567890\") | .resume" <<<"$out")" = "codex resume x1" ]'

# --- global acc outside a center ------------------------------------------------
H="$TMP/home"
mkdir -p "$H/.config/agent-control-center" "$TMP/elsewhere"
cp "$ROOT/bin/resolve" "$H/.config/agent-control-center/resolve"
cp "$ROOT/bin/link.sh" "$C/bin/link.sh"
HOME="$H" "$C/bin/link.sh" >/dev/null 2>&1
G="$H/.config/agent-control-center/acc"
out="$(cd "$TMP/elsewhere" && HOME="$H" "$G" help 2>&1)"; rc=$?
check "global acc outside a center exits 1" '[ $rc = 1 ]'
check "global acc outside a center message" '[ "$out" = "acc: not inside a control center" ]'
out="$(cd "$C/projects/demo" && HOME="$H" "$G" help 2>&1)"; rc=$?
check "global acc inside a center runs it" '[ $rc = 0 ] && grep -qw sessions <<<"$out"'

exit $fail
