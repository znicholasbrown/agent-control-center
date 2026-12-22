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

mkdir -p "$C/bin" "$C/projects/demo/goals" "$C/dashboard" "$C/.state/harness-sessions"
cp -R "$ROOT/bin/." "$C/bin/"
cp -R "$ROOT/dashboard/server" "$C/dashboard/"
echo "name=sandbox" >"$C/.control-center"
printf -- '---\nname: Demo\nslug: demo\nstatus: active\nrepos: []\n---\n' >"$C/projects/demo/PROJECT.md"
NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
jq -n --arg now "$NOW" --arg cwd "$C/projects/demo" '{
  version: 1, session_id: "abcdef1234567890", agent: "codex", mode: "interactive",
  goal: "demo/t1", state: "waiting", cwd: $cwd, transcript_path: null,
  started_at: $now, last_activity: $now, notification: null, turns: 1,
  turn_started: null, first_prompt: "hi", last_prompt: "hi", last_message: null,
  title: null, compactions: 0, pid: null, pid_started: null, ended_at: null,
  end_reason: null, start_source: "startup", resume_command: "codex resume x1"}' \
  >"$C/.state/harness-sessions/abcdef1234567890.json"
jq -n --arg now "$NOW" --arg cwd "$C/projects/demo" '{
  version: 1, session_id: "ended00000000000", agent: "claude", mode: "interactive",
  goal: null, state: "idle", cwd: $cwd, transcript_path: null,
  started_at: $now, last_activity: $now, notification: null, turns: 0,
  turn_started: null, first_prompt: null, last_prompt: null, last_message: null,
  title: null, compactions: 0, pid: null, pid_started: null, ended_at: $now,
  end_reason: "exited", start_source: "startup", resume_command: "claude --resume zz"}' \
  >"$C/.state/harness-sessions/ended00000000000.json"

ACC="$C/bin/acc"
fail=0
check() { if eval "$2"; then echo "  ok      $1"; else echo "  FAIL    $1"; fail=1; fi; }

# --- help ------------------------------------------------------------------
for form in "help" ""; do
  out="$("$ACC" $form 2>&1)"; rc=$?
  check "acc ${form:-<none>} exits 0" '[ $rc = 0 ]'
  for c in help status session sessions dashboard wt goal sync link bootstrap branch-status icons; do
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

# --- goal ----------------------------------------------------------------------
mkdir -p "$C/templates" && cp "$ROOT/templates/goal.md" "$C/templates/"
out="$("$ACC" goal new t-acc --project demo --title 'From acc' 2>&1)"; rc=$?
check "acc goal new exits 0 and prints the goal file" '[ $rc = 0 ] && [ "$out" = "$C/projects/demo/goals/t-acc.md" ]'
check "acc goal new passes the options" 'grep -qx "# From acc" "$C/projects/demo/goals/t-acc.md"'
out="$("$ACC" goal 2>&1)"; rc=$?
check "acc goal alone exits 2" '[ $rc = 2 ]'
check "acc goal alone prints usage" 'grep -q "usage: acc goal new" <<<"$out"'

# --- status ------------------------------------------------------------------
a="$("$ACC" status --json --no-network)"; rc=$?
check "acc status --json exits 0" '[ $rc = 0 ]'
check "acc status --json parses" 'jq -e . >/dev/null <<<"$a"'
b="$("$C/bin/status" --json --no-network)"
# the snapshot carries time stamps and timings that differ between runs
norm='del(.scanned_at, .assembled_at, .scan_seconds, .network.at)'
check "bin/status prints the same JSON" '[ "$(jq -S "$norm" <<<"$a")" = "$(jq -S "$norm" <<<"$b")" ]'

# --- exit codes pass through --------------------------------------------------
"$ACC" branch-status >/dev/null 2>&1; rc=$?
check "acc branch-status exits with the script code (2)" '[ $rc = 2 ]'

# --- sessions ------------------------------------------------------------------
out="$("$ACC" sessions)"; rc=$?
check "acc sessions exits 0" '[ $rc = 0 ]'
check "acc sessions shows the resume command" 'grep -q "codex resume x1" <<<"$out"'
check "acc sessions shows the id and the goal" 'grep -q "abcdef1234567890 .*demo/t1" <<<"$out"'
check "acc sessions hides ended sessions" '! grep -q "ended000" <<<"$out"'
out="$("$ACC" sessions --all)"
check "acc sessions --all shows ended sessions" 'grep -q "ended000" <<<"$out"'
out="$("$ACC" sessions --json)"
check "acc sessions --json lists live sessions only" '[ "$(jq -r "[.[].id] | join(\",\")" <<<"$out")" = "abcdef1234567890" ]'
check "acc sessions --json --all includes ended" '[ "$("$ACC" sessions --json --all | jq length)" = 2 ]'
check "acc sessions --json keeps resume" '[ "$(jq -r ".[] | select(.id == \"abcdef1234567890\") | .resume" <<<"$out")" = "codex resume x1" ]'

# --- run ------------------------------------------------------------------------
STUBS="$TMP/stubs"; mkdir -p "$STUBS" "$C/projects/demo/code/repo/pushed-goal"
for agent in claude codex; do
  cat >"$STUBS/$agent" <<'STUB'
#!/usr/bin/env bash
{
  echo "name=$(basename "$0")"
  for a in "$@"; do echo "arg=$a"; done
  echo "cwd=$(pwd -P)"
  echo "goal=${ACC_GOAL-}"
  echo "mode=${ACC_MODE-}"
} >"$STUB_OUT"
[ -n "${STUB_SIGNAL-}" ] && { kill -"$STUB_SIGNAL" $PPID; kill -"$STUB_SIGNAL" $$; }
exit "${STUB_EXIT:-0}"
STUB
  chmod +x "$STUBS/$agent"
done
cat >"$C/bin/sync.sh" <<STUB
#!/usr/bin/env bash
echo "\$1" >>"$TMP/sync.log"
exit "\${SYNC_EXIT:-0}"
STUB
chmod +x "$C/bin/sync.sh"
H1="$C/projects/demo/goals"
printf -- '---\nstatus: active\nworktrees:\n  - code/repo/pushed-goal\n---\nBody\n' >"$H1/pushed-goal.md"
# several worktrees: the first that exists; the old key worktree: is not read
printf -- '---\nstatus: active\nworktrees:\n  - code/repo/gone\n  - code/repo/pushed-goal\n  - code/repo/plain\n---\nBody\n' >"$H1/multi.md"
printf -- '---\nstatus: active\nworktree: code/repo/pushed-goal\n---\nBody\n' >"$H1/old-key.md"
printf -- '---\nstatus: active\n---\nBody\n' >"$H1/plain.md"
printf -- '---\nstatus: active\nworktrees: []\n---\nBody\n' >"$H1/none.md"
printf -- '---\nstatus: active\nworktrees:\n  - code/repo/gone\n---\nBody\n' >"$H1/gone.md"
mkdir -p "$C/projects/other/code/x"
printf -- '---\nstatus: active\nworktrees:\n  - ../other/code/x\n---\nBody\n' >"$H1/escape.md"
export STUB_OUT="$TMP/stub.out"
WT="$(cd "$C/projects/demo/code/repo/pushed-goal" && pwd -P)"
DEMO="$(cd "$C/projects/demo" && pwd -P)"
prompt() { echo "Continue the control-center goal demo/$1. Read $C/projects/demo/goals/$1.md first, then work from its Next steps."; }
runacc() { rm -f "$STUB_OUT" "$TMP/sync.log"; PATH="$STUBS:$PATH" "$ACC" run "$@" >"$TMP/run.out" 2>"$TMP/run.err"; rc=$?; }

runacc demo/pushed-goal
check "acc run exits 0" '[ $rc = 0 ]'
check "acc run starts claude in the worktree" 'grep -qx "cwd=$WT" "$STUB_OUT" && grep -qx "name=claude" "$STUB_OUT"'
check "acc run passes the goal prompt" '[ "$(grep "^arg=" "$STUB_OUT")" = "arg=$(prompt pushed-goal)" ]'
check "acc run sets ACC_GOAL and ACC_MODE" 'grep -qx "goal=demo/pushed-goal" "$STUB_OUT" && grep -qx "mode=interactive" "$STUB_OUT"'
check "acc run syncs pull then push" '[ "$(cat "$TMP/sync.log")" = "$(printf "pull\npush")" ]'

runacc demo/plain
check "acc run without worktree key starts in the project" 'grep -qx "cwd=$DEMO" "$STUB_OUT"'
runacc demo/none
check "acc run with an empty worktrees list starts in the project" 'grep -qx "cwd=$DEMO" "$STUB_OUT"'
runacc demo/gone
check "acc run with a missing worktree folder starts in the project" 'grep -qx "cwd=$DEMO" "$STUB_OUT"'
runacc demo/multi
check "acc run with several worktrees starts in the first that exists" 'grep -qx "cwd=$WT" "$STUB_OUT"'
runacc demo/old-key
check "acc run does not read the old key worktree:" 'grep -qx "cwd=$DEMO" "$STUB_OUT"'
runacc demo/escape
check "acc run ignores a worktree outside the project" 'grep -qx "cwd=$DEMO" "$STUB_OUT"'
runacc ../x
check "acc run rejects a dotted project name" '[ $rc = 2 ] && [ ! -e "$STUB_OUT" ] && grep -q "usage: acc run" "$TMP/run.err"'
runacc demo/..
check "acc run rejects a dotted goal name" '[ $rc = 2 ] && grep -q "usage: acc run" "$TMP/run.err"'

runacc demo/plain --model opus-x
check "acc run --model passes --model to claude" '[ "$(grep "^arg=" "$STUB_OUT" | head -2 | paste -sd, -)" = "arg=--model,arg=opus-x" ]'
runacc demo/plain --agent codex --model gpt-x
check "acc run --agent codex runs codex -m" '[ "$(grep "^arg=" "$STUB_OUT" | paste -sd, -)" = "arg=-m,arg=gpt-x,arg=$(prompt plain)" ] && grep -qx "name=codex" "$STUB_OUT"'

STUB_EXIT=3 runacc demo/plain
check "acc run returns the harness exit code" '[ $rc = 3 ]'
check "acc run still pushes after a failing harness" '[ "$(tail -1 "$TMP/sync.log")" = push ]'
# The signal reaches acc (the stub's parent) and the harness, as a terminal
# sends it to the whole process group.
for sig in INT:130 TERM:143 HUP:129; do
  rm -f "$TMP/sync.log"
  STUB_SIGNAL="${sig%:*}" runacc demo/plain
  check "acc run survives SIG${sig%:*} and exits ${sig#*:}" '[ $rc = "${sig#*:}" ]'
  check "acc run pushes after SIG${sig%:*}" '[ "$(tail -1 "$TMP/sync.log")" = push ]'
done

SYNC_EXIT=1 runacc demo/plain
check "acc run continues when pull fails" '[ $rc = 0 ] && [ -f "$STUB_OUT" ]'
check "acc run prints one note for a failed pull" '[ "$(grep -c "sync pull failed" "$TMP/run.err")" = 1 ]'
check "acc run prints one note for a failed push" '[ "$(grep -c "sync push failed" "$TMP/run.err")" = 1 ]'

runacc demo/nope
check "acc run unknown goal exits 2" '[ $rc = 2 ]'
check "acc run unknown goal message" '[ "$(cat "$TMP/run.err")" = "acc: no goal file projects/demo/goals/nope.md" ]'
check "acc run unknown goal does not sync" '[ ! -e "$TMP/sync.log" ]'
runacc demo/plain --agent nope
check "acc run unknown agent exits 2" '[ $rc = 2 ]'
check "acc run unknown agent lists the known agents" 'grep -q "claude" "$TMP/run.err" && grep -q "codex" "$TMP/run.err"'
runacc badarg
check "acc run without a project/goal exits 2" '[ $rc = 2 ]'

ONLY="$TMP/onlybin"; mkdir -p "$ONLY"
for t in node bash dirname env; do ln -sf "$(command -v $t)" "$ONLY/$t"; done
rm -f "$TMP/sync.log"
out="$(PATH="$ONLY" "$ACC" run demo/plain --agent codex 2>&1)"; rc=$?
check "acc run with a missing harness exits 127" '[ $rc = 127 ]'
check "acc run with a missing harness message" '[ "$out" = "acc: codex is not installed" ]'
check "acc run with a missing harness does not sync" '[ ! -e "$TMP/sync.log" ]'

runacc demo/pushed-goal --dry-run
check "acc run --dry-run exits 0 and starts nothing" '[ $rc = 0 ] && [ ! -e "$STUB_OUT" ] && [ ! -e "$TMP/sync.log" ]'
want="$(jq -nc --arg cwd "$C/projects/demo/code/repo/pushed-goal" --arg p "$(prompt pushed-goal)" \
  '{cwd: $cwd, argv: ["claude", $p], env: {ACC_GOAL: "demo/pushed-goal", ACC_MODE: "interactive"}}')"
check "acc run --dry-run prints cwd, argv, and env" '[ "$(jq -c . <"$TMP/run.out")" = "$want" ]'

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
# a center from before acc: one clear line, not a shell exec error
OLD="$TMP/old-center"
mkdir -p "$OLD/projects"
echo "name=old" >"$OLD/.control-center"
echo "$OLD" >"$H/.config/agent-control-center/centers/old"
out="$(cd "$OLD/projects" && HOME="$H" "$G" help 2>&1)"; rc=$?
check "global acc in a center without bin/acc exits 1" '[ $rc = 1 ]'
check "global acc in a center without bin/acc message" '[ "$out" = "acc: $OLD has no bin/acc; update it from the template to use acc" ]'

exit $fail
