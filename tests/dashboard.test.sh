#!/usr/bin/env bash
# Tests for bin/dashboard start/stop/status in a sandbox center.
# Run: tests/dashboard.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/dashboard-test.$$"
C="$TMP/center"
D="$C/bin/dashboard"
trap '"$D" stop >/dev/null 2>&1; rm -rf "$TMP"' EXIT

"$ROOT/dashboard/ensure-deps.sh" || exit 1   # the page's node modules
mkdir -p "$C/bin" "$C/projects" "$C/dashboard"
. "$ROOT/tests/no-summarizer.sh"
no_summarizer "$C"
cp -R "$ROOT/dashboard/server" "$ROOT/dashboard/ensure-deps.sh" "$C/dashboard/"
ln -s "$ROOT/dashboard/web-src" "$C/dashboard/web-src"
cp "$ROOT/bin/dashboard" "$D"
echo "name=sandbox" >"$C/.control-center"
PORT="$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"

fail=0
check() {  # name got expected
  if [ "$2" = "$3" ]; then echo "  ok      $1"; else echo "  FAIL    $1 (expected '$3', got '$2')"; fail=1; fi
}

check "status before start"      "$("$D" status >/dev/null 2>&1; echo $?)" 1
mkdir -p "$C/.state"; echo "$$" >"$C/.state/dashboard.pid"  # a pid that is not ours
out="$("$D" start --no-open --port "$PORT")"
check "start runs in background" "$(echo "$out" | grep -c "running at http://127.0.0.1:$PORT/")" 1
pid1="$(cat "$C/.state/dashboard.pid")"
check "stale pid file replaced"  "$([ "$pid1" != "$$" ] && echo yes)" yes
check "page answers"             "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/")" 200
out="$("$D" start --no-open)"
check "second start reuses it"   "$(echo "$out" | grep -c "already running")" 1
check "same pid"                 "$(cat "$C/.state/dashboard.pid")" "$pid1"
check "status while running"     "$("$D" status >/dev/null 2>&1; echo $?)" 0
"$D" stop >/dev/null
sleep 0.5
check "stop ends the process"    "$(kill -0 "$pid1" 2>/dev/null && echo alive || echo gone)" gone
check "status after stop"        "$("$D" status >/dev/null 2>&1; echo $?)" 1
node -e 'require("http").createServer((q,r)=>r.end("x")).listen(+process.argv[1],"127.0.0.1")' "$PORT" >/dev/null 2>&1 &
other=$!
sleep 0.5
check "refuses a port in use"    "$("$D" start --no-open --port "$PORT" >/dev/null 2>&1; echo $?)" 1
kill "$other"; wait "$other" 2>/dev/null

# without --port: the first free port from 7480, so two checkouts run at once
C3="$TMP/center3"
mkdir -p "$C3/bin" "$C3/projects" "$C3/dashboard"
no_summarizer "$C3"
cp -R "$C/dashboard/server" "$C/dashboard/ensure-deps.sh" "$C3/dashboard/"
ln -s "$ROOT/dashboard/web-src" "$C3/dashboard/web-src"
cp "$D" "$C3/bin/dashboard"
echo "name=sandbox3" >"$C3/.control-center"
"$D" start --no-open >/dev/null && "$C3/bin/dashboard" start --no-open >/dev/null
p1="$(cat "$C/.state/dashboard.port")"; p3="$(cat "$C3/.state/dashboard.port")"
check "free port: both start"    "$([ -n "$p1" ] && [ -n "$p3" ] && echo yes)" yes
check "free port: different"     "$([ "$p1" != "$p3" ] && echo yes)" yes
check "free port: from 7480 up"  "$([ "$p1" -ge 7480 ] && [ "$p3" -ge 7480 ] && echo yes)" yes
check "free port: both answer"   "$(curl -s "http://127.0.0.1:$p1/api/state" | jq -r .center.name),$(curl -s "http://127.0.0.1:$p3/api/state" | jq -r .center.name)" "sandbox,sandbox3"
check "page comes from source"   "$(curl -s "http://127.0.0.1:$p3/" | grep -c '/@vite/client')" 1
check "source modules load"      "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$p3/src/main.ts")" 200
"$C3/bin/dashboard" stop >/dev/null; "$D" stop >/dev/null

# idle: with no page polling, the server stops its periodic passes
node "$C/dashboard/server/main.ts" --root "$C" --port "$PORT" --no-network --local-every 1 --idle-after 2 >/dev/null 2>&1 &
srv=$!
for _ in $(seq 1 50); do curl -s "http://127.0.0.1:$PORT/api/state" | grep -q git_passes && break; sleep 0.2; done
sleep 3   # past idle-after: passes stop
n1="$(curl -s "http://127.0.0.1:$PORT/api/state" | jq .git_passes)"   # this poll wakes it
# keep polling off; at most the wake pass runs. A hidden page's badge check is no view.
for _ in 1 2 3 4 5 6; do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/waiting"; sleep 1; done
n2="$(curl -s "http://127.0.0.1:$PORT/api/state" | jq .git_passes)"
check "idle server stops passes" "$([ $((n2 - n1)) -le 2 ] && echo yes || echo "no ($n1 -> $n2)")" yes
for _ in 1 2 3 4 5 6; do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/state"; sleep 1; done
n3="$(curl -s "http://127.0.0.1:$PORT/api/state" | jq .git_passes)"
check "watched server keeps passing" "$([ $((n3 - n2)) -ge 3 ] && echo yes || echo "no ($n2 -> $n3)")" yes
# an open events stream counts as a viewer: no idle pause while it is open
sleep 3   # past idle-after again
curl -s -N -m 9 "http://127.0.0.1:$PORT/api/events" >/dev/null &
stream=$!
sleep 1
n4="$(curl -s "http://127.0.0.1:$PORT/api/state" | jq .git_passes)"
sleep 7
n5="$(curl -s "http://127.0.0.1:$PORT/api/state" | jq .git_passes)"
check "events stream keeps passing"  "$([ $((n5 - n4)) -ge 3 ] && echo yes || echo "no ($n4 -> $n5)")" yes
wait "$stream" 2>/dev/null
kill "$srv"; wait "$srv" 2>/dev/null

# network passes follow visible tabs: an open events stream is a visible tab
# (the page closes its stream while the tab is hidden).
R="$TMP/remote.git"
git init -q --bare -b main "$R"
git -C "$R" config uploadpack.allowFilter true
git -C "$R" config uploadpack.allowAnySHA1InWant true
git init -q -b main "$TMP/seed"
git -C "$TMP/seed" remote add origin "$R"
commit() { date +%s%N >>"$TMP/seed/f"; git -C "$TMP/seed" add f
  git -C "$TMP/seed" -c user.email=t@t -c user.name=t commit -qm c; git -C "$TMP/seed" push -q origin main; }
commit
mkdir -p "$C/projects/net/code/repo"
printf -- '---\nname: net\nstatus: active\nrepos:\n  - name: repo\n    remote: file://%s\n    default_branch: main\n---\n\n# net\n' "$R" >"$C/projects/net/PROJECT.md"
git clone -q --filter=blob:none "file://$R" "$C/projects/net/code/repo/main"
M="$C/projects/net/code/repo/main"
GH_CONFIG_DIR="$TMP/gh" GH_TOKEN="" GITHUB_TOKEN="" \
  node "$C/dashboard/server/main.ts" --root "$C" --port "$PORT" --network-every 5 --local-every 1 >"$TMP/net.log" 2>&1 &
srv=$!
for _ in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/state" && break; sleep 0.2; done
sleep 3
check "no stream, no fetch"      "$([ -d "$C/git-cache" ] && echo fetched || echo none)" none
curl -s -N -m 3 "http://127.0.0.1:$PORT/api/events" >/dev/null
check "opening a stream fetches" "$(find "$C/git-cache" -name '*.git' -maxdepth 3 2>/dev/null | wc -l | tr -d ' ')" 1
before="$(git -C "$M" rev-parse origin/main)"
commit
sleep 7
curl -s -N -m 6 "http://127.0.0.1:$PORT/api/notices" >"$TMP/notices" &
notices=$!
sleep 6
check "a notices stream starts no fetch" "$(git -C "$M" rev-parse origin/main)" "$before"
wait "$notices" 2>/dev/null
check "a notices stream opens"     "$(head -1 "$TMP/notices")" ": open"
check "hidden tab stops fetches" "$(git -C "$M" rev-parse origin/main)" "$before"
curl -s -N -m 12 "http://127.0.0.1:$PORT/api/events" >/dev/null &
visible=$!
curl -s -N -m 2 "http://127.0.0.1:$PORT/api/events" >/dev/null   # a second tab, hidden after 2 s
commit
want="$(git -C "$R" rev-parse main)"
sleep 8
check "two tabs, one hidden"     "$(git -C "$M" rev-parse origin/main)" "$want"
wait "$visible" 2>/dev/null
kill "$srv"; wait "$srv" 2>/dev/null

# dispatch API: a fixture folder, and a stub bin/acc that logs its arguments
DID=bbbbbbbb-0000-0000-0000-000000000001
mkdir -p "$C/.state/dispatch/$DID"
printf '{"dispatch_id":"%s","agent":"claude","model":null,"goal":"p/t","cwd":"/x","session_id":"s1","created_at":"2026-12-14T10:00:00Z"}\n' "$DID" >"$C/.state/dispatch/$DID/meta.json"
printf '{"type":"user","text":"hi","at":"2026-12-14T10:00:01Z"}\n{"type":"agent","text":"hello","at":"2026-12-14T10:00:02Z"}\n' >"$C/.state/dispatch/$DID/turns.jsonl"
DID2=bbbbbbbb-0000-0000-0000-000000000002
mkdir -p "$C/.state/dispatch/$DID2"
printf '{"dispatch_id":"%s","agent":"codex","model":null,"goal":"p/t","cwd":"/x","session_id":null,"created_at":"2026-12-14T11:00:00Z","isolated":true}\n' "$DID2" >"$C/.state/dispatch/$DID2/meta.json"
printf '{"type":"user","text":"yo","at":"2026-12-14T11:00:01Z"}\n' >"$C/.state/dispatch/$DID2/turns.jsonl"
# isolation in its own file, as `acc dispatch --isolate` writes it
DID3=bbbbbbbb-0000-0000-0000-000000000003
mkdir -p "$C/.state/dispatch/$DID3"
# No turns, so its age comes from created_at: a fixed date would pass the 14-day limit and drop the row.
printf '{"dispatch_id":"%s","agent":"claude","model":null,"goal":"p/u","cwd":"/x","session_id":"s3","created_at":"%s"}\n' "$DID3" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$C/.state/dispatch/$DID3/meta.json"
touch "$C/.state/dispatch/$DID3/isolated"
cat >"$C/bin/acc" <<'STUB'
#!/usr/bin/env bash
# A last argument "-" means the text comes on stdin: log the text in its place,
# and the raw last argument in acc.raw, so a test can see the text was not an argument.
printf '%s\n' "${!#}" >>"$(dirname "$0")/../acc.raw"
if [ "${!#}" = "-" ]; then text="$(cat)"; set -- "${@:1:$(($# - 1))}" "$text"; fi
printf '%s\n' "$*" >>"$(dirname "$0")/../acc.args"
C="$(cd "$(dirname "$0")/.." && pwd)"
CID=dddddddd-0000-0000-0000-000000000001
case "$1 $2" in
  "session new")
    shift 3; ev=""
    while [ $# -gt 0 ]; do
      [ "$1" = "--goal" ] && ev="$ev{\"type\":\"attach\",\"goal\":\"$2\",\"by\":\"user\",\"at\":\"2026-12-15T09:00:00Z\"},"
      shift
    done
    mkdir -p "$C/.state/sessions/$CID"
    printf '{"chat_id":"%s","project":"p","title":"New session","created_at":"2026-12-15T09:00:00Z","events":[%s]}\n' "$CID" "${ev%,}" >"$C/.state/sessions/$CID/meta.json"
    echo "$CID"; exit 0 ;;
  "session send")
    [ "${@: -1}" = "fail" ] && { echo "acc: claude is not on PATH" >&2; exit 2; }
    D=eeeeeeee-0000-0000-0000-000000000001
    mkdir -p "$C/.state/dispatch/$D"
    printf '{"dispatch_id":"%s","agent":"claude","model":null,"cwd":"/x","session_id":null,"created_at":"2026-12-15T09:01:00Z","chat_id":"%s"}\n' "$D" "$3" >"$C/.state/dispatch/$D/meta.json"
    printf '{"type":"user","text":"go","at":"2026-12-15T09:01:01Z"}\n' >"$C/.state/dispatch/$D/turns.jsonl"
    echo "$D"; exit 0 ;;
  "session attach") [ "$4" = "p/bad" ] && { echo "acc: no such goal: p/bad" >&2; exit 2; }; exit 0 ;;
  "session detach"|"session rename"|"session archive"|"session unarchive") exit 0 ;;
  "session rm") [ "$3" = "dddddddd-0000-0000-0000-0000000000bb" ] && { echo "acc: a turn is running in this session; stop it first" >&2; exit 2; }; exit 0 ;;
esac
case " $* " in
  *" --stop "*) [ -e "$(dirname "$0")/../no-turn" ] && { echo "acc: no turn is running for this dispatch" >&2; exit 1; }; exit 0 ;;
  *" --id "*) echo "acc: a turn is already running for this dispatch" >&2; exit 2 ;;
  *) echo cccccccc-0000-0000-0000-000000000001 ;;
esac
STUB
chmod +x "$C/bin/acc"
node "$C/dashboard/server/main.ts" --root "$C" --port "$PORT" --no-network >"$TMP/dispatch.log" 2>&1 &
srv=$!
for _ in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/state" && break; sleep 0.2; done
TOKEN="$(curl -s "http://127.0.0.1:$PORT/" | sed -n 's/.*name="cc-token" content="\([^"]*\)".*/\1/p')"
post() { curl -s -o "$TMP/resp" -w "%{http_code}" -X POST -H "X-CC-Token: $1" -H "Content-Type: application/json" \
  -d "$3" "http://127.0.0.1:$PORT$2"; }
check "log returns the items"      "$(curl -s "http://127.0.0.1:$PORT/api/dispatch/log?id=$DID" | jq -c '[(.items | length), .running, .stale, .meta.goal]')" '[2,false,false,"p/t"]'
check "log: the isolated file sets meta.isolated" "$(curl -s "http://127.0.0.1:$PORT/api/dispatch/log?id=$DID3" | jq -c '[.meta.isolated]')" '[true]'
check "log: the goal form is gone" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/dispatch/log?goal=p/t")" 400
check "log: bad id is 400"         "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/dispatch/log?id=../x")" 400
check "log: no folder is 404"      "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/dispatch/log?id=bbbbbbbb-0000-0000-0000-0000000000ff")" 404
code="$(post "$TOKEN" /api/dispatch/send "{\"id\":\"$DID\",\"message\":\"-more\"}")"
check "send: busy is 409"          "$code" 409
check "send: error is the busy line" "$(jq -r .error "$TMP/resp")" "acc: a turn is already running for this dispatch"
check "send: message follows --"   "$(tail -1 "$C/acc.args")" "dispatch --id $DID -- -more"
post "$TOKEN" /api/dispatch/send "{\"id\":\"$DID\",\"message\":\"-more\",\"model\":\"m2\"}" >/dev/null
check "send: model goes before --"  "$(tail -1 "$C/acc.args")" "dispatch --id $DID --model m2 -- -more"
code="$(post "$TOKEN" /api/dispatch/send "{\"id\":\"$DID\",\"message\":\"x\",\"model\":\"-m\"}")"
check "send: model starting with - is 400" "$code" 400
check "send: bad model error"       "$(jq -r .error "$TMP/resp")" "bad model"
check "send: empty message is 400" "$(post "$TOKEN" /api/dispatch/send "{\"id\":\"$DID\",\"message\":\"\"}")" 400
check "send: bad id is 400"        "$(post "$TOKEN" /api/dispatch/send '{"id":"nope","message":"x"}')" 400
check "send: no token is 403"      "$(post wrong /api/dispatch/send "{\"id\":\"$DID\",\"message\":\"x\"}")" 403
check "dispatch start is gone"     "$(post "$TOKEN" /api/dispatch/start '{"goal":"p/t","agent":"codex","message":"go"}')" 404
check "stop answers ok"            "$(post "$TOKEN" /api/dispatch/stop "{\"id\":\"$DID\"}")" 200
check "stop with a turn: running not set" "$(jq -c . "$TMP/resp")" '{"ok":true}'
touch "$C/no-turn"
check "stop with no turn is 200"   "$(post "$TOKEN" /api/dispatch/stop "{\"id\":\"$DID\"}")" 200
check "stop with no turn: running false" "$(jq -c . "$TMP/resp")" '{"ok":true,"running":false}'
rm "$C/no-turn"
check "stop passes the id"         "$(tail -1 "$C/acc.args")" "dispatch --stop $DID"
code="$(post "$TOKEN" /api/dispatch/isolate "{\"id\":\"$DID\",\"isolated\":true}")"
check "isolate on answers ok"      "$code" 200
check "isolate on passes on"       "$(tail -1 "$C/acc.args")" "dispatch --isolate $DID on"
check "isolate on body"            "$(jq -c . "$TMP/resp")" '{"ok":true}'
post "$TOKEN" /api/dispatch/isolate "{\"id\":\"$DID\",\"isolated\":false}" >/dev/null
check "isolate off passes off"     "$(tail -1 "$C/acc.args")" "dispatch --isolate $DID off"
code="$(post "$TOKEN" /api/dispatch/isolate "{\"id\":\"$DID\",\"isolated\":\"on\"}")"
check "isolate: non-boolean is 400" "$code" 400
check "isolate: non-boolean error"  "$(jq -r .error "$TMP/resp")" "isolated must be true or false"
check "isolate: bad id is 400"     "$(post "$TOKEN" /api/dispatch/isolate '{"id":"nope","isolated":true}')" 400
check "state rows carry agent and isolated" "$(curl -s "http://127.0.0.1:$PORT/api/state" | jq -c '[.harness_sessions[] | select(.dispatch != null) | [.dispatch.id[-1:], .dispatch.agent, .dispatch.isolated]] | sort')" '[["1","claude",false],["2","codex",true],["3","claude",true]]'
# the server migrates dispatches from before chats at start: one chat per goal
check "start migrates old dispatches into chats" "$(curl -s "http://127.0.0.1:$PORT/api/state" | jq -c '[.sessions[] | [.project, .title, .goals]] | sort')" '[["p","t",["p/t"]],["p","u",["p/u"]]]'
check "migrated rows carry their chat id" "$(curl -s "http://127.0.0.1:$PORT/api/state" | jq -c '[.harness_sessions[] | select(.dispatch != null) | (.dispatch.chat_id | type)] | unique')" '["string"]'
check "start: no migration error" "$(curl -s "http://127.0.0.1:$PORT/api/state" | jq -c '[.errors[] | select(test("migrat"))]')" '[]'
# chat API: the stub writes the chat and its dispatch; the server reads them back
CID=dddddddd-0000-0000-0000-000000000001
# a send that fails after the create: the error names the chat (the next new rewrites it)
code="$(post "$TOKEN" /api/session/new '{"project":"p","agent":"claude","message":"fail"}')"
check "chat new: a failed send is 409" "$code" 409
check "chat new: a failed send names the chat" "$(jq -c '[.error, .id]' "$TMP/resp")" "[\"acc: claude is not on PATH\",\"$CID\"]"
code="$(post "$TOKEN" /api/session/new '{"project":"p","goals":["p/t","p/u"],"agent":"claude","model":"m1","message":"-go"}')"
check "chat new answers 200"       "$code" 200
check "chat new returns the chat id" "$(jq -r .id "$TMP/resp")" "$CID"
check "chat new passes each goal"  "$(grep '^session new' "$C/acc.args" | tail -1)" "session new p --goal p/t --goal p/u"
post "$TOKEN" /api/session/new '{"project":"p","agent":"claude","message":"go","follows":"'"$CID"'"}' >/dev/null
check "chat new passes the followed session" "$(grep '^session new' "$C/acc.args" | tail -1)" "session new p --follows $CID"
check "chat new: bad followed session is 400" "$(post "$TOKEN" /api/session/new '{"project":"p","agent":"claude","message":"x","follows":"-x"}')" 400
post "$TOKEN" /api/session/new '{"project":"p","goals":["p/t","p/u"],"agent":"claude","model":"m1","message":"-go"}' >/dev/null
check "chat new then sends"        "$(tail -1 "$C/acc.args")" "session send $CID --agent claude --model m1 -- -go"
check "chat new: no message is 400" "$(post "$TOKEN" /api/session/new '{"project":"p","agent":"claude","message":""}')" 400
check "chat new: no agent is 400"  "$(post "$TOKEN" /api/session/new '{"project":"p","message":"x"}')" 400
check "chat new: bad goal is 400"  "$(post "$TOKEN" /api/session/new '{"project":"p","goals":["-x"],"agent":"claude","message":"x"}')" 400
check "GET chat: one session, two goals" "$(curl -s "http://127.0.0.1:$PORT/api/session?id=$CID" | jq -c '[(.sessions | length), [.goals[].goal], .chat.chat_id[-1:], .sessions[0].meta.dispatch_id[-1:], (.sessions[0].items | length)]')" '[1,["p/t","p/u"],"1","1",1]'
check "GET chat: bad id is 400"    "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/session?id=../x")" 400
check "GET chat: unknown id is 404" "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/session?id=dddddddd-0000-0000-0000-0000000000ff")" 404
check "state lists the chat"       "$(curl -s "http://127.0.0.1:$PORT/api/state" | jq -c --arg c "$CID" '[.sessions[] | select(.id == $c) | [.id[-1:], .project, .state, .goals, .agents]]')" '[["1","p","waiting",["p/t","p/u"],["claude"]]]'
waiting() { curl -s "http://127.0.0.1:$PORT/api/waiting" | jq '.waiting | length'; }
n="$(waiting)"
check "waiting: counts as the state does" "$n" "$(curl -s "http://127.0.0.1:$PORT/api/state" | jq '[.sessions[] | select((.archived | not) and .snoozed_until == null and (.state == "waiting" or .state == "needs-you"))] | length')"
CM="$C/.state/sessions/$CID/meta.json"
cp "$CM" "$TMP/meta.keep"
jq '.snoozed_at = "2099-01-01T00:00:00Z" | .snoozed_until = "2099-01-02T00:00:00Z"' "$TMP/meta.keep" >"$CM"
check "waiting: a snoozed chat is out" "$(waiting)" "$((n - 1))"
jq '.archived_at = "2099-01-01T00:00:00Z"' "$TMP/meta.keep" >"$CM"
check "waiting: an archived chat is out" "$(waiting)" "$((n - 1))"
cp "$TMP/meta.keep" "$CM"
check "state: the session names its chat" "$(curl -s "http://127.0.0.1:$PORT/api/state" | jq -c --arg c "$CID" '[.harness_sessions[] | select(.dispatch.chat_id == $c) | .dispatch.chat_id[-1:]]')" '["1"]'
code="$(post "$TOKEN" /api/session/send '{"id":"'"$CID"'","agent":"codex","message":"more"}')"
check "chat send passes the options" "$code" 200
check "chat send args"             "$(tail -1 "$C/acc.args")" "session send $CID --agent codex -- more"
# A long text with slashes and quotes goes on stdin whole, never as an argument (acc.ts argText).
long="$(printf 'show/hide "q" %.0s' $(seq 1 150))"
code="$(post "$TOKEN" /api/session/send "$(jq -nc --arg id "$CID" --arg m "$long" '{id: $id, agent: "claude", message: $m}')")"
check "chat send: long text answers 200" "$code" 200
check "chat send: long text arrives whole" "$(tail -1 "$C/acc.args")" "session send $CID --agent claude -- $long"
check "chat send: the text is not an argument" "$(tail -1 "$C/acc.raw")" "-"
check "chat send: bad id is 400"   "$(post "$TOKEN" /api/session/send '{"id":"--x","agent":"claude","message":"x"}')" 400
code="$(post "$TOKEN" /api/session/attach '{"id":"'"$CID"'","goal":"p/t"}')"
check "chat attach answers 200" "$code" 200
check "chat attach args"           "$(tail -1 "$C/acc.args")" "session attach $CID p/t"
code="$(post "$TOKEN" /api/session/attach '{"id":"'"$CID"'","goal":"p/bad"}')"
check "chat attach: bad goal is 400" "$code" 400
check "chat attach: the CLI line"  "$(jq -r .error "$TMP/resp")" "acc: no such goal: p/bad"
code="$(post "$TOKEN" /api/session/attach '{"id":"'"$CID"'","goal":"--x"}')"
check "chat attach: option-like goal is 400" "$code" 400
code="$(post "$TOKEN" /api/session/detach '{"id":"'"$CID"'","goal":"p/t"}')"
check "chat detach answers 200" "$code" 200
check "chat detach args"           "$(tail -1 "$C/acc.args")" "session detach $CID p/t"
code="$(post "$TOKEN" /api/session/rename '{"id":"'"$CID"'","title":"-Fix it"}')"
check "chat rename answers 200" "$code" 200
check "chat rename args"           "$(tail -1 "$C/acc.args")" "session rename $CID -- -Fix it"
code="$(post "$TOKEN" /api/session/rename '{"id":"'"$CID"'","title":" "}')"
check "chat rename: empty title is 400" "$code" 400
code="$(post "$TOKEN" /api/session/rename '{"id":"'"$CID"'","auto":true}')"
check "chat rename auto answers 200" "$code" 200
check "chat rename auto args"      "$(tail -1 "$C/acc.args")" "session rename $CID --auto"
code="$(post "$TOKEN" /api/session/archive '{"ids":["'"$CID"'","s-2"],"archived":true}')"
check "chat archive answers 200" "$code" 200
check "chat archive args"          "$(tail -1 "$C/acc.args")" "session archive $CID s-2"
code="$(post "$TOKEN" /api/session/archive '{"ids":["'"$CID"'"],"archived":false}')"
check "chat unarchive args"        "$(tail -1 "$C/acc.args")" "session unarchive $CID"
code="$(post "$TOKEN" /api/session/archive '{"ids":["'"$CID"'"]}')"
check "chat archive: no archived is 400" "$code" 400
check "chat archive: no ids is 400" "$(post "$TOKEN" /api/session/archive '{"ids":[],"archived":true}')" 400
check "chat archive: an id that starts with - is 400" "$(post "$TOKEN" /api/session/archive '{"ids":["--x"],"archived":true}')" 400
until="$(node -e 'console.log(new Date(Date.now() + 3600e3).toISOString())')"
code="$(post "$TOKEN" /api/session/snooze '{"ids":["'"$CID"'"],"until":"'"$until"'"}')"
check "chat snooze answers 200" "$code" 200
check "chat snooze args"           "$(tail -1 "$C/acc.args")" "session snooze --until $until $CID"
code="$(post "$TOKEN" /api/session/snooze '{"ids":["'"$CID"'"],"until":null}')"
check "chat unsnooze answers 200" "$code" 200
check "chat unsnooze args"         "$(tail -1 "$C/acc.args")" "session unsnooze $CID"
check "chat snooze: a past time is 400" "$(post "$TOKEN" /api/session/snooze '{"ids":["'"$CID"'"],"until":"2020-01-01T00:00:00Z"}')" 400
check "chat snooze: an unreadable time is 400" "$(post "$TOKEN" /api/session/snooze '{"ids":["'"$CID"'"],"until":"junk"}')" 400
check "chat snooze: a refused time runs nothing" "$(tail -1 "$C/acc.args")" "session unsnooze $CID"
code="$(post "$TOKEN" /api/session/delete '{"id":"dddddddd-0000-0000-0000-0000000000aa"}')"
check "chat delete answers 200" "$code" 200
check "chat delete args"           "$(tail -1 "$C/acc.args")" "session rm dddddddd-0000-0000-0000-0000000000aa"
code="$(post "$TOKEN" /api/session/delete '{"id":"dddddddd-0000-0000-0000-0000000000bb"}')"
check "chat delete: a running turn is 409" "$code" 409
check "chat delete: the CLI line"  "$(jq -r .error "$TMP/resp")" "acc: a turn is running in this session; stop it first"
check "chat delete: bad id is 400" "$(post "$TOKEN" /api/session/delete '{"id":"--x"}')" 400
# terminal sessions: adopt runs the CLI; take over without a terminal session changes nothing
code="$(post "$TOKEN" /api/session/takeover '{"id":"'"$CID"'"}')"
check "chat takeover: no terminal session is 409" "$code:$(jq -r .error "$TMP/resp")" "409:The session does not run in a terminal"
check "chat takeover: bad id is 400" "$(post "$TOKEN" /api/session/takeover '{"id":"--x"}')" 400
check "chat takeover: unknown chat is 404" "$(post "$TOKEN" /api/session/takeover '{"id":"dddddddd-0000-0000-0000-0000000000ff"}')" 404
# files API: read, search, and save inside the chat's project
mkdir -p "$C/projects/p/goals" "$C/projects/p/notes" "$C/projects/p/code/r/main" "$C/projects/q"
printf -- '---\nstatus: active\n---\nBody\n' >"$C/projects/p/goals/t.md"
printf -- '---\nslug: p\n---\n' >"$C/projects/p/PROJECT.md"
printf 'one\n' >"$C/projects/p/notes/n.md"
printf 'main\n' >"$C/projects/p/code/r/main/f.md"
printf 'secret\n' >"$C/projects/q/s.md"
ln -s "$C/projects/q/s.md" "$C/projects/p/notes/link.md"
printf '\000\001' >"$C/projects/p/notes/bin.md"
head -c 1100000 /dev/zero | tr '\0' a >"$C/projects/p/notes/big.md"
get() { curl -s -o "$TMP/resp" -w "%{http_code}" "http://127.0.0.1:$PORT$1"; }
FQ="/api/file?session=$CID&path="
check "GET file: reads a goal file" "$(get "${FQ}projects/p/goals/t.md")" 200
check "GET file: the text"        "$(jq -r .text "$TMP/resp" | head -1)" "---"
M1="$(jq .mtime "$TMP/resp")"
check "GET file: outside the project is 400" "$(get "${FQ}projects/q/s.md")" 400
check "GET file: dot-dot is 400"  "$(get "${FQ}projects/p/../q/s.md")" 400
check "GET file: a symlink out is 400" "$(get "${FQ}projects/p/notes/link.md")" 400
check "GET file: over 1 MiB is 413" "$(get "${FQ}projects/p/notes/big.md")" 413
check "GET file: binary is 415"   "$(get "${FQ}projects/p/notes/bin.md")" 415
check "GET file: bad chat id is 400" "$(get "/api/file?session=--x&path=projects/p/notes/n.md")" 400
# Text in another encoding reads, read only; an image and any other file come raw.
printf 'caf\351\n' >"$C/projects/p/notes/latin.txt"
printf '\377\376h\000i\000' >"$C/projects/p/notes/u16.txt"
printf '\211PNG\r\n\032\n' >"$C/projects/p/notes/pic.png"
printf '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' >"$C/projects/p/notes/x.svg"
check "GET file: Latin-1 text reads" "$(get "${FQ}projects/p/notes/latin.txt")" 200
check "GET file: Latin-1 text and encoding" "$(jq -c '[.text, .encoding]' "$TMP/resp")" '["café\n","windows-1252"]'
get "${FQ}projects/p/notes/u16.txt" >/dev/null
check "GET file: UTF-16 with a BOM" "$(jq -c '[.text, .encoding]' "$TMP/resp")" '["hi","utf-16le"]'
get "${FQ}projects/p/notes/n.md" >/dev/null
check "GET file: UTF-8 says so" "$(jq -r .encoding "$TMP/resp")" "utf-8"
rawh() { curl -s -D - -o "$TMP/raw" "http://127.0.0.1:$PORT/api/file/raw?session=$CID&path=$1" | tr -d '\r'; }
h="$(rawh projects/p/notes/pic.png)"
check "GET raw: an image shows inline" "$(grep -i '^content-type:' <<<"$h") | $(grep -ci '^content-disposition: inline' <<<"$h")" "Content-Type: image/png | 1"
check "GET raw: the bytes" "$(cmp -s "$TMP/raw" "$C/projects/p/notes/pic.png" && echo same)" "same"
h="$(rawh projects/p/notes/x.svg)"
check "GET raw: an SVG is sandboxed" "$(grep -i '^content-security-policy:' <<<"$h" | grep -c 'sandbox; default-src')" 1
h="$(rawh projects/p/notes/bin.md)"
check "GET raw: other files download" "$(grep -i '^content-type:' <<<"$h") | $(grep -ci '^content-disposition: attachment' <<<"$h")" "Content-Type: application/octet-stream | 1"
check "GET raw: outside the project is 400" "$(get "/api/file/raw?session=$CID&path=projects/q/s.md")" 400
check "GET raw: a symlink out is 400" "$(get "/api/file/raw?session=$CID&path=projects/p/notes/link.md")" 400
LM="$(node -e 'console.log(require("fs").statSync(process.argv[1]).mtimeMs)' "$C/projects/p/notes/latin.txt")"
check "save: a file that is not UTF-8 is 415" "$(post "$TOKEN" /api/file/save "{\"session\":\"$CID\",\"path\":\"projects/p/notes/latin.txt\",\"text\":\"x\",\"mtime\":$LM}")" 415
check "save: the file stays as it was" "$(printf 'caf\351\n' | cmp -s - "$C/projects/p/notes/latin.txt" && echo same)" "same"
check "GET file: unknown chat is 404" "$(get "/api/file?session=dddddddd-0000-0000-0000-0000000000ff&path=projects/p/notes/n.md")" 404
check "GET chat files: answers 200" "$(get "/api/session/files?id=$CID")" 200
check "GET chat files: docs"      "$(jq -c '[.docs[0], .docs[-1], (.groups | length)]' "$TMP/resp")" '["projects/p/goals/t.md","projects/p/PROJECT.md",0]'
check "GET chat search: answers 200" "$(get "/api/session/search?id=$CID&q=NOTES/N.MD")" 200
check "GET chat search: finds the note" "$(jq -c .paths "$TMP/resp")" '["projects/p/notes/n.md"]'
NF=projects/p/notes/n.md
code="$(post "$TOKEN" /api/file/save "{\"session\":\"$CID\",\"path\":\"$NF\",\"text\":\"two\\n\",\"mtime\":$(node -e 'console.log(require("fs").statSync(process.argv[1]).mtimeMs)' "$C/$NF")}")"
check "save: answers 200"         "$code" 200
check "save: the file has the text" "$(cat "$C/$NF")" "two"
M2="$(jq .mtime "$TMP/resp")"
code="$(post "$TOKEN" /api/file/save "{\"session\":\"$CID\",\"path\":\"$NF\",\"text\":\"three\\n\",\"mtime\":1}")"
check "save: a stale mtime is 409" "$code" 409
check "save: the 409 text"        "$(jq -r .error "$TMP/resp")" "This file changed since you opened it"
check "save: the stale save left the file" "$(cat "$C/$NF")" "two"
code="$(post "$TOKEN" /api/file/save "{\"session\":\"$CID\",\"path\":\"projects/p/code/r/main/f.md\",\"text\":\"x\",\"mtime\":1}")"
check "save: into main is 403"    "$code" 403
check "save: main is unchanged"   "$(cat "$C/projects/p/code/r/main/f.md")" "main"
code="$(post "$TOKEN" /api/file/save "{\"session\":\"$CID\",\"path\":\"projects/p/notes/link.md\",\"text\":\"x\",\"mtime\":1}")"
check "save: through a symlink out is 403" "$code" 403
check "save: the other project is unchanged" "$(cat "$C/projects/q/s.md")" "secret"
code="$(post "$TOKEN" /api/file/save "{\"session\":\"$CID\",\"path\":\"projects/p/../q/s.md\",\"text\":\"x\",\"mtime\":1}")"
check "save: dot-dot is 403"      "$code" 403
check "save: no token is 403"     "$(post wrong /api/file/save "{\"session\":\"$CID\",\"path\":\"$NF\",\"text\":\"x\",\"mtime\":1}")" 403
check "save: a missing mtime is 400" "$(post "$TOKEN" /api/file/save "{\"session\":\"$CID\",\"path\":\"$NF\",\"text\":\"x\"}")" 400
kill "$srv"; wait "$srv" 2>/dev/null

# page actions run as the user, even when the server started inside an agent's
# turn: the server strips ACC_AGENT, ACC_CHAT, and ACC_GOAL from the real acc.
C2="$TMP/center2"
mkdir -p "$C2/bin" "$C2/dashboard" "$C2/projects/p/goals"
no_summarizer "$C2"
cp -R "$ROOT/dashboard/server" "$C2/dashboard/"
ln -s "$ROOT/dashboard/web-src" "$C2/dashboard/web-src"
cp "$ROOT/bin/acc" "$C2/bin/acc"
echo "name=sandbox2" >"$C2/.control-center"
printf -- '---\nslug: p\n---\n' >"$C2/projects/p/PROJECT.md"
printf -- '---\nstatus: active\n---\n' >"$C2/projects/p/goals/t.md"
CID2="$("$C2/bin/acc" chat new p)"
ACC_AGENT=claude ACC_CHAT="$CID2" ACC_GOAL=p/t \
  node "$C2/dashboard/server/main.ts" --root "$C2" --port "$PORT" --no-network >"$TMP/env.log" 2>&1 &
srv=$!
for _ in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/state" && break; sleep 0.2; done
TOKEN="$(curl -s "http://127.0.0.1:$PORT/" | sed -n 's/.*name="cc-token" content="\([^"]*\)".*/\1/p')"
check "page attach in an agent's env answers 200" "$(post "$TOKEN" /api/session/attach '{"id":"'"$CID2"'","goal":"p/t"}')" 200
check "page attach is by the user" "$(jq -c '[.events[] | [.type, .goal, .by]]' "$C2/.state/sessions/$CID2/meta.json")" '[["attach","p/t","user"]]'
kill "$srv"; wait "$srv" 2>/dev/null

# the server runs the acc of its own checkout against the center it serves. The
# center's bin/acc can be older code (main, while the server runs a branch) that
# does not read text from stdin; it must not run. Here it writes a marker.
C5="$TMP/center5"
mkdir -p "$C5/bin" "$C5/projects/p/goals"
no_summarizer "$C5"
printf '#!/usr/bin/env bash\ntouch "$(dirname "$0")/../ran-center-acc"\n' >"$C5/bin/acc"; chmod +x "$C5/bin/acc"
echo "name=sandbox5" >"$C5/.control-center"
printf -- '---\nslug: p\n---\n' >"$C5/projects/p/PROJECT.md"
CID5="$(ACC_CENTER_ROOT="$C5" "$C2/bin/acc" chat new p)"
node "$C2/dashboard/server/main.ts" --root "$C5" --port "$PORT" --no-network >"$TMP/c5.log" 2>&1 &
srv=$!
for _ in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/state" && break; sleep 0.2; done
TOKEN="$(curl -s "http://127.0.0.1:$PORT/" | sed -n 's/.*name="cc-token" content="\([^"]*\)".*/\1/p')"
check "own acc: rename answers 200" "$(post "$TOKEN" /api/session/rename '{"id":"'"$CID5"'","title":"Fix the slash / bug"}')" 200
check "own acc: the title arrives, not a dash" "$(jq -r .title "$C5/.state/sessions/$CID5/meta.json")" "Fix the slash / bug"
check "own acc: the center's acc did not run" "$([ -e "$C5/ran-center-acc" ] && echo ran || echo no)" no
settings_rule() { curl -s "http://127.0.0.1:$PORT/api/settings" | jq -c .queue.snooze_rule; }
check "snooze rule: none at first"   "$(settings_rule)" null
check "snooze rule: POST answers 200" "$(post "$TOKEN" /api/settings/queue '{"snooze_rule":"mon10"}')" 200
check "snooze rule: GET returns it"  "$(settings_rule)" '"mon10"'
post "$TOKEN" /api/settings/queue '{"snooze_rule":{"at":"2026-12-28T09:00:00.000Z"}}' >/dev/null
check "snooze rule: a chosen time round-trips" "$(settings_rule)" '{"at":"2026-12-28T09:00:00.000Z"}'
check "snooze rule: a bad rule is 400" "$(post "$TOKEN" /api/settings/queue '{"snooze_rule":"2h"}')" 400
check "snooze rule: no rule is 400"  "$(post "$TOKEN" /api/settings/queue '{}')" 400
check "snooze rule: a bad body keeps the rule" "$(settings_rule)" '{"at":"2026-12-28T09:00:00.000Z"}'
kill "$srv"; wait "$srv" 2>/dev/null

[ "$fail" = 0 ] && echo "PASS" || { echo "FAIL"; exit 1; }
