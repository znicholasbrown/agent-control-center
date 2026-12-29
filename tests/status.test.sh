#!/usr/bin/env bash
# Tests for bin/status (dashboard/server/cli.ts), the session hook, and the
# dashboard server's write actions.
#
# Builds a sandbox center with a local bare remote (no GitHub, so the git
# signals carry every merge decision) and one project whose goal files and
# worktrees cover each classification. Then starts the server on a free
# port and exercises remove-worktree and set-status through HTTP.
# Run: tests/status.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/status-test.$$"
C="$TMP/center"
SERVER_PID=""
cleanup() { [ -n "$SERVER_PID" ] && { kill "$SERVER_PID"; wait "$SERVER_PID"; } 2>/dev/null; [ -n "${KEEP:-}" ] || rm -rf "$TMP"; }
trap cleanup EXIT

"$ROOT/dashboard/ensure-deps.sh" || exit 1   # the page's node modules
mkdir -p "$C/bin/adapters" "$C/projects/demo/goals" "$C/projects/demo/code" "$C/dashboard"
. "$ROOT/tests/no-summarizer.sh"
no_summarizer "$C"
cp -R "$ROOT/dashboard/server" "$C/dashboard/"
ln -s "$ROOT/dashboard/web-src" "$C/dashboard/web-src"
cp "$ROOT/bin/status" "$ROOT/bin/acc" "$C/bin/"
cp "$ROOT/bin/adapters/claude-session.sh" "$ROOT/bin/adapters/session-record.sh" "$C/bin/adapters/"
echo "name=sandbox" >"$C/.control-center"
cat >"$C/projects/demo/PROJECT.md" <<'EOF'
---
name: Demo
slug: demo
status: active
repos:
  - name: repo
    remote: /dev/null   # placeholder; origin is the local bare remote
    default_branch: main
---
EOF

# ---- a remote with main, a release tag, and goal branches -----------------
git init -q --bare -b main "$TMP/remote.git"
git init -q -b main "$TMP/seed"
(cd "$TMP/seed"
 git config user.name t; git config user.email t@t
 echo a >f; printf '.env\nnode_modules/\n' >.gitignore; git add f .gitignore; git commit -qm A
 git push -q "$TMP/remote.git" main
 git checkout -q -b merged-b; echo m >m; git add m; git commit -qm "merged work"
 git push -q "$TMP/remote.git" merged-b
 git checkout -q main; git merge -q --no-ff merged-b -m "Merge merged-b"
 git -c tag.gpgSign=false tag -a -m v1.0.0 v1.0.0; git push -q "$TMP/remote.git" main v1.0.0
 echo b >>f; git commit -qam "after release"; git push -q "$TMP/remote.git" main
 git checkout -q -b pushed-b; echo p >p; git add p; git commit -qm "pushed work"
 git push -q "$TMP/remote.git" pushed-b)
MAIN="$C/projects/demo/code/repo/main"
git clone -q "$TMP/remote.git" "$MAIN"
git -C "$MAIN" config user.name t; git -C "$MAIN" config user.email t@t
wt() { git -C "$MAIN" worktree add -q "$C/projects/demo/code/repo/$1" "${@:2}" 2>/dev/null; }
wt merged-goal -b merged-b --track origin/merged-b
wt pushed-goal -b pushed-b --track origin/pushed-b
wt local-goal -b local-b origin/main
(cd "$C/projects/demo/code/repo/local-goal" && echo l >l && git add l && git commit -qm "local work")
wt dirty-goal -b dirty-b origin/main
echo x >>"$C/projects/demo/code/repo/dirty-goal/f"
wt done-goal -b done-b --track origin/merged-b
wt orphan -b orphan-b origin/main
# one goal with two worktrees
wt multi-a -b multi-a origin/main
wt multi-b -b multi-b origin/main
# a non-ASCII file name that trunk does not have: must not read as merged
wt quoted-goal -b quoted-b origin/main
(cd "$C/projects/demo/code/repo/quoted-goal" && echo q >"café.txt" && git add . && git commit -qm "quoted")
# a folder that vanished while its branch holds unpushed commits
wt vanish-goal -b vanish-b origin/main
(cd "$C/projects/demo/code/repo/vanish-goal" && echo v >v && git add v && git commit -qm "vanish")
rm -rf "$C/projects/demo/code/repo/vanish-goal"

goal_file() {  # slug status worktree... (none: no worktrees: list)
  local list="" w
  if [ "$3" != none ]; then list="worktrees:"; for w in "${@:3}"; do list="$list
  - $w"; done; fi
  cat >"$C/projects/demo/goals/$1.md" <<EOF
---
goal: $1
project: demo
repo: repo
status: $2
$list
updated: $(date +%Y-%m-%d)
---

# $1

## Goal

Goal of $1.

## Next steps

1. Next step of $1.
EOF
}
goal_file merged-goal active code/repo/merged-goal
goal_file pushed-goal active code/repo/pushed-goal
goal_file local-goal active code/repo/local-goal
goal_file dirty-goal paused code/repo/dirty-goal
goal_file done-goal done code/repo/done-goal
goal_file gone-goal active code/repo/gone-goal
goal_file old-goal done none
goal_file multi-goal active code/repo/multi-a code/repo/multi-b code/repo/multi-gone
# the old single key: not read, and reported as old data
printf -- '---\nstatus: active\nworktree: code/repo/orphan\n---\n' >"$C/projects/demo/goals/legacy-goal.md"

# ---- sessions: one live (this shell's claude ancestor is not needed: the
# hook finds no claude process, so we write pid records directly) -------------
mkdir -p "$C/.state/harness-sessions"
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
cat >"$C/.state/harness-sessions/live-1.json" <<EOF
{"session_id":"live-1","cwd":"$C/projects/demo/code/repo/pushed-goal","last_event":"Stop","last_activity":"$now","started_at":"$now","pid":$$,"pid_started":"$(ps -o lstart= -p $$)","turns":3,"first_prompt":"build it"}
EOF
cat >"$C/.state/harness-sessions/dead-1.json" <<EOF
{"session_id":"dead-1","cwd":"$C/projects/demo/code/repo/local-goal","last_event":"UserPromptSubmit","last_activity":"$now","started_at":"$now","pid":999999,"pid_started":"Mon Jan  1 00:00:00 2024"}
EOF
cat >"$C/.state/harness-sessions/codex-1.json" <<EOF
{"version":1,"session_id":"codex-1","agent":"codex","mode":"interactive","goal":null,"state":"needs-you","cwd":"$C/projects/demo/code/repo/pushed-goal","last_activity":"$now","started_at":"$now","pid":$$,"pid_started":"$(ps -o lstart= -p $$)","resume_command":"codex resume x1"}
EOF
# an ended session whose transcript wrote into two worktrees, in a chat attached to multi-goal
WR="$C/projects/demo/code/repo"
wr() { jq -cn --arg at "$1" --arg f "$2" '{type:"assistant",timestamp:$at,message:{role:"assistant",content:[{type:"tool_use",id:("toolu_"+$at[17:19]),name:"Write",input:{file_path:$f,content:"x"}}]}}'; }
{ wr 2026-12-22T10:00:01.000Z "$WR/multi-a/w.txt"; wr 2026-12-22T10:00:02.000Z "$WR/main/m.txt"; wr 2026-12-22T10:00:03.000Z "$WR/pushed-goal/new/w.txt"; } >"$TMP/wr-1.jsonl"
cat >"$C/.state/harness-sessions/wr-1.json" <<EOF
{"version":1,"session_id":"wr-1","agent":"claude","mode":"interactive","goal":null,"state":"waiting","cwd":"$C","last_activity":"$now","started_at":"$now","ended_at":"$now","end_reason":"exited","transcript_path":"$TMP/wr-1.jsonl"}
EOF
mkdir -p "$C/.state/sessions/wr-1"
cat >"$C/.state/sessions/wr-1/meta.json" <<EOF
{"chat_id":"wr-1","project":"demo","title":"Writes","created_at":"$now","events":[{"type":"attach","goal":"demo/multi-goal","by":"user","at":"$now"}]}
EOF
# dispatched sessions: a folder per dispatch in .state/dispatch/
WT="$C/projects/demo/code/repo/pushed-goal"
dispatch() {  # id session_id
  mkdir -p "$C/.state/dispatch/$1"
  jq -n --arg id "$1" --arg s "$2" --arg c "$WT" --arg t "$now" \
    '{dispatch_id:$id,agent:"claude",model:null,goal:"demo/pushed-goal",cwd:$c,session_id:(if $s == "" then null else $s end),created_at:$t}' \
    >"$C/.state/dispatch/$1/meta.json"
  printf '{"type":"user","text":"go","at":"%s"}\n' "$now" >"$C/.state/dispatch/$1/turns.jsonl"
}
drecord() {  # session_id
  cat >"$C/.state/harness-sessions/$1.json" <<EOF
{"version":1,"session_id":"$1","agent":"claude","mode":"dispatched","goal":"demo/pushed-goal","state":"idle","cwd":"$WT","last_activity":"$now","started_at":"$now","pid":999999,"pid_started":"Mon Jan  1 00:00:00 2024","ended_at":"$now","end_reason":"exited"}
EOF
}
DA=aaaaaaaa-0000-0000-0000-00000000000a; DB=aaaaaaaa-0000-0000-0000-00000000000b
DC=aaaaaaaa-0000-0000-0000-00000000000c; DD=aaaaaaaa-0000-0000-0000-00000000000d
dispatch $DA disp-a; drecord disp-a   # a live lock
jq -n --argjson p $$ --arg s "$(ps -o lstart= -p $$ | sed 's/[[:space:]]*$//')" --arg t "$now" '{pid:$p,started:$s,at:$t}' >"$C/.state/dispatch/$DA/turn.lock"
dispatch $DB disp-b; drecord disp-b   # no lock, last turn ended ok
printf '{"type":"turn_end","at":"%s","ok":true,"exit_code":0,"tokens":{"input":5,"output":7,"cache_read":1}}\n' "$now" >>"$C/.state/dispatch/$DB/turns.jsonl"
dispatch $DC disp-c; drecord disp-c   # a lock naming a dead process
printf '{"pid":999999,"started":"Mon Jan  1 00:00:00 2024","at":"%s"}' "$now" >"$C/.state/dispatch/$DC/turn.lock"
dispatch $DD ""                       # no session record, no session id yet
# the hook itself: a session start inside the center writes a record
jq -n --arg c "$C/projects/demo" '{session_id:"hook-1",cwd:$c,hook_event_name:"SessionStart",source:"startup"}' \
  | "$C/bin/adapters/claude-session.sh"
jq -n '{session_id:"out-1",cwd:"/",hook_event_name:"SessionStart"}' | "$C/bin/adapters/claude-session.sh"
# a full Claude event sequence for one session, through the translator
HCWD="$C/projects/demo"
hook() {  # event, extra jq object merged into the event
  local x="${2:-}"; [ -n "$x" ] || x='{}'
  jq -n --arg c "$HCWD" --arg e "$1" --argjson x "$x" \
    '{session_id:"hook-2",cwd:$c,hook_event_name:$e} + $x' | "$C/bin/adapters/claude-session.sh"
}
rec() { jq -r "$1" "$C/.state/harness-sessions/hook-2.json"; }
ACC_GOAL=demo/pushed-goal ACC_MODE=dispatched hook SessionStart '{"source":"startup"}'
hook UserPromptSubmit '{"prompt":"build it"}'
HK_START="$(rec '[.version, .agent, .state, .turns, .first_prompt, .resume_command, .goal, .mode] | map(tostring) | join("|")')"
hook Notification '{"message":"Claude needs your permission to use Bash"}'
HK_ASK="$(rec '[.state, .notification] | join("|")')"
jq '.last_activity = "2026-01-01T00:00:00Z"' "$C/.state/harness-sessions/hook-2.json" >"$TMP/hook-2" && cp "$TMP/hook-2" "$C/.state/harness-sessions/hook-2.json"
hook Notification '{"notification_type":"idle_prompt","message":"Claude is waiting for your input"}'
HK_IDLE="$(rec '[.state, .notification] | join("|")')"
HK_IDLE_AT="$(rec .last_activity)"
hook Stop
HK_STOP="$(rec '[.state, .notification] | map(tostring) | join("|")')"
hook SessionEnd '{"reason":"prompt_input_exit"}'
hook PostToolUse
HK_END="$(rec '[.ended_at != null, .end_reason, .state] | map(tostring) | join("|")')"
# an old-format record (no version) for the same session is upgraded in place
cat >"$C/.state/harness-sessions/hook-3.json" <<EOF
{"session_id":"hook-3","cwd":"$HCWD","last_event":"Stop","started_at":"$now","turns":4,"compactions":2,"first_prompt":"old start"}
EOF
jq -n --arg c "$HCWD" '{session_id:"hook-3",cwd:$c,hook_event_name:"PostToolUse"}' | "$C/bin/adapters/claude-session.sh"
HK_OLD="$(jq -r '[.version, .state, .turns, .compactions, .first_prompt, has("last_event")] | map(tostring) | join("|")' "$C/.state/harness-sessions/hook-3.json")"
# a late non-start event on an old-format ended record writes nothing
cat >"$C/.state/harness-sessions/hook-4.json" <<EOF
{"session_id":"hook-4","cwd":"$HCWD","last_event":"SessionEnd","started_at":"$now","ended_at":"$now","end_reason":"other"}
EOF
cp "$C/.state/harness-sessions/hook-4.json" "$TMP/hook-4.before"
jq -n --arg c "$HCWD" '{session_id:"hook-4",cwd:$c,hook_event_name:"PostToolUse"}' | "$C/bin/adapters/claude-session.sh"
HK_LATE="$(cmp -s "$C/.state/harness-sessions/hook-4.json" "$TMP/hook-4.before" && echo same || echo changed)"
# an old record upgraded by an event that keeps the state shows its old state
cat >"$C/.state/harness-sessions/hook-5.json" <<EOF
{"session_id":"hook-5","cwd":"$HCWD","last_event":"Stop","started_at":"$now"}
EOF
jq -n --arg c "$HCWD" '{session_id:"hook-5",cwd:$c,hook_event_name:"Notification",notification_type:"idle_prompt",message:"waiting"}' \
  | "$C/bin/adapters/claude-session.sh"
HK_OLDSTATE="$(jq -r '[.version, .state] | map(tostring) | join("|")' "$C/.state/harness-sessions/hook-5.json")"
# a resume without ACC_GOAL keeps the goal; the mode follows the new start
hook SessionStart '{"source":"resume"}'
HK_RESUME="$(rec '[.goal, .mode, .ended_at] | map(tostring) | join("|")')"
# the agent process start time has no trailing padding
jq -n --arg c "$HCWD" '{agent:"claude",session_id:"hook-6",cwd:$c,event:"start"}' \
  | "$C/bin/adapters/session-record.sh" --procs 'bash' --from $$
HK_PID="$(jq -r --argjson p $$ '(.pid_started | test("^\\S.*\\S$")) and (.pid == $p)' "$C/.state/harness-sessions/hook-6.json")"
# a folder with a space is quoted in the resume command
jq -n --arg c "$HCWD/my dir" '{session_id:"hook-7",cwd:$c,hook_event_name:"SessionStart",source:"startup"}' \
  | "$C/bin/adapters/claude-session.sh"
HK_QUOTE="$(jq -r .resume_command "$C/.state/harness-sessions/hook-7.json")"

# ---- two more projects for archive and clone removal ------------------------
for p in old spare; do
  mkdir -p "$C/projects/$p/goals" "$C/projects/$p/code/repo"
  printf -- '---\nname: %s\nslug: %s\nstatus: active\nrepos:\n  - name: repo\n    default_branch: main\n---\n\n## Outcome\n\n' "$p" "$p" >"$C/projects/$p/PROJECT.md"
  git clone -q "$TMP/remote.git" "$C/projects/$p/code/repo/main"
done
printf -- '---\ntask: t1\nproject: old\nstatus: active\nupdated: 2026-01-01\n---\n\n## Goal\n\nOld work.\n' >"$C/projects/old/goals/t1.md"
printf '# Project registry\n\n| Slug | Status | Repos | Updated |\n|---|---|---|---|\n| [old](old/PROJECT.md) | active | repo | 2026-01-01 |\n' >"$C/projects/INDEX.md"
echo "token=1" >"$C/projects/spare/code/repo/main/.env"
# folders git does not track: a copy beside main, and a clone folder without main
mkdir -p "$C/projects/spare/code/stray" "$C/projects/spare/code/nomain/goal"
git clone -q "$TMP/remote.git" "$C/projects/spare/code/stray/main"
mkdir -p "$C/projects/spare/code/stray/backup"; echo "work" >"$C/projects/spare/code/stray/backup/notes.txt"
echo "work" >"$C/projects/spare/code/nomain/goal/notes.txt"

SNAP="$TMP/snap.json"
"$C/bin/status" --no-network --json >"$SNAP" || { echo "FAIL: bin/status exited non-zero"; exit 1; }

fail=0
check() {  # name jq-filter expected
  local got; got="$(jq -r "$2" "$SNAP" 2>&1)"
  if [ "$got" = "$3" ]; then echo "  ok      $1"
  else echo "  FAIL    $1 (expected '$3', got '$got')"; fail=1; fi
}
goal() { echo ".goals[] | select(.id == \"demo/$1\")"; }
wtq() { echo ".worktrees[] | select(.id == \"demo/repo/$1\")"; }

echo "classification"
check "merged goal is dangling"          "$(goal merged-goal) | .bucket" dangling
check "merged goal reason"               "$(goal merged-goal) | .reasons[0].code" merged-not-done
check "pushed goal is in flight"         "$(goal pushed-goal) | .bucket" inflight
check "local goal is in flight"          "$(goal local-goal) | .bucket" dangling   # its session is lost
check "local goal reason: lost session"  "$(goal local-goal) | [.reasons[].code] | index(\"session-lost\") != null" true
check "dirty paused goal is paused"      "$(goal dirty-goal) | .bucket" paused
check "done goal with worktree dangles"  "$(goal done-goal) | .reasons[0].code" done-worktree
check "missing worktree is flagged"      "$(goal gone-goal) | .reasons[0].code" worktree-missing
check "done goal, no worktree, archived" "$(goal old-goal) | .bucket" archived
check "orphan worktree is listed"        "[.goals[] | select(.kind == \"orphan-worktree\") | .worktree_ids[0]] | index(\"demo/repo/orphan\") != null" true
check "goal links every listed worktree" "$(goal multi-goal) | .worktree_ids | join(\",\")" "demo/repo/multi-a,demo/repo/multi-b"
check "goal keeps the listed keys"       "$(goal multi-goal) | .worktree_keys | length" 3
check "each listed worktree names the goal" "[.worktrees[] | select(.id | startswith(\"demo/repo/multi-\"))] | map(.goal_id) | join(\",\")" demo/multi-goal,demo/multi-goal
check "a listed worktree not found is flagged" "$(goal multi-goal) | .reasons | map(select(.code == \"worktree-missing\")) | .[0].text" "Worktree code/repo/multi-gone not found"
check "the old key worktree: is not read" "$(goal legacy-goal) | .worktree_ids | length" 0
check "the old key worktree: is reported" "[.errors[] | select(contains(\"old key worktree:\"))] | length" 1

echo "worktrees"
check "merged wt state"                  "$(wtq merged-goal) | .merge.state" merged
check "merged wt is released in v1.0.0"  "$(wtq merged-goal) | .released.tag" v1.0.0
check "merged wt is suggested cleanup"   "$(wtq merged-goal) | .cleanup.suggested" true
check "pushed wt state"                  "$(wtq pushed-goal) | .merge.state" pushed
check "pushed wt is safe, not suggested" "$(wtq pushed-goal) | [.cleanup.safe, .cleanup.suggested] | map(tostring) | join(\",\")" "true,false"
check "local wt state"                   "$(wtq local-goal) | .merge.state" local
check "local wt is not safe"             "$(wtq local-goal) | .cleanup.safe" false
check "dirty wt is not safe"             "$(wtq dirty-goal) | .cleanup.safe" false
check "orphan wt is fresh"               "$(wtq orphan) | .merge.state" fresh
check "non-ASCII path is not merged"     "$(wtq quoted-goal) | .merge.state" local
check "vanished folder: unpushed branch" "$(wtq vanish-goal) | .cleanup.safe" false

echo "releases"
check "repo latest tag"                  ".repos[0].release.tag" v1.0.0
check "repo unreleased count"            ".repos[0].release.unreleased_count" 1

echo "projects"
check "spare clone looks unused"         ".projects[] | select(.slug == \"spare\") | .clones[] | select(.repo == \"repo\") | .flags[0].code" unused
check "demo clone is in use"             ".projects[] | select(.slug == \"demo\") | .clones[0].flags | length" 0

echo "sessions"
check "live session waits on you"        ".harness_sessions[] | select(.id == \"live-1\") | .state" waiting
check "live session maps to worktree"    ".harness_sessions[] | select(.id == \"live-1\") | .worktree_id" demo/repo/pushed-goal
check "v1 record keeps its state"        ".harness_sessions[] | select(.id == \"codex-1\") | .state" needs-you
check "v1 record keeps its agent"        ".harness_sessions[] | select(.id == \"codex-1\") | .agent" codex
check "v1 record keeps its resume"       ".harness_sessions[] | select(.id == \"codex-1\") | .resume" "codex resume x1"
check "dead session is lost"             ".harness_sessions[] | select(.id == \"dead-1\") | .state" lost
check "dispatch with a live lock works"   ".harness_sessions[] | select(.id == \"disp-a\") | [.state, .mode, .dispatch.running, .dispatch.failed] | join(\"|\")" "working|dispatched|true|false"
check "dispatch row keeps its worktree"  ".harness_sessions[] | select(.id == \"disp-a\") | .worktree_id" demo/repo/pushed-goal
check "finished dispatch waits"           ".harness_sessions[] | select(.id == \"disp-b\") | [.state, .dispatch.running, .dispatch.failed, .dispatch.tokens.output] | join(\"|\")" "waiting|false|false|7"
check "finished dispatch is not lost"     "[.goals[].reasons[]? | select(.code == \"session-lost\") | .text | select(contains(\"disp-b\"))] | length" 0
check "dead lock needs you"               ".harness_sessions[] | select(.id == \"disp-c\") | [.state, .dispatch.failed] | join(\"|\")" "needs-you|true"
check "dispatch without a record is a row" "[.harness_sessions[] | select(.id == \"$DD\")] | length" 1
check "that row is dispatched"            ".harness_sessions[] | select(.id == \"$DD\") | [.mode, .goal, .project, .resume, .state, .dispatch.id] | map(tostring) | join(\"|\")" "dispatched|demo/pushed-goal|demo|null|waiting|$DD"
check "ordinary session has no dispatch"  ".harness_sessions[] | select(.id == \"live-1\") | .dispatch" null
check "hook wrote a record"              ".harness_sessions[] | select(.id == \"hook-1\") | .project" demo
check "hook ignores outside sessions"    "[.harness_sessions[] | select(.id == \"out-1\")] | length" 0
check "session lists the worktrees it wrote, newest first" ".harness_sessions[] | select(.id == \"wr-1\") | [.writes[] | .worktree_id] | join(\",\")" "demo/repo/pushed-goal,demo/repo/multi-a"
check "session's last log item"           ".harness_sessions[] | select(.id == \"wr-1\") | .last_item_at" 2026-12-22T10:00:03.000Z
check "chat lists its sessions' worktrees" ".sessions[] | select(.id == \"wr-1\") | .worktrees | join(\",\")" "demo/repo/pushed-goal,demo/repo/multi-a"
check "attached goal lists the other worktree" "$(goal multi-goal) | .session_worktrees | join(\",\")" demo/repo/pushed-goal
check "a goal without sessions lists none" "$(goal pushed-goal) | .session_worktrees | length" 0
hcheck() {  # name got expected
  if [ "$2" = "$3" ]; then echo "  ok      $1"
  else echo "  FAIL    $1 (expected '$3', got '$2')"; fail=1; fi
}
hcheck "hook writes a v1 record"         "$HK_START" "1|claude|working|1|build it|cd $HCWD && claude --resume hook-2|demo/pushed-goal|dispatched"
hcheck "hook: permission ask needs you"  "$HK_ASK" "needs-you|Claude needs your permission to use Bash"
hcheck "hook: idle reminder keeps state" "$HK_IDLE" "needs-you|Claude needs your permission to use Bash"
hcheck "hook: an idle reminder is no activity" "$HK_IDLE_AT" "2026-01-01T00:00:00Z"
hcheck "hook: stop waits"                "$HK_STOP" "waiting|null"
hcheck "hook: end is not revived"        "$HK_END" "true|exited|waiting"
hcheck "hook: old record is upgraded"     "$HK_OLD" "1|working|4|2|old start|false"
hcheck "hook: late event on old ended record writes nothing" "$HK_LATE" "same"
hcheck "hook: upgraded old record keeps its state" "$HK_OLDSTATE" "1|waiting"
hcheck "hook: resume without ACC_GOAL keeps the goal" "$HK_RESUME" "demo/pushed-goal|interactive|null"
hcheck "hook: pid_started has no padding" "$HK_PID" "true"
hcheck "hook: folder with a space is quoted" "$HK_QUOTE" "cd '$HCWD/my dir' && claude --resume hook-7"

# ---- server actions ----------------------------------------------------------
echo "server"
PORT="$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
node "$C/dashboard/server/main.ts" --root "$C" --port "$PORT" --no-network >"$TMP/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 50); do
  curl -s "http://127.0.0.1:$PORT/api/state" | jq -e '.counts' >/dev/null 2>&1 && break
  sleep 0.2
done
TOKEN="$(curl -s "http://127.0.0.1:$PORT/" | sed -n 's/.*name="cc-token" content="\([^"]*\)".*/\1/p')"
post() { curl -s -o "$TMP/resp" -w "%{http_code}" -X POST -H "X-CC-Token: $1" -H "Content-Type: application/json" \
  -d "$3" "http://127.0.0.1:$PORT$2"; }
scheck() {  # name got expected
  if [ "$2" = "$3" ]; then echo "  ok      $1"; else echo "  FAIL    $1 (expected '$3', got '$2')"; fail=1; fi
}
scheck "POST without token is refused"   "$(post wrong /api/refresh '{}')" 403
scheck "remove refuses unsafe worktree"  "$(post "$TOKEN" /api/worktree/remove '{"id":"demo/repo/local-goal"}')" 409
scheck "unsafe worktree still exists"    "$([ -d "$C/projects/demo/code/repo/local-goal" ] && echo yes)" yes
scheck "remove merged worktree"          "$(post "$TOKEN" /api/worktree/remove '{"id":"demo/repo/merged-goal"}')" 200
scheck "merged worktree folder is gone"  "$([ -d "$C/projects/demo/code/repo/merged-goal" ] && echo yes || echo no)" no
scheck "its local branch is deleted"     "$(git -C "$MAIN" show-ref --verify --quiet refs/heads/merged-b && echo yes || echo no)" no
scheck "remove refuses a live session"   "$(post "$TOKEN" /api/worktree/remove '{"id":"demo/repo/pushed-goal"}')" 409
scheck "reason names the session"       "$(jq -r .error "$TMP/resp" | grep -c 'session is still open')" 1
echo "secret=1" >"$C/projects/demo/code/repo/done-goal/.env"
mkdir -p "$C/projects/demo/code/repo/done-goal/node_modules/x"
scheck "remove refuses unique .env"     "$(post "$TOKEN" /api/worktree/remove '{"id":"demo/repo/done-goal"}')" 409
scheck "reason names the .env file"     "$(jq -r .error "$TMP/resp" | grep -c '\.env')" 1
echo "secret=1" >"$MAIN/.env"
scheck "remove allows .env main also has" "$(post "$TOKEN" /api/worktree/remove '{"id":"demo/repo/done-goal"}')" 200
scheck "non-JSON-object body is refused" "$(post "$TOKEN" /api/goal/status '[1]')" 400
scheck "set status rejects bad value"    "$(post "$TOKEN" /api/goal/status '{"id":"demo/pushed-goal","status":"bogus"}')" 400
scheck "set status to paused"            "$(post "$TOKEN" /api/goal/status '{"id":"demo/pushed-goal","status":"paused"}')" 200
scheck "goal file frontmatter updated"     "$(sed -n 's/^status: //p' "$C/projects/demo/goals/pushed-goal.md")" paused
scheck "goal file body untouched"          "$(grep -c 'Next step of pushed-goal' "$C/projects/demo/goals/pushed-goal.md")" 1
scheck "bad goal id is refused"          "$(post "$TOKEN" /api/goal/status '{"id":"../../etc/passwd","status":"done"}')" 400

get() { curl -s "http://127.0.0.1:$PORT$1"; }
scheck "events stream sends a version"   "$(curl -s -N -m 2 "http://127.0.0.1:$PORT/api/events" | grep -c '^data: {"version": [0-9]*}$' | awk '{print ($1 > 0)}')" 1
scheck "events stream checks Host"       "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.test' "http://127.0.0.1:$PORT/api/events")" 403
scheck "page routes serve index.html"    "$(curl -s "http://127.0.0.1:$PORT/view/goals" | grep -c 'name="cc-token"')" 1
scheck "page path cannot escape web-src" "$(curl -s "http://127.0.0.1:$PORT/..%2fserver%2fmain.ts" | grep -c makeServer)" 0
scheck "page server refuses other files" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/@fs$C/dashboard/server/main.ts")" 403
scheck "archive check lists blockers"    "$(get '/api/project/check?slug=demo' | jq '.blockers | length > 0')" true
scheck "archive refuses unsafe project"  "$(post "$TOKEN" /api/project/archive '{"slug":"demo"}')" 409
scheck "demo code is untouched"          "$([ -d "$C/projects/demo/code/repo/local-goal" ] && echo yes)" yes
scheck "archive check is clean for old"  "$(get '/api/project/check?slug=old' | jq -c '[.blockers, .ignored, .open_goals]')" '[[],[],["t1"]]'
scheck "archive check streams its steps"  "$(get '/api/project/check?slug=old&stream=1' | jq -sc '[.[] | select(.state == "done") | .step]')" '["scan","sessions","worktrees","clones"]'
scheck "archive old"                     "$(post "$TOKEN" /api/project/archive '{"slug":"old","ignored":[]}')" 200
scheck "old code/ is deleted"            "$([ -e "$C/projects/old/code" ] && echo yes || echo no)" no
scheck "old PROJECT.md is done"          "$(sed -n 's/^status: //p' "$C/projects/old/PROJECT.md")" done
scheck "old goal file is done"             "$(sed -n 's/^status: //p' "$C/projects/old/goals/t1.md")" done
scheck "registry row is done"            "$(grep -c '| \[old\](old/PROJECT.md) | done |' "$C/projects/INDEX.md")" 1
scheck "clone check lists the .env"      "$(get '/api/clone/check?project=spare&repo=repo' | jq -r '.ignored[0]')" repo/main/.env
scheck "clone check streams each step"   "$(get '/api/clone/check?project=spare&repo=repo&stream=1' | jq -sc '[.[] | select(.state == "done") | .step]')" '["scan","worktrees","folder","commits","ignored"]'
scheck "stream ends with the result"     "$(get '/api/clone/check?project=spare&repo=repo&stream=1' | tail -1 | jq -r '.result.ignored[0]')" repo/main/.env
scheck "clone remove needs confirmation" "$(post "$TOKEN" /api/clone/remove '{"project":"spare","repo":"repo"}')" 409
scheck "refusal returns the file list"   "$(jq -r '.ignored[0]' "$TMP/resp")" repo/main/.env
scheck "clone is still there"            "$([ -d "$C/projects/spare/code/repo/main" ] && echo yes)" yes
scheck "clone remove with confirmation"  "$(post "$TOKEN" /api/clone/remove '{"project":"spare","repo":"repo","ignored":["repo/main/.env"]}')" 200
scheck "clone folder is gone"            "$([ -e "$C/projects/spare/code/repo" ] && echo yes || echo no)" no
scheck "set the center's icon"           "$(post "$TOKEN" /api/center/appearance '{"icon":"rocket","color":"blue"}')" 200
scheck "identity file keeps its name"    "$(tr '\n' ' ' <"$C/.control-center")" "name=sandbox icon=rocket color=blue "
scheck "state carries the center icon"   "$(get /api/state | jq -r '.center.icon + " " + .center.color')" "rocket blue"
scheck "bad center icon is refused"      "$(post "$TOKEN" /api/center/appearance '{"icon":"../x","color":"blue"}')" 409
scheck "set project status"              "$(post "$TOKEN" /api/project/status '{"slug":"spare","status":"paused"}')" 200
scheck "spare PROJECT.md is paused"      "$(sed -n 's/^status: //p' "$C/projects/spare/PROJECT.md")" paused
scheck "bad project slug is refused"     "$(post "$TOKEN" /api/project/status '{"slug":"../x","status":"done"}')" 409

scheck "untracked folder blocks a clone"  "$(get '/api/clone/check?project=spare&repo=stray' | jq -r '.blockers | join(" ")' | grep -c 'does not track')" 1
scheck "remove refuses that clone"       "$(post "$TOKEN" /api/clone/remove '{"project":"spare","repo":"stray","ignored":[]}')" 409
scheck "the copy is still there"         "$([ -f "$C/projects/spare/code/stray/backup/notes.txt" ] && echo yes)" yes
scheck "missing main blocks a clone"     "$(get '/api/clone/check?project=spare&repo=nomain' | jq -r '.blockers | join(" ")' | grep -c 'not a git clone')" 1
scheck "the folder step reports it"      "$(get '/api/clone/check?project=spare&repo=nomain&stream=1' | jq -sr '.[] | select(.step == "folder" and .state == "blocked") | .detail[0]' | grep -c 'not a git clone')" 1
scheck "remove refuses it"               "$(post "$TOKEN" /api/clone/remove '{"project":"spare","repo":"nomain","ignored":[]}')" 409
scheck "its work is still there"         "$([ -f "$C/projects/spare/code/nomain/goal/notes.txt" ] && echo yes)" yes
scheck "finish refuses the project"      "$(post "$TOKEN" /api/project/archive '{"slug":"spare","ignored":[]}')" 409

scheck "set project icon and color"     "$(post "$TOKEN" /api/project/appearance '{"slug":"spare","icon":"folder-git-2","color":"teal"}')" 200
scheck "PROJECT.md has the icon"         "$(sed -n 's/^icon: //p' "$C/projects/spare/PROJECT.md")" folder-git-2
scheck "PROJECT.md has the color"        "$(sed -n 's/^color: //p' "$C/projects/spare/PROJECT.md")" teal
scheck "state reports the icon"          "$(get /api/state | jq -r '.projects[] | select(.slug == "spare") | .icon')" folder-git-2
scheck "unknown color is refused"        "$(post "$TOKEN" /api/project/appearance '{"slug":"spare","icon":"folder","color":"#ff0000"}')" 409
scheck "bad icon name is refused"        "$(post "$TOKEN" /api/project/appearance '{"slug":"spare","icon":"../x","color":"red"}')" 409

# custom icons: icons/<set>/<name>.svg, listed in icons/index.json (bin/icons sync writes both)
mkdir -p "$C/icons/brand"
printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path/></svg>\n' > "$C/icons/brand/logo.svg"
printf '{"sets":[{"id":"brand","label":"Brand","icons":[{"name":"logo","mono":true}]}]}\n' > "$C/icons/index.json"
scheck "icon index is served"            "$(get /api/icons | jq -r '.sets[0].icons[0].name')" logo
scheck "icon file is served"             "$(curl -s -o /dev/null -w '%{content_type}' "http://127.0.0.1:$PORT/icons/brand/logo.svg")" image/svg+xml
scheck "icon file has a locked-down CSP" "$(curl -s -D - -o /dev/null "http://127.0.0.1:$PORT/icons/brand/logo.svg" | grep -ci "content-security-policy: default-src 'none'.*sandbox")" 1
scheck "no path out of icons/"           "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/icons/brand/..%2F..%2FPROJECT.svg")" 404
scheck "set a custom icon"               "$(post "$TOKEN" /api/project/appearance '{"slug":"spare","icon":"brand/logo","color":"blue"}')" 200
scheck "PROJECT.md has the custom icon"  "$(sed -n 's/^icon: //p' "$C/projects/spare/PROJECT.md")" brand/logo
scheck "missing custom icon is refused"  "$(post "$TOKEN" /api/project/appearance '{"slug":"spare","icon":"brand/nope","color":"blue"}')" 409
scheck "a page path serves the app"      "$(curl -s -o /dev/null -w '%{content_type}' "http://127.0.0.1:$PORT/projects/spare?goal=x")" "text/html; charset=utf-8"

[ "$fail" = 0 ] && echo "PASS" || { echo "FAIL"; exit 1; }
