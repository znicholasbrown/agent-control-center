#!/usr/bin/env bash
# Tests for agent sign-in from the status page (dashboard/server/login.ts):
# a real server, and stub claude and codex commands that print the recorded
# login output in tests/fixtures/login/. No test contacts a provider.
# Run: tests/login.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/login-test.$$"
C="$TMP/center"
srv=""
trap '[ -n "$srv" ] && kill "$srv" 2>/dev/null; rm -rf "$TMP"' EXIT

"$ROOT/dashboard/ensure-deps.sh" || exit 1   # the page's node modules
mkdir -p "$C/projects" "$TMP/stubs"
echo "name=sandbox" >"$C/.control-center"
export FIX="$ROOT/tests/fixtures/login" T="$TMP"
cat >"$TMP/stubs/claude" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  "auth status --json") echo '{"loggedIn": true, "email": "someone@example.com"}' ;;
  "auth login")
    echo "$$" >"$T/claude.pid"
    cat "$FIX/claude.txt"
    read -r code || exit 1
    [ "$code" = good ] && exit 0
    echo "Couldn't log in: That code wasn't accepted."; exit 1 ;;
esac
STUB
cat >"$TMP/stubs/codex" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  "login status") echo "Not logged in" >&2; exit 1 ;;
  "login --device-auth") cat "$FIX/codex.txt"; until [ -e "$T/approved" ]; do sleep 0.1; done ;;
esac
STUB
chmod +x "$TMP/stubs/"*
export PATH="$TMP/stubs:$PATH"
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN
export CODEX_API_KEY=secret-value

fail=0
check() {  # name got expected
  if [ "$2" = "$3" ]; then echo "  ok      $1"; else echo "  FAIL    $1 (expected '$3', got '$2')"; fail=1; fi
}
PORT="$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
node "$ROOT/dashboard/server/main.ts" --root "$C" --port "$PORT" --no-network >"$TMP/server.log" 2>&1 &
srv=$!
for _ in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/state" && break; sleep 0.2; done
TOKEN="$(curl -s "http://127.0.0.1:$PORT/" | sed -n 's/.*name="cc-token" content="\([^"]*\)".*/\1/p')"
post() { curl -s -o "$TMP/resp" -w "%{http_code}" -X POST -H "X-CC-Token: ${3-$TOKEN}" -H "Content-Type: application/json" \
  -d "$2" "http://127.0.0.1:$PORT/api/login/$1"; }
get() { jq -r "$1" "$TMP/resp"; }
# Read the login until the filter is true, for at most 5 s.
until_view() { for _ in $(seq 1 50); do post read "{\"agent\":\"$1\"}" >/dev/null; jq -e "$2" "$TMP/resp" >/dev/null && return 0; sleep 0.1; done; return 1; }
gone() { for _ in $(seq 1 30); do kill -0 "$1" 2>/dev/null || { echo gone; return; }; sleep 0.1; done; echo alive; }

check "no token is 403"              "$(post start '{"agent":"claude"}' wrong)" 403
check "an unknown agent is 400"      "$(post start '{"agent":"constructor"}')" 400
check "status names each CLI"        "$(post status '{}'; jq -c '[.agents[] | [.agent, .installed, .signed_in, .credential_var]]' "$TMP/resp")" '200[["claude",true,true,null],["codex",true,false,"CODEX_API_KEY"]]'
check "status holds no account data and no credential" "$(grep -cE 'example.com|secret-value' "$TMP/resp")" 0

post read '{"agent":"claude"}' >/dev/null
check "no login yet"                 "$(get .state)" none
check "a code with no login is 409"  "$(post code '{"agent":"claude","code":"good"}')" 409
check "start answers 200"            "$(post start '{"agent":"claude"}')" 200
until_view claude '.url != null'
check "claude: the link shows"       "$(get '[.state, .url, .takes_code] | join(" ")')" "running https://claude.ai/oauth/authorize?z-EXAMPLE true"
pid="$(cat "$TMP/claude.pid")"
post start '{"agent":"claude"}' >/dev/null
check "a second start keeps the login" "$(cat "$TMP/claude.pid")" "$pid"
check "a code of two lines is 400"   "$(post code '{"agent":"claude","code":"a\nb"}')" 400
post code '{"agent":"claude","code":"bad"}' >/dev/null
until_view claude '.state != "running"'
check "a rejected code fails with the CLI's line" "$(get '[.state, .error] | join(" ")')" "failed Couldn't log in: That code wasn't accepted."
post start '{"agent":"claude"}' >/dev/null
post code '{"agent":"claude","code":" good "}' >/dev/null
until_view claude '.state != "running"'
check "an accepted code is done, and the link is gone" "$(jq -c '[.state, .error, .url, (.ended_at | type)]' "$TMP/resp")" '["done",null,null,"string"]'

post start '{"agent":"codex"}' >/dev/null
until_view codex '.code != null'
check "codex: the link and code show" "$(get '[.url, .code, .takes_code] | join(" ")')" "https://auth.openai.com/codex/device ABCD-12345 false"
check "codex: the variable is named" "$(get .credential_var)" CODEX_API_KEY
check "codex takes no code"          "$(post code '{"agent":"codex","code":"x"}')" 400
touch "$TMP/approved"
until_view codex '.state != "running"'
check "codex: done when the CLI exits" "$(get .state)" done

rm "$TMP/claude.pid"
post start '{"agent":"claude"}' >/dev/null; until_view claude '.url != null'; pid="$(cat "$TMP/claude.pid")"
post cancel '{"agent":"claude"}' >/dev/null
check "cancel stops the login"       "$(get .state) $(gone "$pid")" "none gone"
post start '{"agent":"claude"}' >/dev/null; until_view claude '.url != null'; pid="$(cat "$TMP/claude.pid")"
kill "$srv"; wait "$srv" 2>/dev/null; srv=""
check "a stopped server stops the login" "$(gone "$pid")" gone
check "no link or code in the log or the records" "$(grep -rlE 'z-EXAMPLE|ABCD-12345|good' "$TMP/server.log" "$C" | wc -l | tr -d ' ')" 0

[ $fail = 0 ] && echo PASS
exit $fail
