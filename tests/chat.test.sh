#!/usr/bin/env bash
# Tests for `acc session` and the chat turns of the runner (dashboard/server/acc.ts).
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

mkdir -p "$C/bin" "$C/projects/demo/goals" "$C/projects/other/goals" "$C/dashboard" "$C/.state/harness-sessions"
cp -R "$ROOT/bin/." "$C/bin/"
cp -R "$ROOT/dashboard/server" "$C/dashboard/"
echo "name=sandbox" >"$C/.control-center"
for p in demo other; do
  printf -- '---\nname: %s\nslug: %s\nstatus: active\nrepos: []\n---\n' "$p" "$p" >"$C/projects/$p/PROJECT.md"
done
for t in t1 t2 t3; do
  printf -- '---\nstatus: active\n---\nBody\n' >"$C/projects/demo/goals/$t.md"
done
printf -- '---\nstatus: active\n---\nBody\n' >"$C/projects/other/goals/x.md"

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
# Claude gets its message on stdin: log it as the last argument, where Codex has it.
case "$agent \$*" in
  claude*stream-json*) IFS= read -r line
    argv="\$(jq -c --argjson l "\$line" '. + [\$l.message.content]' <<<"\$argv")" ;;
esac
jq -nc --arg name "$agent" --arg cwd "\$(pwd -P)" --arg mode "\${ACC_MODE-__unset__}" \\
  --arg goal "\${ACC_GOAL-__unset__}" --arg chat "\${ACC_CHAT-__unset__}" --arg agent "\${ACC_AGENT-__unset__}" \\
  --arg path0 "\${PATH%%:*}" --argjson argv "\$argv" \\
  '{name: \$name, argv: \$argv, cwd: \$cwd, mode: \$mode, goal: \$goal, chat: \$chat, agent: \$agent, path0: \$path0}' >>"\$STUB_LOG"
case "$agent \$*" in
  claude*) fixture="$FIX/claude-turn.jsonl" ;;
  *" resume "*) fixture="$FIX/codex-resume.jsonl" ;;
  *) fixture="$FIX/codex-turn.jsonl" ;;
esac
[ -n "\${STUB_FIXTURE-}" ] && fixture="\$STUB_FIXTURE"
if [ -n "\${STUB_SLEEP-}" ]; then
  sleep "\$STUB_SLEEP" </dev/null >/dev/null 2>&1 &
  wait \$!
fi
# STUB_NOW: take messages from stdin during the turn, as Claude does. "step": each message
# before the result. "late": one after the first result. "lost": two results, no receipt.
# "back" and "kept": the runner takes the message back, before and after the agent read it.
# "backlate": as "back", after the first result.
if [ -n "\${STUB_NOW-}" ]; then
  say() { echo '{"type":"assistant","message":{"content":[{"type":"text","text":"'"\$1"'"}]}}'; }
  result() { echo '{"type":"result","is_error":false,"usage":{"input_tokens":1,"output_tokens":2}}'; }
  cancelled() { jq -c --argjson ok "\$2" '{type: "control_response", response: {subtype: "success", request_id, response: {cancelled: \$ok}}}' <<<"\$1"; }
  receipt() { jq -c '. + {isReplay: true}' <<<"\$1"; }
  IFS= read -r l
  case "\$STUB_NOW" in
    step) receipt "\$l"; say both; result ;;
    late) say first; result; receipt "\$l"; say second; result ;;
    lost) result; result ;;
    back) IFS= read -r b; cancelled "\$b" true; say alone; result ;;
    kept) IFS= read -r b; cancelled "\$b" false; receipt "\$l"; say both; result ;;
    backlate) result; IFS= read -r b; cancelled "\$b" true ;;
  esac
  cat >/dev/null
  exit 0
fi
# STUB_HOOK: run the session hook as Codex does after a tool call, once a message waits:
# for a subagent, for another session, and for the turn's own session.
if [ -n "\${STUB_HOOK-}" ] && [ ! -e "$TMP/hook.out" ]; then
  head -1 "\$fixture"
  for _ in \$(seq 1 100); do grep -q '"now":true' "$C/.state/dispatch/\$ACC_DISPATCH/queue.jsonl" 2>/dev/null && break; sleep 0.1; done
  sid="\$(head -1 "\$fixture" | jq -r .thread_id)"
  hook() { jq -nc --arg s "\$1" --arg c "\$PWD" --argjson more "\$2" '{session_id: \$s, cwd: \$c, hook_event_name: "PostToolUse"} + \$more' | "$C/bin/adapters/codex-session.sh"; }
  { hook "\$sid" '{"agent_id":"sub"}'; hook other '{}'; echo ---; hook "\$sid" '{}'; echo ---; hook "\$sid" '{}'; } >"$TMP/hook.out"
  sed 1d "\$fixture"
  exit 0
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
unset ACC_CHAT ACC_AGENT ACC_GOAL

DEMO="$(cd "$C/projects/demo" && pwd -P)"
CD="$C/.state/sessions"
DD="$C/.state/dispatch"
# What a harness without a question tool gets before the line about secrets.
ASK_HELP='To ask the user a question with choices, run `acc ask "<question>" --choice "<label>: <description>" --choice ...` and end your turn. '
SECRETS='Answers to your questions are stored on disk: never ask for a password, a token, or another secret.'
ATTACH_HELP='When this session starts work on a goal, attach it with `acc session attach <goal>`. A session has one goal: attaching a goal detaches the current one. Detach a finished one with `acc session detach <goal>`. For new work, create the goal with `goal-new <goal>`, and its worktree with `wt-new <repo> <goal>` when you start to edit code, then attach the goal.'
# TO: the harness, claude by default.
chat_prompt() {
  printf 'You work in the control-center project demo, in %s.\nGoal:\n' "$C/projects/demo"
  for t in "$@"; do printf -- '- demo/%s: read %s first.\n' "$t" "$C/projects/demo/goals/$t.md"; done
  printf '%s\n' "$ATTACH_HELP"
  [ "${TO-claude}" != codex ] || printf '%s' "$ASK_HELP"
  printf '%s' "$SECRETS"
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
run session new demo --goal t1
chat="$out"
check "chat new exits 0 and prints an id" '[ $rc = 0 ] && [[ "$chat" =~ ^[0-9a-f-]{36}$ ]]'
check "chat new writes the chat meta" '[ -f "$CD/$chat/meta.json" ]'
check "chat new: project, default title, one attach by user" \
  '[ "$(jq -c "[.project, .title, [.events[] | [.type, .goal, .by]]]" "$CD/$chat/meta.json")" = "[\"demo\",\"New session\",[[\"attach\",\"demo/t1\",\"user\"]]]" ]'

before="$(nchats)"
run session new demo --goal other/x
check "chat new with a goal of another project exits 2 with one line" '[ $rc = 2 ] && one_err'
check "chat new with a goal of another project writes nothing" '[ "$(nchats)" = "$before" ]'
run session new demo --goal nope
check "chat new with a goal without a goal file exits 2" '[ $rc = 2 ] && one_err && [ "$(nchats)" = "$before" ]'
run session new nope
check "chat new in an unknown project exits 2" '[ $rc = 2 ] && one_err && [ "$(nchats)" = "$before" ]'
run session new demo --goal demo/t2 --goal t3
check "chat new with two goals exits 2 and writes nothing" '[ $rc = 2 ] && one_err && [ "$(nchats)" = "$before" ]'
run session new demo --goal demo/t2 --title "Second chat"
two="$out"
check "chat new takes a goal and a title" \
  '[ $rc = 0 ] && [ "$(jq -c "[.title, [.events[].goal]]" "$CD/$two/meta.json")" = "[\"Second chat\",[\"demo/t2\"]]" ]'
check "chat new without a title: automatic titles, none yet" \
  '[ "$(jq -c "[.title_source, .auto_title]" "$CD/$chat/meta.json")" = "[\"auto\",null]" ]'
check "chat new with a title: the title is the user's" '[ "$(jq -r .title_source "$CD/$two/meta.json")" = user ]'

# --- chat send: the first Claude session -------------------------------------------------
reset
run session send "$chat" --agent claude --wait -- $'Fix the login page\nand the tests'
cl="$out"
check "chat send exits 0 and prints a dispatch id" '[ $rc = 0 ] && [[ "$cl" =~ ^[0-9a-f-]{36}$ ]] && [ -d "$DD/$cl" ]'
check "the dispatch names the chat and has no goal" \
  '[ "$(jq -c "[.chat_id, .agent, has(\"goal\")]" "$DD/$cl/meta.json")" = "[\"$chat\",\"claude\",false]" ]'
check "the dispatch cwd is the project folder" '[ "$(jq -r .cwd "$DD/$cl/meta.json")" = "$C/projects/demo" ]'
check "the stub runs in projects/demo" '[ "$(jq -r .cwd "$STUB_LOG")" = "$DEMO" ]'
check "env: ACC_MODE, ACC_CHAT, ACC_AGENT" '[ "$(jq -r "[.mode, .chat, .agent] | join(\",\")" "$STUB_LOG")" = "dispatched,$chat,claude" ]'
check "env: PATH starts with the center's bin, so acc and wt-new run" '[ "$(jq -r .path0 "$STUB_LOG")" = "$C/bin" ]'
check "env: ACC_GOAL is the one attached goal" '[ "$(jq -r .goal "$STUB_LOG")" = demo/t1 ]'
want="$(chat_prompt t1)"$'\n\nFix the login page\nand the tests'
check "the first prompt is the chat prompt, then the message" '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "$want" ]'
check "the title becomes the first message line" '[ "$(jq -r .title "$CD/$chat/meta.json")" = "Fix the login page" ]'

# --- chat send: a second harness in the same chat --------------------------------------
reset
run session send "$chat" --agent codex --wait -- two
cx="$out"
check "a codex send creates a second dispatch in the chat" \
  '[ $rc = 0 ] && [ "$cx" != "$cl" ] && [ "$(jq -r .chat_id "$DD/$cx/meta.json")" = "$chat" ]'
check "the codex note lists the Claude session" \
  'grep -qxF -- "- Claude $cl: 1 new turn since your last message. Log: $DD/$cl/turns.jsonl" <<<"$(last_user "$cx" note)"'
check "the codex first prompt is the chat prompt, the note, then the message" \
  '[ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "$(TO=codex chat_prompt t1)"$'"'"'\n\n'"'"'"$(last_user "$cx" note)"$'"'"'\n\ntwo'"'"' ]'
check "the title stays after the second message" '[ "$(jq -r .title "$CD/$chat/meta.json")" = "Fix the login page" ]'

reset
run session send "$chat" --agent claude --wait -- three
check "a second claude send reuses the Claude dispatch and resumes it" \
  '[ $rc = 0 ] && [ "$out" = "$cl" ] && [ "$(jq -c ".argv[1:3]" "$STUB_LOG")" = "[\"--resume\",\"$cl\"]" ]'
check "a later turn does not repeat the goals that the first prompt listed" \
  '! grep -qF "Goal changes since your last message:" <<<"$(last_user "$cl" note)"'
# A message "-" is read from stdin: the status page sends text that way (acc.ts argText).
long="$(printf 'show/hide "q" %.0s' $(seq 1 150))"
"$ACC" chat send "$chat" --agent claude --wait -- - <<<"$long" >"$TMP/out" 2>"$TMP/err"; rc=$?
check "chat send -- - reads the message from stdin" '[ $rc = 0 ] && [ "$(last_user "$cl" text)" = "$long" ]'
"$ACC" chat send "$chat" --agent claude -- - </dev/null >"$TMP/out" 2>"$TMP/err"; rc=$?
check "chat send -- - with empty stdin exits 2" '[ $rc = 2 ] && one_err'
check "the chat still has two dispatches" '[ "$(grep -l "\"chat_id\": \"$chat\"" "$DD"/*/meta.json | wc -l | tr -d " ")" = 2 ]'

# --- attach and detach ----------------------------------------------------------------------
run session attach t2
check "attach without a chat and without ACC_CHAT exits 2" '[ $rc = 2 ] && one_err'
ACC_CHAT="$chat" ACC_AGENT=claude run session attach t2
check "attach with ACC_CHAT exits 0" '[ $rc = 0 ]'
check "the attach detaches the current goal, and both events record by claude" \
  '[ "$(jq -c "[.events[-2:][] | [.type, .goal, .by]]" "$CD/$chat/meta.json")" = "[[\"detach\",\"demo/t1\",\"claude\"],[\"attach\",\"demo/t2\",\"claude\"]]" ]'
n="$(jq ".events | length" "$CD/$chat/meta.json")"
ACC_CHAT="$chat" run session attach demo/t2
check "attach of an attached goal exits 0 and changes nothing" '[ $rc = 0 ] && [ "$(jq ".events | length" "$CD/$chat/meta.json")" = "$n" ]'
run session attach "$chat" other/x
check "attach of another project's goal exits 2" '[ $rc = 2 ] && one_err && [ "$(jq ".events | length" "$CD/$chat/meta.json")" = "$n" ]'
run session attach "$chat" nope
check "attach of a goal without a goal file exits 2" '[ $rc = 2 ] && one_err'

reset
run session send "$chat" --agent codex --wait -- four
note="$(last_user "$cx" note)"
check "the next Codex note has the attach line" \
  'grep -qxF -- "- Claude attached demo/t2. Goal file: $C/projects/demo/goals/t2.md" <<<"$note"'
check "the next Codex note has the detach line of the replaced goal" 'grep -qxF -- "- Claude detached demo/t1." <<<"$note"'
check "env: ACC_GOAL is the new goal" '[ "$(jq -r .goal "$STUB_LOG")" = demo/t2 ]'
check "env: ACC_AGENT is codex" '[ "$(jq -r .agent "$STUB_LOG")" = codex ]'

run session detach "$chat" demo/t2
check "detach exits 0 and records by user" \
  '[ $rc = 0 ] && [ "$(jq -c "[.events[-1] | .type, .goal, .by]" "$CD/$chat/meta.json")" = "[\"detach\",\"demo/t2\",\"user\"]" ]'
n="$(jq ".events | length" "$CD/$chat/meta.json")"
run session detach "$chat" t2
check "detach of a detached goal exits 0 and changes nothing" '[ $rc = 0 ] && [ "$(jq ".events | length" "$CD/$chat/meta.json")" = "$n" ]'
reset
run session send "$chat" --agent codex --wait -- five
check "env: ACC_GOAL is unset without a goal" '[ "$(jq -r .goal "$STUB_LOG")" = __unset__ ]'
check "the next Codex note has the detach line" 'grep -qxF -- "- You detached demo/t2." <<<"$(last_user "$cx" note)"'

# --- attaching a paused goal makes it active --------------------------------------------------
for t in p1 p2 p3; do printf -- '---\nstatus: paused\nupdated: 2026-01-01\n---\nBody\n' >"$C/projects/demo/goals/$t.md"; done
printf -- '---\nstatus: done\n---\nBody\n' >"$C/projects/demo/goals/d1.md"
status_of() { sed -n 's/^status: *//p' "$C/projects/demo/goals/$1.md"; }
run session attach "$chat" p1
check "attach of a paused goal sets it active" '[ $rc = 0 ] && [ "$(status_of p1)" = active ]'
check "attach of a paused goal updates its date" 'grep -qx "updated: $(date +%F)" "$C/projects/demo/goals/p1.md"'
run session new demo --goal p2
check "chat new with a paused goal sets it active" '[ $rc = 0 ] && [ "$(status_of p2)" = active ]'
run session rm "$out"
run session attach "$chat" d1
check "attach of a done goal leaves its status" '[ $rc = 0 ] && [ "$(status_of d1)" = done ]'
sum="$(cksum <"$C/projects/demo/goals/t1.md")"
run session attach "$chat" t3
check "attach of an active goal leaves its goal file unchanged" '[ $rc = 0 ] && [ "$(cksum <"$C/projects/demo/goals/t1.md")" = "$sum" ]'
run session attach "$chat" p3
run session detach "$chat" p3
printf -- '---\nstatus: paused\n---\nBody\n' >"$C/projects/demo/goals/p3.md"
run session attach "$chat" p3
check "re-attach after a detach sets a paused goal active again" '[ "$(status_of p3)" = active ]'
printf -- '---\nstatus: paused\n---\nBody\n' >"$C/projects/demo/goals/p3.md"
run session attach "$chat" p3
check "attach of an already attached goal changes nothing" '[ $rc = 0 ] && [ "$(status_of p3)" = paused ]'
for t in p1 d1 t3 p3; do run session detach "$chat" "$t"; done
run session attach "$chat" t1

# --- rename and ls --------------------------------------------------------------------------
jq '.auto_title = "Automatic login title"' "$CD/$chat/meta.json" >"$TMP/meta" && mv "$TMP/meta" "$CD/$chat/meta.json"
run session ls
check "ls shows the automatic title before a rename" '[ $rc = 0 ] && grep -q "$chat.*Automatic login title" <<<"$out"'
run session rename "$chat" "Login work"
check "rename exits 0 and sets the title" '[ $rc = 0 ] && [ "$(jq -r .title "$CD/$chat/meta.json")" = "Login work" ]'
check "rename makes the title the user's and keeps the automatic one" \
  '[ "$(jq -c "[.title_source, .auto_title]" "$CD/$chat/meta.json")" = "[\"user\",\"Automatic login title\"]" ]'
run session rename "$chat" --auto
check "rename --auto goes back to the automatic title" \
  '[ $rc = 0 ] && [ "$(jq -c "[.title_source, .title]" "$CD/$chat/meta.json")" = "[\"auto\",\"Login work\"]" ]'
run session rename "$chat" "Other" --auto
check "rename with a title and --auto exits 2" '[ $rc = 2 ] && one_err && [ "$(jq -r .title_source "$CD/$chat/meta.json")" = auto ]'
run session rename "$chat" -- --auto
check "rename -- --auto takes --auto as the title" \
  '[ $rc = 0 ] && [ "$(jq -c "[.title_source, .title]" "$CD/$chat/meta.json")" = "[\"user\",\"--auto\"]" ]'
run session rename "$chat" "Login work"
run session archive "$chat"
check "archive exits 0 and sets archived_at" '[ $rc = 0 ] && [ "$(jq -r ".archived_at | type" "$CD/$chat/meta.json")" = string ]'
at="$(jq -r .archived_at "$CD/$chat/meta.json")"
run session archive "$chat"
check "archive of an archived chat exits 0 and stays archived" '[ $rc = 0 ] && ! [ "$(jq -r .archived_at "$CD/$chat/meta.json")" \< "$at" ]'
run session unarchive "$chat"
check "unarchive removes archived_at" '[ $rc = 0 ] && [ "$(jq -r "has(\"archived_at\")" "$CD/$chat/meta.json")" = false ]'
run session archive nope "$chat" "$two"
check "archive takes many chats; an unknown one exits 2 and does not stop the others" \
  '[ $rc = 2 ] && one_err && [ "$(jq -r "has(\"archived_at\")" "$CD/$chat/meta.json" "$CD/$two/meta.json" | sort -u)" = true ]'
run session unarchive "$chat" "$two"
run session archive 00000000-0000-0000-0000-000000000000
check "archive of a missing chat exits 2" '[ $rc = 2 ] && one_err'
iso_in() { jq -nr "now + $1 | floor | todate"; }
run session snooze --until "$(iso_in 3600)" "$chat"
check "snooze exits 0 and sets snoozed_until and snoozed_at" \
  '[ $rc = 0 ] && [ "$(jq -c "[.snoozed_until, .snoozed_at | type]" "$CD/$chat/meta.json")" = "[\"string\",\"string\"]" ]'
sum="$(cksum <"$CD/$chat/meta.json")"
run session snooze --until "$(iso_in -3600)" "$chat"
check "snooze until a past time exits non-zero and leaves the meta" '[ $rc != 0 ] && one_err && [ "$(cksum <"$CD/$chat/meta.json")" = "$sum" ]'
run session snooze --until junk "$chat"
check "snooze until junk exits non-zero" '[ $rc != 0 ] && one_err'
run session unsnooze "$chat"
check "unsnooze removes snoozed_until and snoozed_at" \
  '[ $rc = 0 ] && [ "$(jq -c "[has(\"snoozed_until\"), has(\"snoozed_at\")]" "$CD/$chat/meta.json")" = "[false,false]" ]'
run session archive "$chat"
reset
run session send "$chat" --agent codex --wait -- six
check "a message brings an archived chat back" '[ $rc = 0 ] && [ "$(jq -r "has(\"archived_at\")" "$CD/$chat/meta.json")" = false ]'
run session ls demo --json
check "ls demo --json lists both demo chats" '[ $rc = 0 ] && [ "$(jq -c "map(.id) | sort" <<<"$out")" = "$(jq -nc --arg a "$chat" --arg b "$two" "[\$a, \$b] | sort")" ]'
check "ls --json gives the attached goals" '[ "$(jq -c ".[] | select(.id == \"$chat\") | .goals" <<<"$out")" = "[\"demo/t1\"]" ]'
run session ls other --json
check "ls of another project lists no chat" '[ $rc = 0 ] && [ "$out" = "[]" ]'
run session ls
run chat ls
check "acc chat is the old name of acc session" '[ $rc = 0 ] && grep -q "$chat.*Login work" <<<"$out"'
run session archive "$two"
run session ls
check "ls leaves out an archived session" '[ $rc = 0 ] && ! grep -q "$two" <<<"$out"'
run session ls --all
check "ls --all marks it archived" '[ $rc = 0 ] && grep -q "^archived .*$two" <<<"$out"'
run session unarchive "$two"
run session ls
check "ls prints one line per chat with its title" '[ $rc = 0 ] && grep -q "$chat.*Login work" <<<"$out" && [ "$(wc -l <<<"$out" | tr -d " ")" = 2 ]'

# --- title rules ------------------------------------------------------------------------------
run session new demo
blank="$out"
check "chat new without goals has no events" '[ $rc = 0 ] && [ "$(jq -c .events "$CD/$blank/meta.json")" = "[]" ]'
long="$(printf 'a%.0s' $(seq 1 100))"
run session send "$blank" --agent claude -- "$long"
check "the title is cut to 80 characters" '[ $rc = 0 ] && [ "$(jq -r ".title | length" "$CD/$blank/meta.json")" = 80 ]'
"$ACC" dispatch --wait-idle "$out" >/dev/null 2>&1
check "a chat without goals says so in the first prompt" 'grep -qF "No goal is attached yet." <<<"$(jq -r ".argv[-1]" "$STUB_LOG")"'

# --- busy and errors ------------------------------------------------------------------------
reset
STUB_SLEEP=3 run session send "$two" --agent claude -- one
busy="$out"
run session send "$two" --agent claude --queue -- again
check "a send with --queue while the turn runs is queued" \
  '[ $rc = 0 ] && grep -qE "^queued [0-9a-f-]{36}$" <<<"$out" && [ "$(wc -l <"$DD/$busy/queue.jsonl" | tr -d " ")" = 1 ]'
run session send "$two" --agent claude --queue --model opus -- third
check "a second send joins the queue" '[ $rc = 0 ] && [ "$(wc -l <"$DD/$busy/queue.jsonl" | tr -d " ")" = 2 ]'
"$ACC" dispatch --wait-idle "$busy" >/dev/null 2>&1
check "the queued messages run as one next turn, with the newest model" \
  '[ "$(jq -sc "[.[] | select(.type == \"user\") | [.text, .model]]" "$DD/$busy/turns.jsonl")" = "[[\"one\",null],[\"again\\n\\nthird\",\"opus\"]]" ]'
check "the queue is empty after it ran" '[ ! -e "$DD/$busy/queue.jsonl" ] && [ ! -e "$DD/$busy/turn.lock" ]'
check "env: ACC_GOAL is the goal of the chat" '[ "$(tail -1 "$STUB_LOG" | jq -r .goal)" = demo/t2 ]'
STUB_SLEEP=3 run session send "$two" --agent claude -- four
run session send "$two" --agent claude --queue -- five
run dispatch --stop "$busy"
check "stop drops the queued messages" '[ $rc = 0 ] && [ ! -e "$DD/$busy/queue.jsonl" ]'
"$ACC" dispatch --wait-idle "$busy" >/dev/null 2>&1
check "a stopped turn runs no queued message" '! grep -q "\"five\"" "$DD/$busy/turns.jsonl"'
# A login failure would fail every queued message too, so they wait for the next turn that has a login.
STUB_SLEEP=2 STUB_FIXTURE="$FIX/claude-signed-out.jsonl" run session send "$two" --agent claude -- six
run session send "$two" --agent claude --queue -- seven
"$ACC" dispatch --wait-idle "$busy" >/dev/null 2>&1
check "a turn that fails on login keeps the queued messages" \
  '[ "$(last_user "$busy" text)" = six ] && [ "$(wc -l <"$DD/$busy/queue.jsonl" | tr -d " ")" = 1 ] && [ ! -e "$DD/$busy/turn.lock" ]'
run session send "$two" --agent claude -- six
"$ACC" dispatch --wait-idle "$busy" >/dev/null 2>&1
check "the kept messages run after the next turn" '[ "$(last_user "$busy" text)" = seven ] && [ ! -e "$DD/$busy/queue.jsonl" ]'

# --- a message during the turn ----------------------------------------------------------------
# The items of the newest turn: the type of each, with the text of the messages during it.
turn_items() { jq -sc '. as $a | ([range(length) | select($a[.].type == "user" and ($a[.].during | not))] | last) as $n
  | [.[$n:][] | if .during then "during:" + .text elif .type == "agent" then .text else .type end]' "$DD/$busy/turns.jsonl"; }
STUB_NOW=step run session send "$two" --agent claude --model opus -- eight
run session send "$two" --agent claude -- nine
check "a send while the turn runs gives the message to the running turn" '[ $rc = 0 ] && grep -qE "^queued [0-9a-f-]{36}$" <<<"$out"'
"$ACC" dispatch --wait-idle "$busy" --timeout 20 >/dev/null 2>&1
check "the agent gets the message during the turn, and no turn follows" \
  '[ "$(turn_items)" = "[\"user\",\"during:nine\",\"both\",\"turn_end\"]" ] && [ ! -e "$DD/$busy/queue.jsonl" ]'
check "the message has the model of the turn" '[ "$(jq -r "select(.during) | .model" "$DD/$busy/turns.jsonl")" = opus ]'
STUB_NOW=late run session send "$two" --agent claude -- ten
run session send "$two" --agent claude -- eleven
"$ACC" dispatch --wait-idle "$busy" --timeout 20 >/dev/null 2>&1
check "a message after the last step gets its answer in the same turn" \
  '[ "$(turn_items)" = "[\"user\",\"first\",\"during:eleven\",\"second\",\"turn_end\"]" ] && [ ! -e "$DD/$busy/queue.jsonl" ]'
check "the turn counts the tokens of both answers" '[ "$(tail -1 "$DD/$busy/turns.jsonl" | jq -c "[.tokens.input, .tokens.output]")" = "[2,4]" ]'
STUB_NOW=lost run session send "$two" --agent claude -- twelve
# The next turn has the same stub, and gets no message: Stop ends it.
run session send "$two" --agent claude -- thirteen
for _ in $(seq 1 100); do [ "$(last_user "$busy" text)" = thirteen ] && break; sleep 0.1; done
check "a message that the agent never got runs as the next turn" '[ "$(turn_items)" = "[\"user\"]" ] && [ "$(last_user "$busy" text)" = thirteen ]'
run dispatch --stop "$busy"
"$ACC" dispatch --wait-idle "$busy" --timeout 20 >/dev/null 2>&1
# Queue instead: sends $2 during a turn of the stub mode $1, and takes it back once the harness has it.
take_back() {
  STUB_NOW="$1" run session send "$two" --agent claude --model opus -- start
  run session send "$two" --agent claude -- "$2"
  for _ in $(seq 1 100); do grep -q '"sent":true' "$DD/$busy/queue.jsonl" 2>/dev/null && break; sleep 0.1; done
  back="$(node --input-type=module -e 'const [file, root, id] = process.argv.slice(1);
    const m = await import(file); console.log(await m.takeBack(root, id, m.readQueue(root, id)[0]?.qid ?? ""))' \
    "$C/dashboard/server/dispatch.ts" "$C" "$busy")"
}
take_back back fourteen
for _ in $(seq 1 100); do [ "$(last_user "$busy" text)" = fourteen ] && break; sleep 0.1; done
check "a message taken back runs as the next turn" \
  '[ "$back" = true ] && ! jq -e "select(.during and .text == \"fourteen\")" "$DD/$busy/turns.jsonl" >/dev/null && [ "$(last_user "$busy" text)" = fourteen ]'
run dispatch --stop "$busy"; "$ACC" dispatch --wait-idle "$busy" --timeout 20 >/dev/null 2>&1
take_back kept fifteen
"$ACC" dispatch --wait-idle "$busy" --timeout 20 >/dev/null 2>&1
check "a message that the agent already read stays in the turn" \
  '[ "$back" = false ] && [ "$(turn_items)" = "[\"user\",\"during:fifteen\",\"both\",\"turn_end\"]" ] && [ ! -e "$DD/$busy/queue.jsonl" ]'
take_back backlate sixteen
for _ in $(seq 1 100); do [ "$(last_user "$busy" text)" = sixteen ] && break; sleep 0.1; done
check "a message taken back after the last answer lets the turn end" '[ "$back" = true ] && [ "$(last_user "$busy" text)" = sixteen ]'
run dispatch --stop "$busy"; "$ACC" dispatch --wait-idle "$busy" --timeout 20 >/dev/null 2>&1
STUB_SLEEP=2 run session send "$two" --agent claude --model opus -- seventeen
run session send "$two" --agent claude --model haiku -- eighteen
"$ACC" dispatch --wait-idle "$busy" --timeout 20 >/dev/null 2>&1
check "a message for another model waits for the next turn" \
  '[ "$(last_user "$busy" text)" = eighteen ] && [ "$(last_user "$busy" model)" = haiku ]'

# Codex gets the message from its session hook.
STUB_HOOK=1 run session send "$two" --agent codex -- nineteen
own="$out"
run session send "$two" --agent codex --model other -- twenty
run session send "$two" --agent codex -- "twenty-one"
"$ACC" dispatch --wait-idle "$own" --timeout 30 >/dev/null 2>&1
check "the Codex hook gives the message to the turn's own session only, one time" \
  '[ "$(jq -Rsc "split(\"---\n\") | map(. != \"\")" "$TMP/hook.out")" = "[false,true,false]" ]'
check "the hook output has the message" \
  '[[ "$(sed -n 2p "$TMP/hook.out" | jq -r "select(.hookSpecificOutput.hookEventName == \"PostToolUse\") | .hookSpecificOutput.additionalContext")" == *$'"'"'\n\ntwenty-one'"'"' ]]'
check "the log has the message in the turn, and the one for another model as the next turn" \
  '[ "$(jq -sc "[.[] | select(.type == \"user\") | [.text, .during == true]]" "$DD/$own/turns.jsonl")" = "[[\"nineteen\",false],[\"twenty-one\",true],[\"twenty\",false]]" ] && [ ! -e "$DD/$own/queue.jsonl" ]'

before="$(ndisp)"
run session send "$two" --agent nope -- hi
check "an unknown agent exits 2 and creates no dispatch" '[ $rc = 2 ] && one_err && grep -q "unknown agent" "$TMP/err" && [ "$(ndisp)" = "$before" ]'
run session send 00000000-0000-0000-0000-000000000000 --agent claude -- hi
check "an unknown chat exits 2" '[ $rc = 2 ] && one_err'
run session send "$two" --agent claude
check "send without a message exits 2 with usage" '[ $rc = 2 ] && one_err && grep -q "^usage: acc session" "$TMP/err"'
run session frob
check "an unknown subcommand exits 2 with usage" '[ $rc = 2 ] && one_err && grep -q "^usage: acc session" "$TMP/err"'

# --- acc dispatch makes a one-goal chat -------------------------------------------------------
reset
run dispatch demo/t3 --wait hi
d="$out"
dchat="$(jq -r .chat_id "$DD/$d/meta.json")"
check "acc dispatch creates a one-goal chat" \
  '[ $rc = 0 ] && [ "$(jq -c "[.project, [.events[].goal]]" "$CD/$dchat/meta.json")" = "[\"demo\",[\"demo/t3\"]]" ]'
check "acc dispatch runs in the project folder" '[ "$(jq -r .cwd "$STUB_LOG")" = "$DEMO" ]'
check "acc dispatch with a message: the title is its first line" '[ "$(jq -r .title "$CD/$dchat/meta.json")" = hi ]'
run dispatch demo/t2 --wait
check "acc dispatch with no message: the title is the goal slug" \
  '[ $rc = 0 ] && [ "$(jq -r .title "$CD/$(jq -r .chat_id "$DD/$out/meta.json")/meta.json")" = t2 ]'

# --- migration ----------------------------------------------------------------------------------
old=11111111-1111-1111-1111-111111111111
mkdir -p "$DD/$old"
jq -n --arg id "$old" --arg cwd "$C/projects/demo" \
  '{dispatch_id: $id, agent: "claude", model: null, goal: "demo/t1", cwd: $cwd, session_id: $id, created_at: "2026-01-01T00:00:00Z"}' \
  >"$DD/$old/meta.json"
run session ls --json
check "acc session migrates an old dispatch into a one-goal chat" \
  '[ "$(jq -r .chat_id "$DD/$old/meta.json")" != null ] && [ "$(jq -c "[.[] | select(.id == \"$(jq -r .chat_id "$DD/$old/meta.json")\") | .goals]" <<<"$out")" = "[[\"demo/t1\"]]" ]'
reset
run dispatch --id "$old" --wait -- go
check "a migrated dispatch keeps its first prompt: the goal prompt" \
  '[ $rc = 0 ] && [ "$(jq -r ".argv[-1]" "$STUB_LOG")" = "Continue the control-center goal demo/t1. Read $C/projects/demo/goals/t1.md first, then work from its Next steps."$'"'"'\n\ngo'"'"' ]'


# --- chat rm ----------------------------------------------------------------------------------
run session new demo --goal t1
gone="$out"
reset
STUB_SLEEP=3 run session send "$gone" --agent claude -- one
gd="$out"
run session rm "$gone"
check "rm while a turn runs exits 2 with one line" \
  '[ $rc = 2 ] && [ "$(cat "$TMP/err")" = "acc: a turn is running in this session; stop it first" ]'
check "rm while a turn runs keeps the chat and its dispatch" '[ -d "$CD/$gone" ] && [ -d "$DD/$gd" ]'
"$ACC" dispatch --wait-idle "$gd" >/dev/null 2>&1
run session send "$gone" --agent codex --wait -- two
gx="$out"
# The hook's records of both sessions, as an ended Claude and Codex session would leave them.
gsids="$(jq -nc --arg a "$(jq -r .session_id "$DD/$gd/meta.json")" --arg b "$(jq -r .session_id "$DD/$gx/meta.json")" '[$a, $b] | sort')"
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
for sid in $(jq -r '.[]' <<<"$gsids"); do
  printf '{"version":1,"session_id":"%s","agent":"claude","mode":"dispatched","goal":null,"state":"ended","cwd":"%s","last_activity":"%s","started_at":"%s","ended_at":"%s","pid":null}\n' \
    "$sid" "$C/projects/demo" "$now" "$now" "$now" >"$C/.state/harness-sessions/$sid.json"
done
# Rows of these sessions that belong to this chat or to no dispatch. (Every Codex
# dispatch here has the fixture's thread id, so the first chat's Codex row shares it.)
snap_sids() { "$ACC" status --json --no-network | jq -c --argjson want "$gsids" --arg chat "$gone" \
  '[.harness_sessions[] | select((.id as $i | $want | index($i)) and (.dispatch == null or .dispatch.chat_id == $chat)) | .id] | unique'; }
check "before rm the snapshot lists both sessions" '[ "$(snap_sids)" = "$gsids" ]'
run session rm "$gone"
check "rm exits 0" '[ $rc = 0 ]'
check "rm deletes the chat and all its dispatches" '[ ! -e "$CD/$gone" ] && [ ! -e "$DD/$gd" ] && [ ! -e "$DD/$gx" ]'
check "rm deletes the session records of its dispatches" '[ ! -e "$C/.state/harness-sessions/$gd.json" ] && [ -z "$(ls "$C/.state/harness-sessions" | grep -F -f <(jq -r ".[]" <<<"$gsids"))" ]'
check "after rm the snapshot lists neither session" '[ "$(snap_sids)" = "[]" ]'
run session rm "$gone"
check "rm of an unknown chat exits 2" '[ $rc = 2 ] && one_err'
run session rm
check "rm without a chat exits 2 with usage" '[ $rc = 2 ] && grep -q "^usage: acc session" "$TMP/err"'

# --- prune: old chats without dispatches go ---------------------------------------------------
old_chat() { # <id> <created_at> [events json]
  mkdir -p "$CD/$1"
  jq -n --arg id "$1" --arg at "$2" --argjson ev "${3:-[]}" \
    '{chat_id: $id, project: "demo", title: "Old", created_at: $at, events: $ev}' >"$CD/$1/meta.json"
}
empty_old=22222222-2222-2222-2222-222222222222
old_chat "$empty_old" 2020-01-01T00:00:00Z '[{"type":"attach","goal":"demo/t1","by":"user","at":"2020-01-02T00:00:00Z"}]'
with_disp=33333333-3333-3333-3333-333333333333
old_chat "$with_disp" 2020-01-01T00:00:00Z
wd=44444444-4444-4444-4444-444444444444
mkdir -p "$DD/$wd"
jq -n --arg id "$wd" --arg chat "$with_disp" --arg cwd "$C/projects/demo" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  '{dispatch_id: $id, agent: "claude", model: null, chat_id: $chat, cwd: $cwd, session_id: $id, created_at: $at}' >"$DD/$wd/meta.json"
both_old=55555555-5555-5555-5555-555555555555
old_chat "$both_old" 2020-01-01T00:00:00Z
bd=66666666-6666-6666-6666-666666666666
mkdir -p "$DD/$bd"
jq -n --arg id "$bd" --arg chat "$both_old" --arg cwd "$C/projects/demo" \
  '{dispatch_id: $id, agent: "claude", model: null, chat_id: $chat, cwd: $cwd, session_id: $id, created_at: "2020-01-01T00:00:00Z"}' >"$DD/$bd/meta.json"
touch -t 202001010000 "$DD/$bd/meta.json"
recent_event=77777777-7777-7777-7777-777777777777
old_chat "$recent_event" 2020-01-01T00:00:00Z "[{\"type\":\"attach\",\"goal\":\"demo/t1\",\"by\":\"user\",\"at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}]"
run session new demo
recent_empty="$out"
run session send "$blank" --agent claude --wait -- prune
check "the turn that prunes exits 0" '[ $rc = 0 ]'
check "prune deletes an old chat without dispatches" '[ ! -e "$CD/$empty_old" ]'
check "prune keeps an old chat that still has a dispatch" '[ -d "$CD/$with_disp" ] && [ -d "$DD/$wd" ]'
check "prune deletes an old dispatch and then its empty chat" '[ ! -e "$DD/$bd" ] && [ ! -e "$CD/$both_old" ]'
check "prune keeps an empty chat with a recent event" '[ -d "$CD/$recent_event" ]'
check "prune keeps a recent empty chat" '[ -d "$CD/$recent_empty" ]'


# --- a send that races a delete ----------------------------------------------------------------
run session new demo
racing="$out"
touch "$CD/$racing/chat.guard"   # held: the send waits for it
"$ACC" chat send "$racing" --agent claude -- hi >"$TMP/race.out" 2>"$TMP/race.err" &
race=$!
sleep 1
rm -rf "$CD/$racing"
wait "$race"; rc=$?
check "a send to a chat deleted while it waits exits 2 with the no-chat line" \
  '[ $rc = 2 ] && [ "$(cat "$TMP/race.err")" = "acc: no session $racing" ]'

# --- terminal sessions: adopt a session, and no send while a terminal holds it ----------------
tsid="33333333-3333-4333-8333-333333333333"
cat >"$TMP/transcript.jsonl" <<'JSONL'
{"type":"user","timestamp":"2026-12-20T10:00:00.100Z","message":{"role":"user","content":"Fix the header"}}
{"type":"assistant","timestamp":"2026-12-20T10:00:05.000Z","message":{"content":[{"type":"text","text":"Done."}]}}
JSONL
# A fake terminal session: a sleep stands in for the agent process. No real agent runs.
sleep 300 </dev/null >/dev/null 2>&1 &
live=$!
started="$(ps -o lstart= -p "$live" | sed 's/[[:space:]]*$//')"
jq -n --arg sid "$tsid" --arg cwd "$C/projects/demo" --argjson pid "$live" --arg st "$started" --arg tp "$TMP/transcript.jsonl" \
  '{version: 1, session_id: $sid, agent: "claude", mode: "interactive", goal: "demo/t1", state: "waiting", cwd: $cwd,
    transcript_path: $tp, title: "Fix the header", pid: $pid, pid_started: $st, ended_at: null}' >"$C/.state/harness-sessions/$tsid.json"
run session adopt "$tsid"
ad="$out"
check "adopt exits 0 and prints a chat id" '[ $rc = 0 ] && [[ "$ad" =~ ^[0-9a-f-]{36}$ ]]'
check "adopt: the chat is in the session's project, titled from it, with its goal" \
  '[ "$(jq -c "[.project, .title, [.events[] | [.type, .goal]]]" "$CD/$ad/meta.json")" = "[\"demo\",\"Fix the header\",[[\"attach\",\"demo/t1\"]]]" ]'
adm="$(grep -l "\"chat_id\": \"$ad\"" "$DD"/*/meta.json)"
check "adopt: one dispatch resumes the session in its folder, with the transcript" \
  '[ "$(jq -c "[.agent, .session_id, .cwd, .transcript_path, (.adopted_at != null)]" "$adm")" = "[\"claude\",\"$tsid\",\"$C/projects/demo\",\"$TMP/transcript.jsonl\",true]" ]'
run session adopt "$tsid"
check "adopt again prints the same chat and makes no new one" '[ $rc = 0 ] && [ "$out" = "$ad" ] && [ "$(grep -l "\"session_id\": \"$tsid\"" "$DD"/*/meta.json | wc -l | tr -d " ")" = 1 ]'
reset
run session send "$ad" --agent claude --wait -- hi
check "send while the terminal holds the session exits 2 and starts no turn" \
  '[ $rc = 2 ] && [ "$(cat "$TMP/err")" = "acc: the session runs in a terminal; stop it there, or take it over on the status page" ] && [ ! -e "$STUB_LOG" ]'
kill "$live"; wait "$live" 2>/dev/null
run session send "$ad" --agent claude --wait -- hi
check "after the terminal exits, send resumes the session in its folder" \
  '[ $rc = 0 ] && [ "$(jq -c "[.argv[1], .argv[2], .cwd]" "$STUB_LOG")" = "[\"--resume\",\"$tsid\",\"$DEMO\"]" ]'
run session adopt nope
check "adopt of an unknown session exits 2 with one line" '[ $rc = 2 ] && one_err'

# --- follow-up session: --follows -------------------------------------------------------
run session new demo --follows "$ad"
fo="$out"
check "new --follows stores the followed session" '[ $rc = 0 ] && [ "$(jq -r .follows "$CD/$fo/meta.json")" = "$ad" ]'
run session send "$fo" --agent claude --wait -- "go on"
fod="$out"
check "the first turn gets the logs of the followed session" \
  'n="$(last_user "$fod" note)" && grep -qxF "This session follows up on the session \"Fix the header\":" <<<"$n" && grep -qF -- ". Log: $TMP/transcript.jsonl" <<<"$n"'
check "the message has no link and no note in it" '[ "$(last_user "$fod" text)" = "go on" ]'
run session send "$fo" --agent claude --wait -- "and more"
check "the next turn does not get them again" '[ "$(last_user "$fod" note)" = null ]'
run session new demo --follows nope
check "new --follows with an unknown session exits 2 with one line" '[ $rc = 2 ] && one_err'

exit $fail
