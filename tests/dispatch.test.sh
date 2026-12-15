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

mkdir -p "$C/bin" "$C/projects/demo/handoffs" "$C/dashboard" "$C/.state/sessions"
cp -R "$ROOT/bin/." "$C/bin/"
cp -R "$ROOT/dashboard/server" "$C/dashboard/"
echo "name=sandbox" >"$C/.control-center"
printf -- '---\nname: Demo\nslug: demo\nstatus: active\nrepos: []\n---\n' >"$C/projects/demo/PROJECT.md"
printf -- '---\nstatus: active\n---\nBody\n' >"$C/projects/demo/handoffs/t1.md"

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
jq -nc --arg name "$agent" --arg cwd "\$(pwd -P)" --arg mode "\${ACC_MODE-}" --arg task "\${ACC_TASK-}" \\
  --argjson argv "\$argv" '{name: \$name, argv: \$argv, cwd: \$cwd, mode: \$mode, task: \$task}' >>"\$STUB_LOG"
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
# STUB_EARLY: print that many fixture lines before the sleep
early="\${STUB_EARLY:-0}"
[ "\$early" -gt 0 ] && head -n "\$early" "\$fixture"
if [ -n "\${STUB_SLEEP-}" ]; then
  # sleep must not hold stdout open after this script is killed
  sleep "\$STUB_SLEEP" </dev/null >/dev/null 2>&1 &
  wait \$!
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
PROMPT="Continue the control-center task demo/t1. Read $C/projects/demo/handoffs/t1.md first, then work from its Next steps."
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
check "meta agent and task" '[ "$(jq -r "[.agent,.task]|join(\",\")" "$DD/$id/meta.json")" = "claude,demo/t1" ]'
check "items are user, tool, agent, turn_end" '[ "$(types "$id")" = "user,tool,agent,turn_end" ]'
check "user item text is the message" '[ "$(jq -r "select(.type==\"user\").text" "$DD/$id/turns.jsonl")" = hello ]'
check "items carry a time" '[ "$(jq -r "select(.at == null) | .type" "$DD/$id/turns.jsonl")" = "" ]'
check "turn_end ok with tokens" 'jq -e "select(.type==\"turn_end\") | .ok == true and .exit_code == 0 and .tokens.output == 95" "$DD/$id/turns.jsonl" >/dev/null'
want="$(jq -nc --arg id "$id" --arg p "$PROMPT"$'\n\nhello' '["-p","--session-id",$id,"--permission-mode","auto","--output-format","stream-json","--verbose","--",$p]')"
check "stub argv is the first-turn line" '[ "$(jq -c .argv "$STUB_LOG")" = "$want" ]'
check "harness runs in the project folder" '[ "$(jq -r .cwd "$STUB_LOG")" = "$DEMO" ]'
check "env has ACC_MODE=dispatched and ACC_TASK" '[ "$(jq -r "[.mode,.task]|join(\",\")" "$STUB_LOG")" = "dispatched,demo/t1" ]'
check "sync log is pull then push" '[ "$(cat "$TMP/sync.log")" = "$(printf "pull\npush")" ]'
check "no lock remains" 'unlocked "$id"'
check "message file is gone" '[ ! -e "$DD/$id/next-message.txt" ]'
check "runner.log exists" '[ -f "$DD/$id/runner.log" ]'
first="$id"

# --- later Claude turn ------------------------------------------------------------
reset
disp --id "$first" --wait "go on"
check "--id prints the same id" '[ $rc = 0 ] && [ "$id" = "$first" ]'
want="$(jq -nc --arg id "$first" '["-p","--resume",$id,"--permission-mode","auto","--output-format","stream-json","--verbose","--","go on"]')"
check "later Claude turn uses --resume" '[ "$(jq -c .argv "$STUB_LOG")" = "$want" ]'
check "later turn appends user go on" '[ "$(jq -r "select(.type==\"user\").text" "$DD/$id/turns.jsonl" | tail -1)" = "go on" ]'
reset
disp --id "$first" --wait -- "- fix the tests"
check "a message that starts with a dash: --wait exits 0" '[ $rc = 0 ]'
check "a message that starts with a dash follows --" '[ "$(jq -c ".argv[-2:]" "$STUB_LOG")" = "[\"--\",\"- fix the tests\"]" ]'

# --- no message --------------------------------------------------------------------
reset
disp demo/t1 --wait
check "no message: exit 0" '[ $rc = 0 ]'
check "no message: user item is Started from the handoff" '[ "$(jq -r "select(.type==\"user\").text" "$DD/$id/turns.jsonl")" = "Started from the handoff" ]'
check "no message: prompt is the task prompt only" '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "$PROMPT" ]'

# --- model --------------------------------------------------------------------------
reset
disp demo/t1 --model opus-x --wait hi
check "--model goes before the prompt" '[ "$(jq -c ".argv[-4:-2]" "$STUB_LOG")" = "[\"--model\",\"opus-x\"]" ]'

# --- Codex -------------------------------------------------------------------------
reset
disp demo/t1 --agent codex --wait hello
check "codex first turn exits 0" '[ $rc = 0 ]'
check "codex meta session_id is the thread id" '[ "$(jq -r .session_id "$DD/$id/meta.json")" = 01a2771f-5993-75b3-ace7-616e0f506fd2 ]'
want="$(jq -nc --arg p "$PROMPT"$'\n\nhello' '["exec","--json","--approve-for-me","--",$p]')"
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
check "unknown task exits 2 with one line" '[ $rc = 2 ] && [ "$(cat "$TMP/err")" = "acc: no handoff projects/demo/handoffs/nope.md" ]'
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
STUB_SLEEP=5 disp demo/t1 hello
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
want="$(jq -nc --arg id "$stop" '["-p","--resume",$id,"--permission-mode","auto","--output-format","stream-json","--verbose","--","more"]')"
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
STUB_EARLY=1 STUB_SLEEP=5 disp demo/t1 --agent codex hello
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

# --- failure ------------------------------------------------------------------------------
reset
STUB_EXIT=3 STUB_ERR=boom disp demo/t1 --wait hello
check "a failing harness: --wait exits 1" '[ $rc = 1 ]'
check "turn_end ok false, exit 3, error has boom" 'jq -e "select(.type==\"turn_end\") | .ok == false and .exit_code == 3 and (.error | contains(\"boom\"))" "$DD/$id/turns.jsonl" >/dev/null'
check "non-JSON stdout lines add no items" '[ "$(types "$id")" = "user,tool,agent,turn_end" ]'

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

exit $fail
