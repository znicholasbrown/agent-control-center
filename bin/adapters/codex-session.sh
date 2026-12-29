#!/usr/bin/env bash
# Codex session registry hook.
#
# Registered by link.sh for SessionStart, UserPromptSubmit, PostToolUse,
# PermissionRequest, Stop, PreCompact, and SessionEnd. This script translates
# each Codex event into a neutral event and pipes it to session-record.sh,
# which owns the session record (.state/harness-sessions/<session_id>.json; format in
# bin/adapters/SESSION-RECORD.md).
#
# After a tool call in a turn that the status page runs (ACC_DISPATCH), it
# gives Codex the messages that the user sent during the turn. Otherwise it
# prints nothing on stdout, so a PermissionRequest hook leaves Codex's
# normal approval prompt in place. The hook never blocks or fails the
# session: every error path exits 0 with no output.
set -u

[ -n "${ACC_SUMMARIZER:-}" ] && exit 0

CC_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
command -v jq >/dev/null 2>&1 || exit 0

input="$(cat)"
{
  IFS=$'\t' read -r sid kind cwd sub
  IFS= read -r neutral
} < <(jq -r '
  def kind: {SessionStart: "start", UserPromptSubmit: "prompt", PostToolUse: "tool",
             PermissionRequest: "ask", PreCompact: "compact", Stop: "stop",
             SessionEnd: "end"}[.hook_event_name // ""];
  kind as $k
  | [.session_id // "", $k // "", .cwd // "", .agent_id // ""],
    ({agent: "codex", session_id: .session_id, cwd: .cwd, event: $k,
      prompt: .prompt,
      notification: (if $k == "ask" then (.tool_input.description // .tool_name) else null end),
      message: (if $k == "stop" then .last_assistant_message else null end),
      source: .source, transcript_path: .transcript_path,
      reason: "other",
      resume_command: ("cd " + ((.cwd // "") | (if test("^[A-Za-z0-9_./+-]+$") then . else @sh end)) + " && codex resume " + (.session_id // ""))})
  | if type == "array" then @tsv else tojson end
' <<<"$input" 2>/dev/null)
[ -n "$sid" ] && [ -n "$kind" ] || exit 0
case "$sid" in *[!A-Za-z0-9-]*) exit 0 ;; esac
case "${cwd:-}/" in "$CC_ROOT"/*) ;; *) exit 0 ;; esac

# When the agent stops, save the last prompt and its reply for the status
# page: .state/session-context/<id>.txt. The prompt comes from the record
# that earlier events wrote.
if [ "$kind" = "stop" ]; then
  reply="$(jq -r '.last_assistant_message // ""' <<<"$input" 2>/dev/null)"
  prompt="$(jq -r '.last_prompt // ""' "$CC_ROOT/.state/harness-sessions/$sid.json" 2>/dev/null)"
  if [ -n "$reply" ]; then
    cdir="$CC_ROOT/.state/session-context"
    mkdir -p "$cdir" 2>/dev/null
    ctmp="$cdir/$sid.txt.$$.tmp"
    {
      [ -n "$prompt" ] && printf 'User: %s\n\n' "$prompt"
      printf 'Agent: %s\n' "$(printf '%s' "$reply" | cut -c1-4000)"
    } >"$ctmp" 2>/dev/null && mv -f "$ctmp" "$cdir/$sid.txt" 2>/dev/null
    rm -f "$ctmp" 2>/dev/null
  fi
fi

"$(dirname "$0")/session-record.sh" --procs 'codex|codex-.*' --from "$PPID" <<<"$neutral"

# A subagent's tool call has an agent id: the messages are for the main agent.
# Most calls find no message, so look before starting Node.
if [ "$kind" = tool ] && [ -z "$sub" ] && [ -n "${ACC_DISPATCH:-}" ]; then
  case "$ACC_DISPATCH" in *[!0-9a-f-]*) exit 0 ;; esac
  if grep -q '"now":true' "$CC_ROOT/.state/dispatch/$ACC_DISPATCH/queue.jsonl" 2>/dev/null; then
    "$CC_ROOT/bin/acc" dispatch --take "$ACC_DISPATCH" "$sid" 2>/dev/null
  fi
fi
exit 0
