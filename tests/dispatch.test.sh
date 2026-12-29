#!/usr/bin/env bash
# Tests for `acc dispatch` and its detached turn runner (dashboard/server/acc.ts).
# Builds a sandbox center with stub claude and codex scripts that print the
# recorded streams in tests/fixtures/dispatch/, so the real parsers run.
# No test calls a real model.
# Run: tests/dispatch.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/dispatch-test.$$"
C="$TMP/center"
trap '[ -n "${KEEP-}" ] || rm -rf "$TMP"' EXIT
command -v jq >/dev/null 2>&1 || { echo "  SKIP    jq missing"; exit 0; }

mkdir -p "$C/bin" "$C/projects/demo/goals" "$C/dashboard" "$C/.state/harness-sessions"
cp -R "$ROOT/bin/." "$C/bin/"
cp -R "$ROOT/dashboard/server" "$C/dashboard/"
echo "name=sandbox" >"$C/.control-center"
printf -- '---\nname: Demo\nslug: demo\nstatus: active\nrepos: []\n---\n' >"$C/projects/demo/PROJECT.md"
# Each `acc dispatch <project>/<goal>` starts its own one-goal chat. Notes
# only list the sessions of one chat, so the groups that test notes add the
# second session with `acc session send`.
for t in t1 nomsg cx model notes iso idle par stop cstop ask; do
  printf -- '---\nstatus: active\n---\nBody\n' >"$C/projects/demo/goals/$t.md"
done
# A goal bound to a worktree: its dispatches still run in the project folder.
mkdir -p "$C/projects/demo/code/repo/wt"
printf -- '---\nstatus: active\nworktrees:\n  - code/repo/wt\n---\nBody\n' >"$C/projects/demo/goals/wt.md"

ACC="$C/bin/acc"
FIX="$ROOT/tests/fixtures/dispatch"
STUBS="$TMP/stubs"
mkdir -p "$STUBS"
export STUB_LOG="$TMP/stub.log"
for agent in claude codex; do
  cat >"$STUBS/$agent" <<STUB
#!/usr/bin/env bash
# One JSON line per run: the argv, the folder, and the dispatch env.
# The argv goes through stdin: jq would read "-p" and similar as its own options.
argv="\$(printf '%s\\0' "\$@" | jq -Rsc 'split("\\u0000")[:-1]')"
# Claude gets its message on stdin: log it as the last argument, where Codex has it.
case "$agent \$*" in
  claude*stream-json*) IFS= read -r line
    argv="\$(jq -c --argjson l "\$line" '. + [\$l.message.content]' <<<"\$argv")" ;;
esac
jq -nc --arg name "$agent" --arg cwd "\$(pwd -P)" --arg mode "\${ACC_MODE-}" --arg goal "\${ACC_GOAL-}" --arg artifact "\${CLAUDE_CODE_ARTIFACT-}\${CLAUDE_CODE_ARTIFACT_AUTO_OPEN-}" \\
  --argjson argv "\$argv" '{name: \$name, argv: \$argv, cwd: \$cwd, mode: \$mode, goal: \$goal, artifact: \$artifact}' >>"\$STUB_LOG"
echo "STUB_ARGV=\$*" >>"\$STUB_LOG.argv"
fixture="\${STUB_FIXTURE-}"
if [ -z "\$fixture" ]; then
  case "$agent \$*" in
    claude*) fixture="$FIX/claude-turn.jsonl" ;;
    *" resume "*) fixture="$FIX/codex-resume.jsonl" ;;
    *) fixture="$FIX/codex-turn.jsonl" ;;
  esac
fi
# STUB_IGNORE_TERM: ignore SIGTERM, here and in the sleep below
[ -n "\${STUB_IGNORE_TERM-}" ] && trap '' TERM
# STUB_BG: leave a background child that holds stdout open for that many seconds
[ -n "\${STUB_BG-}" ] && sleep "\$STUB_BG" &
# STUB_PRESLEEP: sleep that many seconds before any output
if [ -n "\${STUB_PRESLEEP-}" ]; then
  sleep "\$STUB_PRESLEEP" </dev/null >/dev/null 2>&1 &
  wait \$!
fi
# STUB_EARLY: print that many fixture lines before the sleep
early="\${STUB_EARLY:-0}"
[ "\$early" -gt 0 ] && head -n "\$early" "\$fixture"
if [ -n "\${STUB_SLEEP-}" ]; then
  # sleep must not hold stdout open after this script is killed
  sleep "\$STUB_SLEEP" </dev/null >/dev/null 2>&1 &
  wait \$!
fi
# STUB_RUN: a command that the agent runs during its turn
[ -n "\${STUB_RUN-}" ] && eval "\$STUB_RUN"
# STUB_ASK: after a control request, read the runner's reply, then wait for the end of stdin
if [ -n "\${STUB_ASK-}" ]; then
  while IFS= read -r l <&3; do
    printf '%s\n' "\$l"
    case "\$l" in *control_request*) IFS= read -r reply; echo "\$reply" >"$TMP/reply" ;; esac
  done 3<"\$fixture"
  cat >/dev/null
  exit 0
fi
echo "this line is not JSON"
tail -n +\$((early + 1)) "\$fixture"
[ -n "\${STUB_ERR-}" ] && echo "\$STUB_ERR" >&2
exit "\${STUB_EXIT:-0}"
STUB
  chmod +x "$STUBS/$agent"
done
cat >"$C/bin/sync.sh" <<STUB
#!/usr/bin/env bash
echo "\$1" >>"$TMP/sync.log"
exit "\${SYNC_EXIT:-0}"
STUB
chmod +x "$C/bin/sync.sh"

# A HOME whose Codex config trusts the hooks, in the format Codex writes.
H="$TMP/home"
mkdir -p "$H/.codex"
cat >"$H/.codex/config.toml" <<TOML
model = "gpt-x"

[hooks.state]

[hooks.state."$H/.codex/hooks.json:subagent_start:0:0"]
trusted_hash = "sha256:aaa"

[hooks.state."$H/.codex/hooks.json:pre_tool_use:0:0"]
trusted_hash = "sha256:bbb"
TOML
BAD_HOME="$TMP/badhome"
mkdir -p "$BAD_HOME/.codex"
cat >"$BAD_HOME/.codex/config.toml" <<TOML
[hooks.state."$BAD_HOME/.codex/hooks.json:subagent_start:0:0"]
trusted_hash = "sha256:aaa"
TOML
export HOME="$H"
export PATH="$STUBS:$PATH"

DEMO="$(cd "$C/projects/demo" && pwd -P)"
# What a harness without a question tool gets before the line about secrets.
ASK_HELP='To ask the user a question with choices, run `acc ask "<question>" --choice "<label>: <description>" --choice ...` and end your turn. '
SECRETS='Answers to your questions are stored on disk: never ask for a password, a token, or another secret.'
# The first prompt of a dispatch: the chat prompt with its one goal.
# $2: the harness, claude by default.
prompt_for() {
  printf 'You work in the control-center project demo, in %s.\nGoal:\n- demo/%s: read %s first.\n' \
    "$C/projects/demo" "$1" "$C/projects/demo/goals/$1.md"
  printf '%s\n' 'When this session starts work on a goal, attach it with `acc session attach <goal>`. A session has one goal: attaching a goal detaches the current one. Detach a finished one with `acc session detach <goal>`. For new work, create the goal with `goal-new <goal>`, and its worktree with `wt-new <repo> <goal>` when you start to edit code, then attach the goal.'
  [ "${2-}" != codex ] || printf '%s' "$ASK_HELP"
  printf '%s\n' "$SECRETS"
}
PROMPT="$(prompt_for t1)"
DD="$C/.state/dispatch"
BUSY="acc: a turn is already running for this dispatch"
TRUST="acc: Codex hooks are not trusted yet. Run /hooks in Codex once, then dispatch again."

fail=0
check() { if eval "$2"; then echo "  ok      $1"; else echo "  FAIL    $1"; fail=1; fi; }
reset() { rm -f "$STUB_LOG" "$STUB_LOG.argv" "$TMP/sync.log"; }
disp() { "$ACC" dispatch "$@" >"$TMP/out" 2>"$TMP/err"; rc=$?; id="$(head -1 "$TMP/out")"; }
items() { jq -c . "$DD/$1/turns.jsonl"; }
types() { jq -r .type "$DD/$1/turns.jsonl" | paste -sd, -; }
# Poll a condition with a deadline (seconds), instead of fixed sleeps.
wait_for() {
  local deadline=$(( $(date +%s) + $1 )); shift
  until eval "$1"; do
    [ "$(date +%s)" -gt "$deadline" ] && return 1
    sleep 0.05
  done
}
unlocked() { [ ! -e "$DD/$1/turn.lock" ]; }

# --- help ---------------------------------------------------------------------
out="$("$ACC" help)"
check "help lists dispatch" 'grep -qw dispatch <<<"$out"'
check "help does not list --turn" '! grep -q -- "--turn" <<<"$out"'

# --- first Claude turn with --wait ------------------------------------------------
reset
disp demo/t1 --wait hello
check "claude --wait exits 0" '[ $rc = 0 ]'
check "prints one id line" '[ "$(wc -l <"$TMP/out" | tr -d " ")" = 1 ] && [[ "$id" =~ ^[0-9a-f-]{36}$ ]]'
check "meta session_id is the dispatch id" '[ "$(jq -r .session_id "$DD/$id/meta.json")" = "$id" ]'
check "meta agent, no goal, and a chat with the goal" '[ "$(jq -r "[.agent, has(\"goal\")]|join(\",\")" "$DD/$id/meta.json")" = "claude,false" ] && [ "$(jq -c "[.events[].goal]" "$C/.state/sessions/$(jq -r .chat_id "$DD/$id/meta.json")/meta.json")" = "[\"demo/t1\"]" ]'
check "items are user, tool, agent, turn_end" '[ "$(types "$id")" = "user,tool,agent,turn_end" ]'
check "user item text is the message" '[ "$(jq -r "select(.type==\"user\").text" "$DD/$id/turns.jsonl")" = hello ]'
check "items carry a time" '[ "$(jq -r "select(.at == null) | .type" "$DD/$id/turns.jsonl")" = "" ]'
check "turn_end ok with tokens" 'jq -e "select(.type==\"turn_end\") | .ok == true and .exit_code == 0 and .tokens.output == 95" "$DD/$id/turns.jsonl" >/dev/null'
want="$(jq -nc --arg id "$id" --arg p "$PROMPT"$'\n\nhello' '["-p","--session-id",$id,"--permission-mode","auto","--output-format","stream-json","--verbose","--input-format","stream-json","--replay-user-messages","--permission-prompt-tool","stdio","--disallowedTools=EnterPlanMode,ExitPlanMode,SendToProject,SendToProjectContext",$p]')"
check "stub argv is the first-turn line" '[ "$(jq -c .argv "$STUB_LOG")" = "$want" ]'
check "harness runs in the project folder" '[ "$(jq -r .cwd "$STUB_LOG")" = "$DEMO" ]'
check "env has ACC_MODE=dispatched and ACC_GOAL" '[ "$(jq -r "[.mode,.goal]|join(\",\")" "$STUB_LOG")" = "dispatched,demo/t1" ]'
check "claude gets the artifact tools, and opens no browser" '[ "$(jq -r .artifact "$STUB_LOG")" = "10" ]'
check "sync log is pull then push" '[ "$(cat "$TMP/sync.log")" = "$(printf "pull\npush")" ]'
check "no lock remains" 'unlocked "$id"'
check "turn file is gone" '[ ! -e "$DD/$id/next-turn.json" ]'
check "runner.log exists" '[ -f "$DD/$id/runner.log" ]'
first="$id"

# --- later Claude turn ------------------------------------------------------------
reset
disp --id "$first" --wait "go on"
check "--id prints the same id" '[ $rc = 0 ] && [ "$id" = "$first" ]'
want="$(jq -nc --arg id "$first" '["-p","--resume",$id,"--permission-mode","auto","--output-format","stream-json","--verbose","--input-format","stream-json","--replay-user-messages","--permission-prompt-tool","stdio","--disallowedTools=EnterPlanMode,ExitPlanMode,SendToProject,SendToProjectContext","go on"]')"
check "later Claude turn uses --resume" '[ "$(jq -c .argv "$STUB_LOG")" = "$want" ]'
check "later turn appends user go on" '[ "$(jq -r "select(.type==\"user\").text" "$DD/$id/turns.jsonl" | tail -1)" = "go on" ]'
reset
disp --id "$first" --wait -- "- fix the tests"
check "a message that starts with a dash: --wait exits 0" '[ $rc = 0 ]'
check "a message that starts with a dash goes on stdin" '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "- fix the tests" ]'

# --- a goal with a worktree ----------------------------------------------------------
reset
disp demo/wt --wait hello
check "a goal with a worktree still runs in the project folder" '[ $rc = 0 ] && [ "$(jq -r .cwd "$STUB_LOG")" = "$DEMO" ]'

# --- no message --------------------------------------------------------------------
reset
disp demo/nomsg --wait
check "no message: exit 0" '[ $rc = 0 ]'
check "no message: user item is Started from the goal file" '[ "$(jq -r "select(.type==\"user\").text" "$DD/$id/turns.jsonl")" = "Started from the goal file" ]'
check "no message: prompt is the chat prompt only" '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "$(prompt_for nomsg)" ]'

# --- model --------------------------------------------------------------------------
reset
disp demo/t1 --model opus-x --wait hi
check "--model goes last" '[ "$(jq -c ".argv[-3:-1]" "$STUB_LOG")" = "[\"--model\",\"opus-x\"]" ]'

# --- Codex -------------------------------------------------------------------------
reset
disp demo/cx --agent codex --wait hello
check "codex first turn exits 0" '[ $rc = 0 ]'
check "codex meta session_id is the thread id" '[ "$(jq -r .session_id "$DD/$id/meta.json")" = 01a2771f-5993-75b3-ace7-616e0f506fd2 ]'
want="$(jq -nc --arg p "$(prompt_for cx codex)"$'\n\nhello' '["exec","--json","--approve-for-me","--",$p]')"
check "codex first-turn argv" '[ "$(jq -c .argv "$STUB_LOG")" = "$want" ]'
check "codex items" '[ "$(types "$id")" = "user,agent,tool,agent,turn_end" ]'
codex_id="$id"
reset
disp --id "$codex_id" --wait again
want='["exec","--json","--approve-for-me","resume","01a2771f-5993-75b3-ace7-616e0f506fd2","--","again"]'
check "codex later turn resumes the thread" '[ $rc = 0 ] && [ "$(jq -c .argv "$STUB_LOG")" = "$want" ]'
check "codex second turn_end ok" '[ "$(jq -r "select(.type==\"turn_end\").ok" "$DD/$id/turns.jsonl" | paste -sd, -)" = "true,true" ]'

# --- Codex trust ----------------------------------------------------------------------
reset
before="$(ls "$DD" | wc -l | tr -d " ")"
HOME="$BAD_HOME" disp demo/t1 --agent codex hello
check "untrusted codex exits 2" '[ $rc = 2 ]'
check "untrusted codex prints the trust line" '[ "$(cat "$TMP/err")" = "$TRUST" ]'
check "untrusted codex creates no folder" '[ "$(ls "$DD" | wc -l | tr -d " ")" = "$before" ]'
check "untrusted codex runs no stub" '[ ! -e "$STUB_LOG" ]'
HOME="$BAD_HOME" disp --id "$codex_id" more
check "untrusted codex --id exits 2 with the trust line" '[ $rc = 2 ] && [ "$(cat "$TMP/err")" = "$TRUST" ] && [ ! -e "$STUB_LOG" ]'

# --- errors ---------------------------------------------------------------------------
disp demo/nope hi
check "unknown goal exits 2 with one line" '[ $rc = 2 ] && [ "$(cat "$TMP/err")" = "acc: no goal file projects/demo/goals/nope.md" ]'
disp demo/t1 --agent nope
check "unknown agent exits 2" '[ $rc = 2 ] && grep -q "unknown agent" "$TMP/err" && [ "$(wc -l <"$TMP/err" | tr -d " ")" = 1 ]'
disp
check "no arguments exits 2 with usage" '[ $rc = 2 ] && grep -q "usage: acc dispatch" "$TMP/err"'
disp --id 00000000-0000-0000-0000-000000000000 hi
check "unknown dispatch id exits 2" '[ $rc = 2 ] && [ "$(wc -l <"$TMP/err" | tr -d " ")" = 1 ]'
disp --id "$first"
check "--id without a message exits 2" '[ $rc = 2 ] && grep -q "usage: acc dispatch" "$TMP/err"'

# --- busy -----------------------------------------------------------------------------
reset
STUB_SLEEP=3 disp demo/t1 hello
busy="$id"
disp --id "$busy" again
check "a second message while a turn runs exits 2" '[ $rc = 2 ]'
check "busy line" '[ "$(cat "$TMP/err")" = "$BUSY" ]'
wait_for 10 'unlocked "$busy"'
check "the stub ran once" '[ "$(wc -l <"$STUB_LOG" | tr -d " ")" = 1 ]'
check "busy dispatch has one user item" '[ "$(types "$busy")" = "user,tool,agent,turn_end" ]'

# --- detached -------------------------------------------------------------------------
reset
t0="$(node -e 'console.log(Date.now())')"
STUB_SLEEP=2 disp demo/t1 hello
t1="$(node -e 'console.log(Date.now())')"
det="$id"
check "without --wait the command returns in under 1 second" '[ $rc = 0 ] && [ $((t1 - t0)) -lt 1000 ]'
check "the lock names a live runner" '[ -e "$DD/$det/turn.lock" ]'
wait_for 10 'unlocked "$det"'
check "the detached turn writes turn_end" '[ "$(jq -r .type "$DD/$det/turns.jsonl" | tail -1)" = turn_end ]'

# --- killing the parent does not stop the turn ----------------------------------------------
reset
STUB_SLEEP=2 "$ACC" dispatch demo/t1 --wait hello >"$TMP/out" 2>"$TMP/err" &
parent=$!
wait_for 5 '[ -s "$STUB_LOG" ]'
kill -TERM "$parent" 2>/dev/null
wait "$parent" 2>/dev/null
kid="$(head -1 "$TMP/out")"
wait_for 10 'unlocked "$kid"'
check "the turn ends after the parent was killed" '[ -n "$kid" ] && jq -e "select(.type==\"turn_end\") | .ok" "$DD/$kid/turns.jsonl" >/dev/null'

# --- stop -------------------------------------------------------------------------------
reset
STUB_SLEEP=5 disp demo/stop hello
stop="$id"
wait_for 5 '[ -s "$STUB_LOG" ]'
"$ACC" dispatch --stop "$stop" 2>"$TMP/err"; rc=$?
check "--stop exits 0 while a turn runs" '[ $rc = 0 ]'
wait_for 10 'unlocked "$stop"'
check "the last item is stopped" '[ "$(jq -r .type "$DD/$stop/turns.jsonl" | tail -1)" = stopped ]'
check "a stopped turn has no turn_end" '! grep -q turn_end "$DD/$stop/turns.jsonl"'
check "the stopped turn pushed" '[ "$(tail -1 "$TMP/sync.log")" = push ]'
"$ACC" dispatch --stop "$stop" 2>/dev/null; rc=$?
check "--stop exits 1 when no turn runs" '[ $rc = 1 ]'
reset
disp --id "$stop" --wait more
want="$(jq -nc --arg id "$stop" '["-p","--resume",$id,"--permission-mode","auto","--output-format","stream-json","--verbose","--input-format","stream-json","--replay-user-messages","--permission-prompt-tool","stdio","--disallowedTools=EnterPlanMode,ExitPlanMode,SendToProject,SendToProjectContext","more"]')"
check "after a stopped first Claude turn, --id resumes the session" '[ $rc = 0 ] && [ "$(jq -c .argv "$STUB_LOG")" = "$want" ]'

# --- stop a harness that ignores SIGTERM ----------------------------------------------------
# The runner sends SIGTERM to the harness's process group, then SIGKILL about 10 s later.
reset
STUB_IGNORE_TERM=1 STUB_SLEEP=60 disp demo/t1 hello
hard="$id"
wait_for 5 '[ -s "$STUB_LOG" ]'
"$ACC" dispatch --stop "$hard" 2>"$TMP/err"; rc=$?
check "--stop a harness that ignores SIGTERM exits 0" '[ $rc = 0 ]'
wait_for 20 'unlocked "$hard"'
check "a harness that ignores SIGTERM still stops" 'unlocked "$hard" && [ "$(jq -r .type "$DD/$hard/turns.jsonl" | tail -1)" = stopped ]'
check "the stopped turn has no turn_end" '! grep -q turn_end "$DD/$hard/turns.jsonl"'

# --- a background child that holds stdout does not keep the turn open ---------------------
reset
STUB_BG=30 disp demo/t1 hello
bg="$id"
wait_for 8 'unlocked "$bg"'
check "the turn ends after the harness exits, while its child holds stdout" 'unlocked "$bg"'
check "that turn has all items and one ok turn_end" '[ "$(types "$bg")" = "user,tool,agent,turn_end" ] && [ "$(jq -r "select(.type==\"turn_end\").ok" "$DD/$bg/turns.jsonl")" = true ]'

# --- stop a Codex first turn after the thread id arrived -----------------------------------
reset
STUB_EARLY=1 STUB_SLEEP=5 disp demo/cstop --agent codex hello
cstop="$id"
wait_for 5 '[ "$(jq -r .session_id "$DD/$cstop/meta.json")" != null ]'
"$ACC" dispatch --stop "$cstop" 2>"$TMP/err"; rc=$?
check "--stop a Codex turn exits 0" '[ $rc = 0 ]'
wait_for 10 'unlocked "$cstop"'
check "stopped Codex turn keeps the thread id" '[ "$(jq -r .session_id "$DD/$cstop/meta.json")" = 01a2771f-5993-75b3-ace7-616e0f506fd2 ]'
check "stopped Codex turn ends with stopped" '[ "$(jq -r .type "$DD/$cstop/turns.jsonl" | tail -1)" = stopped ]'
reset
disp --id "$cstop" --wait more
want='["exec","--json","--approve-for-me","resume","01a2771f-5993-75b3-ace7-616e0f506fd2","--","more"]'
check "after a stopped Codex turn, --id resumes the thread" '[ $rc = 0 ] && [ "$(jq -c .argv "$STUB_LOG")" = "$want" ]'

# --- --isolate during a Codex first turn is kept when the thread id arrives ------------------
reset
STUB_PRESLEEP=2 disp demo/iso --agent codex hello
ciso="$id"
"$ACC" dispatch --isolate "$ciso" on 2>"$TMP/err"; rc=$?
check "--isolate while a turn runs exits 0" '[ $rc = 0 ]'
wait_for 10 'unlocked "$ciso"'
check "isolation set during a Codex first turn survives the thread id write" '[ -e "$DD/$ciso/isolated" ] && [ "$(jq -r .session_id "$DD/$ciso/meta.json")" = 01a2771f-5993-75b3-ace7-616e0f506fd2 ]'
check "--isolate does not write meta.json" '[ "$(jq -r "has(\"isolated\")" "$DD/$ciso/meta.json")" = false ]'
# --isolate while the runner writes the thread id: neither write may undo the other
reset
STUB_PRESLEEP=1 disp demo/iso --agent codex hello
crace="$id"
for _ in $(seq 1 15); do "$ACC" dispatch --isolate "$crace" on 2>/dev/null; "$ACC" dispatch --isolate "$crace" off 2>/dev/null; done
"$ACC" dispatch --isolate "$crace" on 2>/dev/null
wait_for 10 'unlocked "$crace"'
check "many isolation changes during a Codex first turn keep the thread id" '[ "$(jq -r .session_id "$DD/$crace/meta.json")" = 01a2771f-5993-75b3-ace7-616e0f506fd2 ] && [ -e "$DD/$crace/isolated" ]'

# --- failure ------------------------------------------------------------------------------
reset
STUB_EXIT=3 STUB_ERR=boom disp demo/t1 --wait hello
check "a failing harness: --wait exits 1" '[ $rc = 1 ]'
check "turn_end ok false, exit 3, error has boom" 'jq -e "select(.type==\"turn_end\") | .ok == false and .exit_code == 3 and (.error | contains(\"boom\"))" "$DD/$id/turns.jsonl" >/dev/null'
check "non-JSON stdout lines add no items" '[ "$(types "$id")" = "user,tool,agent,turn_end" ]'

# --- authentication failure ---------------------------------------------------------------
kind() { jq -r 'select(.type=="turn_end") | .error_kind // "none"' "$DD/$1/turns.jsonl" | tail -1; }
check "another failure has no error_kind" '[ "$(kind "$id")" = none ]'
STUB_EXIT=1 STUB_FIXTURE="$FIX/claude-signed-out.jsonl" disp demo/t1 --wait hello
check "claude signed out: turn_end has error_kind auth and keeps the error" '[ $rc = 1 ] && [ "$(kind "$id")" = auth ] && tail -1 "$DD/$id/turns.jsonl" | jq -e ".error == \"Not logged in · Please run /login\"" >/dev/null'
STUB_EXIT=1 STUB_FIXTURE=/dev/null STUB_ERR='Error: Not logged in. Run `codex login` or set CODEX_API_KEY.' disp demo/cx --agent codex --wait hello
check "codex signed out: turn_end has error_kind auth" '[ $rc = 1 ] && [ "$(kind "$id")" = auth ]'
STUB_EXIT=1 STUB_FIXTURE="$FIX/codex-unauthorized.jsonl" disp demo/cx --agent codex --wait hello
check "codex 401: turn_end has error_kind auth" '[ $rc = 1 ] && [ "$(kind "$id")" = auth ]'

# --- stale lock -----------------------------------------------------------------------------
reset
dead="$(sh -c 'echo $$')"
printf '{"pid":%s,"started":"Mon Jan  1 00:00:00 2024","at":"2026-01-01T00:00:00Z"}' "$dead" >"$DD/$first/turn.lock"
n="$(wc -l <"$DD/$first/turns.jsonl" | tr -d " ")"
disp --id "$first" --wait next
check "stale: the next turn runs" '[ $rc = 0 ]'
got="$(tail -n +$((n + 1)) "$DD/$first/turns.jsonl" | jq -r '[.type, (.error // .text // "")] | join(":")' | head -2 | paste -sd'|' -)"
check "stale: a turn_end with the stale error comes before the new user item" '[ "$got" = "turn_end:The turn stopped without finishing|user:next" ]'
check "stale: one stale turn_end" '[ "$(grep -c "The turn stopped without finishing" "$DD/$first/turns.jsonl")" = 1 ]'

# --- an exception in the runner still ends the turn ------------------------------------------
# A number as the folder makes the harness spawn throw inside the runner.
reset
jq '.cwd = 5' "$DD/$first/meta.json" >"$TMP/meta.json" && mv "$TMP/meta.json" "$DD/$first/meta.json"
disp --id "$first" --wait crash
check "runner exception: --wait exits 1" '[ $rc = 1 ]'
check "runner exception: the last item is a failed turn_end with the message" 'tail -1 "$DD/$first/turns.jsonl" | jq -e ".type == \"turn_end\" and .ok == false and .exit_code == null and .tokens == null and (.error | contains(\"options.cwd\"))" >/dev/null'
check "runner exception: no stub ran" '[ ! -e "$STUB_LOG" ]'
check "runner exception: lock released and pushed" 'unlocked "$first" && [ "$(tail -1 "$TMP/sync.log")" = push ]'

# --- model per turn ---------------------------------------------------------------------------
reset
disp demo/model --model m1 --wait hi
mid="$id"
check "a start with --model runs that turn with the model" '[ "$(jq -c ".argv | index(\"--model\") as \$i | .[\$i:\$i+2]" "$STUB_LOG")" = "[\"--model\",\"m1\"]" ]'
check "a start with --model records it on the first user item" '[ "$(jq -r "select(.type==\"user\").model" "$DD/$mid/turns.jsonl")" = m1 ]'
check "a start with --model leaves meta.model null" '[ "$(jq -r .model "$DD/$mid/meta.json")" = null ]'
reset
disp --id "$mid" --model m2 --wait -- hi
check "--id --model: exit 0" '[ $rc = 0 ]'
check "--id --model m2 runs claude with --model m2" '[ "$(jq -c ".argv | index(\"--model\") as \$i | .[\$i:\$i+2]" "$STUB_LOG")" = "[\"--model\",\"m2\"]" ]'
check "the user item records model m2" '[ "$(tail -n +1 "$DD/$mid/turns.jsonl" | jq -r "select(.type==\"user\").model" | tail -1)" = m2 ]'
check "--model on --id does not change meta.model" '[ "$(jq -r .model "$DD/$mid/meta.json")" = null ]'
reset
disp --id "$mid" --wait again
check "a later turn without --model uses the harness default, not the start model" '[ "$(jq -c ".argv | index(\"--model\")" "$STUB_LOG")" = null ]'
check "that user item records model null" '[ "$(jq -r "select(.type==\"user\").model" "$DD/$mid/turns.jsonl" | tail -1)" = null ]'
reset
disp demo/model --agent codex --wait hi
cmid="$id"
check "a turn with no model records model null" '[ "$(jq -c "select(.type==\"user\") | has(\"model\"), .model" "$DD/$cmid/turns.jsonl" | paste -sd, -)" = "true,null" ]'
check "claude: meta.turn_model has the reported model" '[ "$(jq -r .turn_model.model "$DD/$mid/meta.json")" = claude-opus-5-5 ]'
check "claude: meta.turn_model names the turn by its user item" '[ "$(jq -r .turn_model.at "$DD/$mid/meta.json")" = "$(jq -r "select(.type==\"user\").at" "$DD/$mid/turns.jsonl" | tail -1)" ]'
check "codex: no session file, no model" '[ "$(jq -r "select(.type==\"turn_end\") | has(\"model\")" "$DD/$cmid/turns.jsonl")" = false ]'
# Codex names the model only in its session file: a turn_context line at the start of each turn.
CXS="$H/.codex/sessions/2026/12/17"
mkdir -p "$CXS"
printf '{"timestamp":"2099-01-01T00:00:00.000Z","type":"turn_context","payload":{"model":"gpt-test"}}\n' \
  >"$CXS/rollout-2026-12-17T10-00-00-01a2771f-5993-75b3-ace7-616e0f506fd2.jsonl"
reset
disp --id "$cmid" --wait -- again
check "codex: turn_end has the model of the session file" '[ "$(jq -r "select(.type==\"turn_end\").model" "$DD/$cmid/turns.jsonl" | tail -1)" = gpt-test ]'
check "codex: meta.turn_model has it" '[ "$(jq -r .turn_model.model "$DD/$cmid/meta.json")" = gpt-test ]'
printf '{"timestamp":"2000-01-01T00:00:00.000Z","type":"turn_context","payload":{"model":"gpt-old"}}\n' \
  >"$CXS/rollout-2026-12-17T10-00-00-01a2771f-5993-75b3-ace7-616e0f506fd2.jsonl"
reset
disp --id "$cmid" --wait -- more
check "codex: a context line from before the turn is not this turn's" '[ "$(jq -r "select(.type==\"turn_end\").model // \"none\"" "$DD/$cmid/turns.jsonl" | tail -1)" = none ]'
rm -rf "$H/.codex/sessions"
reset
disp --id "$cmid" --model m2 --wait more
check "--id --model m2 runs codex with -m m2 before resume" '[ "$(jq -c ".argv[3:7]" "$STUB_LOG")" = "[\"-m\",\"m2\",\"resume\",\"01a2771f-5993-75b3-ace7-616e0f506fd2\"]" ]'

# --- notes about other sessions -----------------------------------------------------------------
NOTE_HEAD="Other agents in this session:"
NOTE_TAIL='Read a log when you need the detail. Before you edit files that a running session may also edit, wait for it with `acc dispatch --wait-idle <dispatch_id>`, or propose your changes in a stacked worktree (`wt-new`).'
note1() { printf '%s\n- %s %s: %s. Log: %s\n%s' "$NOTE_HEAD" "$1" "$2" "$3" "$DD/$2/turns.jsonl" "$NOTE_TAIL"; }
reset
disp demo/notes --wait one
na="$id"
check "the first session in a chat gets no note" '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "$(prompt_for notes)"$'"'"'\n\none'"'"' ] && [ "$(jq -c "select(.type==\"user\") | has(\"note\")" "$DD/$na/turns.jsonl")" = false ]'
reset
csend() { "$ACC" chat send "$(jq -r .chat_id "$DD/$1/meta.json")" --agent "$2" --wait -- "$3" >"$TMP/out" 2>"$TMP/err"; rc=$?; id="$(head -1 "$TMP/out")"; }
csend "$na" codex two
nb="$id"
want="$(note1 Claude "$na" "1 new turn since your last message")"
check "a first turn puts the note between the goal prompt and the message" '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "$(prompt_for notes codex)"$'"'"'\n\n'"'"'"$want"$'"'"'\n\ntwo'"'"' ]'
check "the first turn stores the note on the user item" '[ "$(jq -r "select(.type==\"user\").note" "$DD/$nb/turns.jsonl")" = "$want" ]'
reset
disp --id "$na" --wait three
want="$(note1 Codex "$nb" "1 new turn since your last message")"
check "a later turn sends the note before the message" '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "$want"$'"'"'\n\nthree'"'"' ]'
check "the later user item keeps the text and stores the note" '[ "$(jq -r "select(.type==\"user\") | [.text, .note] | @json" "$DD/$na/turns.jsonl" | tail -1)" = "$(jq -nc --arg n "$want" "[\"three\", \$n]")" ]'

# --- isolate ----------------------------------------------------------------------------------
reset
disp demo/iso --wait one
ia="$id"
csend "$ia" codex two
ib="$id"
"$ACC" dispatch --isolate "$ia" on 2>"$TMP/err"; rc=$?
check "--isolate on exits 0 and creates the isolated file" '[ $rc = 0 ] && [ -e "$DD/$ia/isolated" ]'
reset
disp --id "$ia" --wait three
check "an isolated session gets no note" '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = three ] && [ "$(jq -c "select(.type==\"user\") | has(\"note\")" "$DD/$ia/turns.jsonl" | tail -1)" = false ]'
"$ACC" dispatch --isolate "$ia" off 2>"$TMP/err"; rc=$?
check "--isolate off exits 0 and removes the isolated file" '[ $rc = 0 ] && [ ! -e "$DD/$ia/isolated" ]'
# an old folder: isolated true in meta.json still counts as on, and --isolate off clears it
jq '.isolated = true' "$DD/$ia/meta.json" >"$TMP/meta.json" && mv "$TMP/meta.json" "$DD/$ia/meta.json"
reset
disp --id "$ia" --wait four
check "isolated true in an old meta.json still sends no note" '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = four ]'
"$ACC" dispatch --isolate "$ia" off 2>"$TMP/err"; offrc=$?
disp --id "$ib" --wait between
reset
disp --id "$ia" --wait five
check "--isolate off on an old folder turns the notes on" '[ $offrc = 0 ] && [ ! -e "$DD/$ia/isolated" ] && [ "$(jq -r "has(\"isolated\")" "$DD/$ia/meta.json")" = false ] && [ "$(jq -r ".argv[-1]" "$STUB_LOG")" != five ]'
"$ACC" dispatch --isolate 00000000-0000-0000-0000-000000000000 on 2>"$TMP/err"; rc=$?
check "--isolate an unknown id exits 2 with the no dispatch line" '[ $rc = 2 ] && [ "$(cat "$TMP/err")" = "acc: no dispatch 00000000-0000-0000-0000-000000000000" ]'
"$ACC" dispatch --isolate "$ia" maybe 2>"$TMP/err"; rc=$?
check "--isolate with another value exits 2 with the usage line" '[ $rc = 2 ] && grep -q "^usage: acc dispatch" "$TMP/err" && [ "$(wc -l <"$TMP/err" | tr -d " ")" = 1 ]'

# --- wait-idle --------------------------------------------------------------------------------
reset
disp demo/idle --wait one
idle="$id"
t0="$(node -e 'console.log(Date.now())')"
"$ACC" dispatch --wait-idle "$idle" 2>"$TMP/err"; rc=$?
t1="$(node -e 'console.log(Date.now())')"
check "--wait-idle on a free lock exits 0 at once" '[ $rc = 0 ] && [ $((t1 - t0)) -lt 1000 ]'
dead="$(sh -c 'echo $$')"
printf '{"pid":%s,"started":"Mon Jan  1 00:00:00 2024","at":"2026-01-01T00:00:00Z"}' "$dead" >"$DD/$idle/turn.lock"
t0="$(node -e 'console.log(Date.now())')"
"$ACC" dispatch --wait-idle "$idle" --timeout 5 2>"$TMP/err"; rc=$?
t1="$(node -e 'console.log(Date.now())')"
check "--wait-idle on a stale lock exits 0 at once" '[ $rc = 0 ] && [ $((t1 - t0)) -lt 1000 ]'
rm -f "$DD/$idle/turn.lock"
STUB_SLEEP=4 disp --id "$idle" two
wait_for 5 '[ -s "$STUB_LOG" ]'
"$ACC" dispatch --wait-idle "$idle" --timeout 1 2>"$TMP/err"; rc=$?
check "--wait-idle times out with exit 1 and the line" '[ $rc = 1 ] && [ "$(cat "$TMP/err")" = "acc: the turn is still running after 1 s" ]'
"$ACC" dispatch --wait-idle "$idle" --timeout 20 2>"$TMP/err"; rc=$?
check "--wait-idle returns 0 when the turn ends" '[ $rc = 0 ] && unlocked "$idle"'
"$ACC" dispatch --wait-idle 00000000-0000-0000-0000-000000000000 2>"$TMP/err"; rc=$?
check "--wait-idle an unknown id exits 2" '[ $rc = 2 ] && [ "$(cat "$TMP/err")" = "acc: no dispatch 00000000-0000-0000-0000-000000000000" ]'
"$ACC" dispatch --wait-idle "$idle" --timeout x 2>"$TMP/err"; rc=$?
check "--wait-idle with a bad timeout exits 2 with usage" '[ $rc = 2 ] && grep -q "^usage: acc dispatch" "$TMP/err"'

# --- two sessions of one goal run at once -------------------------------------------------------
reset
disp demo/par --wait one
pa="$id"
csend "$pa" codex two
pb="$id"
reset
STUB_SLEEP=4 disp --id "$pa" three
wait_for 5 '[ -s "$STUB_LOG" ]'
reset
disp --id "$pb" --wait four
check "a turn on B runs while A runs a turn" '[ $rc = 0 ] && [ -e "$DD/$pa/turn.lock" ]'
# A's first turn can fall in the same second as B's last message, and then
# counts as new too, so this checks the end of A's line, not its count.
got="$(jq -rs "map(select(.type==\"user\"))[-1].note" "$DD/$pb/turns.jsonl")"
check "B's note says that A runs a turn now" '[ "$(wc -l <<<"$got" | tr -d " ")" = 3 ] && sed -n 2p <<<"$got" | grep -qxE -- "- Claude $pa: [0-9]+ new turns? since your last message, running a turn now\. Log: $DD/$pa/turns\.jsonl"'
wait_for 10 'unlocked "$pa"'

# --- questions ----------------------------------------------------------------------------------
reset
STUB_ASK=1 STUB_FIXTURE="$FIX/claude-question.jsonl" disp demo/ask --wait hello
qa="$id"
check "a turn that ends with a question exits 0" '[ $rc = 0 ] && [ "$(types "$qa")" = user,question,turn_end ]'
check "the question keeps its choices" '[ "$(jq -c "select(.type==\"question\").questions[0] | [.question, .multi, [.choices[].label]]" "$DD/$qa/turns.jsonl")" = "[\"Which color do you want?\",false,[\"Red\",\"Blue\"]]" ]'
check "the agent is told to end its turn" '[ "$(jq -r .response.response.behavior "$TMP/reply")" = deny ] && grep -q "End your turn now" "$TMP/reply"'
reset
csend "$qa" codex hi
qc="$id"
ask="acc ask 'Which one?' --choice 'One: the first: it is small' --choice Two --multi"
STUB_RUN="$ask >$TMP/ask.out" disp --id "$qc" --wait again
check "acc ask in a Codex turn stores the question" '[ $rc = 0 ] && [ "$(jq -c "select(.type==\"question\").questions" "$DD/$qc/turns.jsonl")" = "[{\"question\":\"Which one?\",\"header\":\"\",\"multi\":true,\"choices\":[{\"label\":\"One\",\"description\":\"the first: it is small\"},{\"label\":\"Two\",\"description\":\"\"}]}]" ]'
check "acc ask tells the agent to end its turn" 'grep -q "End your turn now" "$TMP/ask.out"'
env -u ACC_SESSION "$ACC" ask "Which one?" 2>"$TMP/err"; rc=$?
check "acc ask outside a turn exits 2" '[ $rc = 2 ] && grep -q "^acc: ask works only in a turn" "$TMP/err"'
"$ACC" ask --choice a 2>"$TMP/err"; rc=$?
check "acc ask without a question exits 2 with usage" '[ $rc = 2 ] && grep -q "^usage: acc ask" "$TMP/err"'

exit $fail
