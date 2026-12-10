#!/usr/bin/env bash
# Tests for bin/dashboard start/stop/status in a sandbox center.
# Run: tests/dashboard.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/dashboard-test.$$"
C="$TMP/center"
D="$C/bin/dashboard"
trap '"$D" stop >/dev/null 2>&1; rm -rf "$TMP"' EXIT

mkdir -p "$C/bin" "$C/projects" "$C/dashboard"
cp -R "$ROOT/dashboard/server" "$ROOT/dashboard/web" "$C/dashboard/"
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

# idle: with no page polling, the server stops its periodic passes
node "$C/dashboard/server/main.ts" --root "$C" --port "$PORT" --no-network --local-every 1 --idle-after 2 >/dev/null 2>&1 &
srv=$!
for _ in $(seq 1 50); do curl -s "http://127.0.0.1:$PORT/api/state" | grep -q git_passes && break; sleep 0.2; done
sleep 3   # past idle-after: passes stop
n1="$(curl -s "http://127.0.0.1:$PORT/api/state" | jq .git_passes)"   # this poll wakes it
sleep 6   # keep polling off; at most the wake pass runs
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

[ "$fail" = 0 ] && echo "PASS" || { echo "FAIL"; exit 1; }
