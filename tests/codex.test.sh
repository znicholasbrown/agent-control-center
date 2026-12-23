#!/usr/bin/env bash
# Tests for the Codex adapters (bin/adapters/codex-session.sh and
# codex-pretooluse.sh). Codex is not needed: the tests feed hand-built hook
# payloads that follow the Codex hooks documentation.
# Run: tests/codex.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/codex-test.$$"
C="$TMP/center"
trap 'rm -rf "$TMP"' EXIT
command -v jq >/dev/null 2>&1 || { echo "  SKIP    jq missing"; exit 0; }

mkdir -p "$C/bin/adapters"
cp "$ROOT/bin/guard-path.sh" "$C/bin/"
cp "$ROOT/bin/adapters/"*.sh "$C/bin/adapters/"
echo "name=sandbox" >"$C/.control-center"
mkdir -p "$C/projects/demo/code/repo/main" "$C/projects/demo/code/repo/task-a" \
         "$C/projects/other/code/x/task-d" "$C/projects/other/code/x/main"
DEMO="$C/projects/demo"
WT="$DEMO/code/repo/task-a"
# Another project's main is read-only; its goal worktrees are writable.
OTHER_FILE="$C/projects/other/code/x/main/f.txt"
OTHER_WT_FILE="$C/projects/other/code/x/task-d/f.txt"

fail=0
check() { if eval "$2"; then echo "  ok      $1"; else echo "  FAIL    $1"; fail=1; fi; }

# --- session adapter -------------------------------------------------------
SESS="$C/bin/adapters/codex-session.sh"
ev() {  # json
  jq -nc --arg c "$DEMO" '{session_id:"cx-1",cwd:$c,model:"m",transcript_path:"/t"} + '"$1" | "$SESS"
}
state() { jq -r .state "$C/.state/harness-sessions/cx-1.json"; }

ev '{hook_event_name:"SessionStart",source:"startup"}'
check "SessionStart is idle" '[ "$(state)" = idle ]'
ev '{hook_event_name:"UserPromptSubmit",prompt:"fix it"}'
check "UserPromptSubmit is working" '[ "$(state)" = working ]'
out="$(ev '{hook_event_name:"PermissionRequest",tool_name:"Bash",tool_input:{description:"Run npm test"}}')"
check "PermissionRequest is needs-you" '[ "$(state)" = needs-you ]'
check "PermissionRequest notification" '[ "$(jq -r .notification "$C/.state/harness-sessions/cx-1.json")" = "Run npm test" ]'
check "PermissionRequest prints nothing" '[ -z "$out" ]'
ev '{hook_event_name:"PostToolUse",tool_name:"Bash"}'
check "PostToolUse is working" '[ "$(state)" = working ]'
ev '{hook_event_name:"PreCompact"}'
check "PreCompact counts a compaction" '[ "$(jq -r .compactions "$C/.state/harness-sessions/cx-1.json")" = 1 ]'
ev '{hook_event_name:"PermissionRequest",tool_name:"apply_patch",tool_input:{}}'
check "notification falls back to tool name" '[ "$(jq -r .notification "$C/.state/harness-sessions/cx-1.json")" = apply_patch ]'
ev '{hook_event_name:"Stop",last_assistant_message:"Done."}'
check "Stop is waiting" '[ "$(state)" = waiting ]'
R="$C/.state/harness-sessions/cx-1.json"
check "record has agent codex" '[ "$(jq -r .agent "$R")" = codex ]'
check "record has last_message" '[ "$(jq -r .last_message "$R")" = "Done." ]'
check "record has resume command" '[ "$(jq -r .resume_command "$R")" = "cd $DEMO && codex resume cx-1" ]'
jq -nc --arg c "$DEMO/my dir" '{session_id:"cx-3",cwd:$c,hook_event_name:"SessionStart",source:"startup"}' | "$SESS"
check "resume command quotes a folder with a space" \
  '[ "$(jq -r .resume_command "$C/.state/harness-sessions/cx-3.json")" = "cd '"'"'$DEMO/my dir'"'"' && codex resume cx-3" ]'
check "context file" '[ "$(cat "$C/.state/session-context/cx-1.txt")" = "$(printf "User: fix it\n\nAgent: Done.")" ]'
ev '{hook_event_name:"SessionEnd",reason:"other"}'
check "SessionEnd records end reason other" '[ "$(jq -r .end_reason "$R")" = other ] && [ "$(jq -r .ended_at "$R")" != null ]'
check "bad input exits 0 silently" '[ -z "$(echo "not json" | "$SESS" 2>&1)" ] && echo "not json" | "$SESS"'
check "outside-center session writes nothing" '
  jq -nc "{session_id:\"cx-2\",cwd:\"/\",hook_event_name:\"SessionStart\"}" | "$SESS"; [ ! -e "$C/.state/harness-sessions/cx-2.json" ]'

# --- guard adapter ---------------------------------------------------------
PRE="$C/bin/adapters/codex-pretooluse.sh"
pre() {  # json -> sets rc, err
  err="$(jq -nc --arg c "$DEMO" '{cwd:$c,hook_event_name:"PreToolUse"} + '"$1" | "$PRE" 2>&1 >/dev/null)"; rc=$?
}
pre "$(jq -nc --arg p "$DEMO/code/repo/main/x" '{tool_name:"Bash",tool_input:{command:("cat > " + $p)}}')"
check "Bash write to main is blocked" '[ $rc = 2 ] && [[ "$err" == "BLOCKED by control-center guard:"* ]]'
pre '{"tool_name":"Bash","tool_input":{"command":"ls"}}'
check "harmless Bash is allowed" '[ $rc = 0 ]'
patch="$(printf '*** Begin Patch\n*** Update File: %s/code/repo/task-a/a.txt\n@@\n-a\n+b\n*** Update File: %s\n@@\n-a\n+b\n*** End Patch' "$DEMO" "$OTHER_FILE")"
pre "$(jq -nc --arg p "$patch" '{tool_name:"apply_patch",tool_input:{command:$p}}')"
check "apply_patch into another project's main is blocked" '[ $rc = 2 ] && [[ "$err" == "BLOCKED by control-center guard:"* ]]'
patch="$(printf '*** Begin Patch\n*** Add File: %s/code/repo/task-a/n.txt\n+x\n*** Delete File: %s/code/repo/task-a/a.txt\n*** Update File: code/repo/task-a/b.txt\n*** Move to: %s/code/repo/task-a/c.txt\n*** End Patch' "$DEMO" "$DEMO" "$DEMO")"
pre "$(jq -nc --arg p "$patch" '{tool_name:"apply_patch",tool_input:{command:$p}}')"
check "apply_patch inside own worktree is allowed" '[ $rc = 0 ]'
patch="$(printf '*** Begin Patch\n*** Update File: %s/code/repo/task-a/a.txt\n*** Move to: %s\n*** End Patch' "$DEMO" "$OTHER_FILE")"
pre "$(jq -nc --arg p "$patch" '{tool_name:"apply_patch",tool_input:{command:$p}}')"
check "apply_patch Move to another project's main is blocked" '[ $rc = 2 ]'
patch="$(printf '*** Begin Patch\n*** Update File: %s\n@@\n-a\n+b\n*** End Patch' "$OTHER_WT_FILE")"
pre "$(jq -nc --arg p "$patch" '{tool_name:"apply_patch",tool_input:{command:$p}}')"
check "apply_patch into another project's worktree is allowed" '[ $rc = 0 ]'
cmdp="$(printf "apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: %s/code/repo/main/x\n+x\n*** End Patch\nEOF" "$DEMO")"
pre "$(jq -nc --arg p "$cmdp" '{tool_name:"Bash",tool_input:{command:$p}}')"
check "Bash heredoc apply_patch into main is blocked" '[ $rc = 2 ] && [[ "$err" == "BLOCKED by control-center guard:"* ]]'
cmdp="$(printf "apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: %s/code/repo/task-a/n.txt\n+x\n*** End Patch\nEOF" "$DEMO")"
pre "$(jq -nc --arg p "$cmdp" '{tool_name:"Bash",tool_input:{command:$p}}')"
check "Bash heredoc apply_patch into own worktree is allowed" '[ $rc = 0 ]'
pre '{"tool_name":"mcp__x__y","tool_input":{}}'
check "MCP tool is allowed" '[ $rc = 0 ]'

# a broken guard fails open: exit 0 with a warning, never the deny code
printf '#!/usr/bin/env bash\nexit 3\n' >"$C/bin/guard-path.sh"
pre '{"tool_name":"Bash","tool_input":{"command":"ls"}}'
check "guard crash does not block" '[ $rc != 2 ]'

exit $fail
