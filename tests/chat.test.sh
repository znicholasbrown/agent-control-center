#!/usr/bin/env bash
# Tests for `acc chat` and the chat turns of the runner (dashboard/server/acc.ts).
# Builds a sandbox center with stub claude and codex scripts that print the
# recorded streams in tests/fixtures/dispatch/, so the real parsers run.
# No test calls a real model.
# Run: tests/chat.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/chat-test.$$"
C="$TMP/center"
trap '[ -n "${KEEP-}" ] || rm -rf "$TMP"' EXIT
command -v jq >/dev/null 2>&1 || { echo "  SKIP    jq missing"; exit 0; }

mkdir -p "$C/bin" "$C/projects/demo/handoffs" "$C/projects/other/handoffs" "$C/dashboard" "$C/.state/sessions"
cp -R "$ROOT/bin/." "$C/bin/"
cp -R "$ROOT/dashboard/server" "$C/dashboard/"
echo "name=sandbox" >"$C/.control-center"
for p in demo other; do
  printf -- '---\nname: %s\nslug: %s\nstatus: active\nrepos: []\n---\n' "$p" "$p" >"$C/projects/$p/PROJECT.md"
done
for t in t1 t2 t3; do
  printf -- '---\nstatus: active\n---\nBody\n' >"$C/projects/demo/handoffs/$t.md"
done
printf -- '---\nstatus: active\n---\nBody\n' >"$C/projects/other/handoffs/x.md"

ACC="$C/bin/acc"
FIX="$ROOT/tests/fixtures/dispatch"
STUBS="$TMP/stubs"
mkdir -p "$STUBS"
export STUB_LOG="$TMP/stub.log"
for agent in claude codex; do
  cat >"$STUBS/$agent" <<STUB
#!/usr/bin/env bash
# One JSON line per run: the argv, the folder, and the dispatch env.
# An unset variable logs as __unset__, so that unset and empty differ.
argv="\$(printf '%s\\0' "\$@" | jq -Rsc 'split("\\u0000")[:-1]')"
jq -nc --arg name "$agent" --arg cwd "\$(pwd -P)" --arg mode "\${ACC_MODE-__unset__}" \\
  --arg task "\${ACC_TASK-__unset__}" --arg chat "\${ACC_CHAT-__unset__}" --arg agent "\${ACC_AGENT-__unset__}" \\
  --arg path0 "\${PATH%%:*}" --argjson argv "\$argv" \\
  '{name: \$name, argv: \$argv, cwd: \$cwd, mode: \$mode, task: \$task, chat: \$chat, agent: \$agent, path0: \$path0}' >>"\$STUB_LOG"
case "$agent \$*" in
  claude*) fixture="$FIX/claude-turn.jsonl" ;;
  *" resume "*) fixture="$FIX/codex-resume.jsonl" ;;
  *) fixture="$FIX/codex-turn.jsonl" ;;
esac
if [ -n "\${STUB_SLEEP-}" ]; then
  sleep "\$STUB_SLEEP" </dev/null >/dev/null 2>&1 &
  wait \$!
fi
cat "\$fixture"
STUB
  chmod +x "$STUBS/$agent"
done
cat >"$C/bin/sync.sh" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
chmod +x "$C/bin/sync.sh"

# A HOME whose Codex config trusts the hooks.
H="$TMP/home"
mkdir -p "$H/.codex"
cat >"$H/.codex/config.toml" <<TOML
[hooks.state."$H/.codex/hooks.json:pre_tool_use:0:0"]
trusted_hash = "sha256:bbb"
TOML
export HOME="$H"
export PATH="$STUBS:$PATH"
unset ACC_CHAT ACC_AGENT ACC_TASK

DEMO="$(cd "$C/projects/demo" && pwd -P)"
CD="$C/.state/chat"
DD="$C/.state/dispatch"
BUSY="acc: a turn is already running for this dispatch"
ATTACH_HELP='When this chat starts work on a task, attach it with `acc chat attach <task>`. Detach a finished one with `acc chat detach <task>`. For new work, create the worktree and handoff with `wt-new <repo> <task>`, then attach the task.'
chat_prompt() {
  printf 'You work in the control-center project demo, in %s.\nAttached tasks:\n' "$C/projects/demo"
  for t in "$@"; do printf -- '- demo/%s: read %s first.\n' "$t" "$C/projects/demo/handoffs/$t.md"; done
  printf '%s' "$ATTACH_HELP"
}

fail=0
check() { if eval "$2"; then echo "  ok      $1"; else echo "  FAIL    $1"; fail=1; fi; }
reset() { rm -f "$STUB_LOG"; }
run() { "$ACC" "$@" >"$TMP/out" 2>"$TMP/err"; rc=$?; out="$(cat "$TMP/out")"; }
one_err() { [ "$(wc -l <"$TMP/err" | tr -d " ")" = 1 ]; }
nchats() { ls "$CD" 2>/dev/null | grep -c -E '^[0-9a-f-]{36}$'; }
ndisp() { ls "$DD" 2>/dev/null | grep -c -E '^[0-9a-f-]{36}$'; }
last_user() { jq -rs "map(select(.type==\"user\"))[-1].$2" "$DD/$1/turns.jsonl"; }

# --- help ---------------------------------------------------------------------
help="$("$ACC" help)"
check "help lists chat" 'grep -qE "^  chat " <<<"$help"'

# --- chat new -----------------------------------------------------------------------
run chat new demo --task t1
chat="$out"
check "chat new exits 0 and prints an id" '[ $rc = 0 ] && [[ "$chat" =~ ^[0-9a-f-]{36}$ ]]'
check "chat new writes the chat meta" '[ -f "$CD/$chat/meta.json" ]'
check "chat new: project, default title, one attach by user" \
  '[ "$(jq -c "[.project, .title, [.events[] | [.type, .task, .by]]]" "$CD/$chat/meta.json")" = "[\"demo\",\"New chat\",[[\"attach\",\"demo/t1\",\"user\"]]]" ]'

before="$(nchats)"
run chat new demo --task other/x
check "chat new with a task of another project exits 2 with one line" '[ $rc = 2 ] && one_err'
check "chat new with a task of another project writes nothing" '[ "$(nchats)" = "$before" ]'
run chat new demo --task nope
check "chat new with a task without a handoff exits 2" '[ $rc = 2 ] && one_err && [ "$(nchats)" = "$before" ]'
run chat new nope
check "chat new in an unknown project exits 2" '[ $rc = 2 ] && one_err && [ "$(nchats)" = "$before" ]'
run chat new demo --task demo/t2 --task t3 --title "Two tasks"
two="$out"
check "chat new takes several tasks and a title" \
  '[ $rc = 0 ] && [ "$(jq -c "[.title, [.events[].task]]" "$CD/$two/meta.json")" = "[\"Two tasks\",[\"demo/t2\",\"demo/t3\"]]" ]'

# --- chat send: the first Claude session -------------------------------------------------
reset
run chat send "$chat" --agent claude --wait -- $'Fix the login page\nand the tests'
cl="$out"
check "chat send exits 0 and prints a dispatch id" '[ $rc = 0 ] && [[ "$cl" =~ ^[0-9a-f-]{36}$ ]] && [ -d "$DD/$cl" ]'
check "the dispatch names the chat and has no task" \
  '[ "$(jq -c "[.chat_id, .agent, has(\"task\")]" "$DD/$cl/meta.json")" = "[\"$chat\",\"claude\",false]" ]'
check "the dispatch cwd is the project folder" '[ "$(jq -r .cwd "$DD/$cl/meta.json")" = "$C/projects/demo" ]'
check "the stub runs in projects/demo" '[ "$(jq -r .cwd "$STUB_LOG")" = "$DEMO" ]'
check "env: ACC_MODE, ACC_CHAT, ACC_AGENT" '[ "$(jq -r "[.mode, .chat, .agent] | join(\",\")" "$STUB_LOG")" = "dispatched,$chat,claude" ]'
check "env: PATH starts with the center's bin, so acc and wt-new run" '[ "$(jq -r .path0 "$STUB_LOG")" = "$C/bin" ]'
check "env: ACC_TASK is the one attached task" '[ "$(jq -r .task "$STUB_LOG")" = demo/t1 ]'
want="$(chat_prompt t1)"$'\n\nFix the login page\nand the tests'
check "the first prompt is the chat prompt, then the message" '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "$want" ]'
check "the title becomes the first message line" '[ "$(jq -r .title "$CD/$chat/meta.json")" = "Fix the login page" ]'

# --- chat send: a second harness in the same chat --------------------------------------
reset
run chat send "$chat" --agent codex --wait -- two
cx="$out"
check "a codex send creates a second dispatch in the chat" \
  '[ $rc = 0 ] && [ "$cx" != "$cl" ] && [ "$(jq -r .chat_id "$DD/$cx/meta.json")" = "$chat" ]'
check "the codex note lists the Claude session" \
  'grep -qxF -- "- Claude session $cl: 1 new turn since your last message. Chat log: $DD/$cl/turns.jsonl" <<<"$(last_user "$cx" note)"'
check "the codex first prompt is the chat prompt, the note, then the message" \
  '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "$(chat_prompt t1)"$'"'"'\n\n'"'"'"$(last_user "$cx" note)"$'"'"'\n\ntwo'"'"' ]'
check "the title stays after the second message" '[ "$(jq -r .title "$CD/$chat/meta.json")" = "Fix the login page" ]'

reset
run chat send "$chat" --agent claude --wait -- three
check "a second claude send reuses the Claude dispatch and resumes it" \
  '[ $rc = 0 ] && [ "$out" = "$cl" ] && [ "$(jq -c ".argv[1:3]" "$STUB_LOG")" = "[\"--resume\",\"$cl\"]" ]'
check "a later turn does not repeat the tasks that the first prompt listed" \
  '! grep -qF "Task changes since your last message:" <<<"$(last_user "$cl" note)"'
check "the chat still has two dispatches" '[ "$(grep -l "\"chat_id\": \"$chat\"" "$DD"/*/meta.json | wc -l | tr -d " ")" = 2 ]'

# --- attach and detach ----------------------------------------------------------------------
run chat attach t2
check "attach without a chat and without ACC_CHAT exits 2" '[ $rc = 2 ] && one_err'
ACC_CHAT="$chat" ACC_AGENT=claude run chat attach t2
check "attach with ACC_CHAT exits 0" '[ $rc = 0 ]'
check "the attach event records by claude" \
  '[ "$(jq -c "[.events[-1] | .type, .task, .by]" "$CD/$chat/meta.json")" = "[\"attach\",\"demo/t2\",\"claude\"]" ]'
n="$(jq ".events | length" "$CD/$chat/meta.json")"
ACC_CHAT="$chat" run chat attach demo/t2
check "attach of an attached task exits 0 and changes nothing" '[ $rc = 0 ] && [ "$(jq ".events | length" "$CD/$chat/meta.json")" = "$n" ]'
run chat attach "$chat" other/x
check "attach of another project's task exits 2" '[ $rc = 2 ] && one_err && [ "$(jq ".events | length" "$CD/$chat/meta.json")" = "$n" ]'
run chat attach "$chat" nope
check "attach of a task without a handoff exits 2" '[ $rc = 2 ] && one_err'

reset
run chat send "$chat" --agent codex --wait -- four
note="$(last_user "$cx" note)"
check "the next Codex note has the attach line" \
  'grep -qxF -- "- Claude attached demo/t2. Handoff: $C/projects/demo/handoffs/t2.md" <<<"$note"'
check "env: ACC_TASK is unset with two tasks" '[ "$(jq -r .task "$STUB_LOG")" = __unset__ ]'
check "env: ACC_AGENT is codex" '[ "$(jq -r .agent "$STUB_LOG")" = codex ]'

run chat detach "$chat" demo/t2
check "detach exits 0 and records by user" \
  '[ $rc = 0 ] && [ "$(jq -c "[.events[-1] | .type, .task, .by]" "$CD/$chat/meta.json")" = "[\"detach\",\"demo/t2\",\"user\"]" ]'
n="$(jq ".events | length" "$CD/$chat/meta.json")"
run chat detach "$chat" t2
check "detach of a detached task exits 0 and changes nothing" '[ $rc = 0 ] && [ "$(jq ".events | length" "$CD/$chat/meta.json")" = "$n" ]'
reset
run chat send "$chat" --agent codex --wait -- five
check "env: ACC_TASK is set again with one task" '[ "$(jq -r .task "$STUB_LOG")" = demo/t1 ]'
check "the next Codex note has the detach line" 'grep -qxF -- "- You detached demo/t2." <<<"$(last_user "$cx" note)"'

# --- rename and ls --------------------------------------------------------------------------
run chat rename "$chat" "Login work"
check "rename exits 0 and sets the title" '[ $rc = 0 ] && [ "$(jq -r .title "$CD/$chat/meta.json")" = "Login work" ]'
run chat ls demo --json
check "ls demo --json lists both demo chats" '[ $rc = 0 ] && [ "$(jq -c "map(.chat_id) | sort" <<<"$out")" = "$(jq -nc --arg a "$chat" --arg b "$two" "[\$a, \$b] | sort")" ]'
check "ls --json gives the attached tasks" '[ "$(jq -c ".[] | select(.chat_id == \"$chat\") | .tasks" <<<"$out")" = "[\"demo/t1\"]" ]'
run chat ls other --json
check "ls of another project lists no chat" '[ $rc = 0 ] && [ "$out" = "[]" ]'
run chat ls
check "ls prints one line per chat with its title" '[ $rc = 0 ] && grep -q "$chat.*Login work" <<<"$out" && [ "$(wc -l <<<"$out" | tr -d " ")" = 2 ]'

# --- title rules ------------------------------------------------------------------------------
run chat new demo
blank="$out"
check "chat new without tasks has no events" '[ $rc = 0 ] && [ "$(jq -c .events "$CD/$blank/meta.json")" = "[]" ]'
long="$(printf 'a%.0s' $(seq 1 100))"
run chat send "$blank" --agent claude -- "$long"
check "the title is cut to 80 characters" '[ $rc = 0 ] && [ "$(jq -r ".title | length" "$CD/$blank/meta.json")" = 80 ]'
"$ACC" dispatch --wait-idle "$out" >/dev/null 2>&1
check "a chat without tasks says so in the first prompt" 'grep -qF "No task is attached yet." <<<"$(jq -r ".argv[-1]" "$STUB_LOG")"'

# --- busy and errors ------------------------------------------------------------------------
reset
STUB_SLEEP=3 run chat send "$two" --agent claude -- one
busy="$out"
run chat send "$two" --agent claude -- again
check "a send while the turn runs exits 2 with the busy line" '[ $rc = 2 ] && [ "$(cat "$TMP/err")" = "$BUSY" ]'
"$ACC" dispatch --wait-idle "$busy" >/dev/null 2>&1
check "env: ACC_TASK is unset for a chat with two tasks" '[ "$(jq -r .task "$STUB_LOG")" = __unset__ ]'
before="$(ndisp)"
run chat send "$two" --agent nope -- hi
check "an unknown agent exits 2 and creates no dispatch" '[ $rc = 2 ] && one_err && grep -q "unknown agent" "$TMP/err" && [ "$(ndisp)" = "$before" ]'
run chat send 00000000-0000-0000-0000-000000000000 --agent claude -- hi
check "an unknown chat exits 2" '[ $rc = 2 ] && one_err'
run chat send "$two" --agent claude
check "send without a message exits 2 with usage" '[ $rc = 2 ] && one_err && grep -q "^usage: acc chat" "$TMP/err"'
run chat frob
check "an unknown subcommand exits 2 with usage" '[ $rc = 2 ] && one_err && grep -q "^usage: acc chat" "$TMP/err"'

# --- acc dispatch makes a one-task chat -------------------------------------------------------
reset
run dispatch demo/t3 --wait hi
d="$out"
dchat="$(jq -r .chat_id "$DD/$d/meta.json")"
check "acc dispatch creates a one-task chat" \
  '[ $rc = 0 ] && [ "$(jq -c "[.project, [.events[].task]]" "$CD/$dchat/meta.json")" = "[\"demo\",[\"demo/t3\"]]" ]'
check "acc dispatch runs in the project folder" '[ "$(jq -r .cwd "$STUB_LOG")" = "$DEMO" ]'
check "acc dispatch with a message: the title is its first line" '[ "$(jq -r .title "$CD/$dchat/meta.json")" = hi ]'
run dispatch demo/t2 --wait
check "acc dispatch with no message: the title is the task slug" \
  '[ $rc = 0 ] && [ "$(jq -r .title "$CD/$(jq -r .chat_id "$DD/$out/meta.json")/meta.json")" = t2 ]'

# --- migration ----------------------------------------------------------------------------------
old=11111111-1111-1111-1111-111111111111
mkdir -p "$DD/$old"
jq -n --arg id "$old" --arg cwd "$C/projects/demo" \
  '{dispatch_id: $id, agent: "claude", model: null, task: "demo/t1", cwd: $cwd, session_id: $id, created_at: "2026-01-01T00:00:00Z"}' \
  >"$DD/$old/meta.json"
run chat ls --json
check "acc chat migrates an old dispatch into a one-task chat" \
  '[ "$(jq -r .chat_id "$DD/$old/meta.json")" != null ] && [ "$(jq -c "[.[] | select(.chat_id == \"$(jq -r .chat_id "$DD/$old/meta.json")\") | .tasks]" <<<"$out")" = "[[\"demo/t1\"]]" ]'
reset
run dispatch --id "$old" --wait -- go
check "a migrated dispatch keeps its first prompt: the task prompt" \
  '[ $rc = 0 ] && [ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "Continue the control-center task demo/t1. Read $C/projects/demo/handoffs/t1.md first, then work from its Next steps."$'"'"'\n\ngo'"'"' ]'

exit $fail
