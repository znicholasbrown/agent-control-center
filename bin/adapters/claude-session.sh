#!/usr/bin/env bash
# Claude Code session registry hook.
#
# Registered by link.sh for SessionStart, UserPromptSubmit, PostToolUse,
# Stop, Notification, PreCompact, and SessionEnd. This script translates each
# Claude Code event into a neutral event and pipes it to session-record.sh,
# which owns the session record (.state/harness-sessions/<session_id>.json; format in
# bin/adapters/SESSION-RECORD.md). bin/status and bin/dashboard read those
# files to show which sessions are working, waiting on you, or lost
# (ended without a SessionEnd: a crash, a closed terminal, a reboot).
#
# The hook never blocks or fails the session: every error path exits 0 with
# no output.
set -u

# The status page runs a summarizer command (often an agent CLI) on a
# session's recent messages. That run is not a session to record.
[ -n "${ACC_SUMMARIZER:-}" ] && exit 0

CC_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
command -v jq >/dev/null 2>&1 || exit 0

input="$(cat)"
# One jq call parses the Claude event and builds the neutral event. This runs
# after every tool call, so each process counts. It prints two lines: the
# fields this script needs, then the neutral event as JSON.
{
  IFS=$'\t' read -r sid kind cwd
  IFS= read -r neutral
} < <(jq -r '
  def kind: {SessionStart: "start", UserPromptSubmit: "prompt", PostToolUse: "tool",
             PreCompact: "compact", Stop: "stop", SessionEnd: "end", Notification: "ask"}[.hook_event_name // ""];
  # An idle reminder is not a request: it keeps the previous state (waiting).
  (if .hook_event_name == "Notification" and ((.notification_type // "") == "idle_prompt"
      or ((.message // "") | test("waiting for your input"; "i"))) then "note" else kind end) as $k
  | [.session_id // "", $k // "", .cwd // ""],
    ({agent: "claude", session_id: .session_id, cwd: .cwd, event: $k,
      prompt: .prompt, notification: (if $k == "ask" then .message else null end),
      source: .source, transcript_path: .transcript_path,
      reason: ({prompt_input_exit: "exited", clear: "cleared", logout: "logged-out"}[.reason // ""] // "other"),
      resume_command: ("cd " + ((.cwd // "") | (if test("^[A-Za-z0-9_./+-]+$") then . else @sh end)) + " && claude --resume " + (.session_id // ""))})
  | if type == "array" then @tsv else tojson end
' <<<"$input" 2>/dev/null)
[ -n "$sid" ] && [ -n "$kind" ] || exit 0
case "$sid" in *[!A-Za-z0-9-]*) exit 0 ;; esac

# Only record sessions that run inside this center. link.sh registers the
# hook once per center, so each center keeps its own registry.
case "${cwd:-}/" in "$CC_ROOT"/*) ;; *) exit 0 ;; esac

# When the agent stops (or asks for something), save its recent messages for
# the status page: .state/session-context/<id>.txt holds the last prompt, a
# few messages around it, and the agent's latest reply, as plain text. The
# server feeds that file to the configured summarizer, so the server never
# reads a Claude Code transcript itself. Read only the end of the transcript:
# it can be hundreds of megabytes.
last_message=""; agent_title=""
if [ "$kind" = "stop" ] || [ "$kind" = "ask" ] || [ "$kind" = "note" ]; then
  tpath="$(jq -r '.transcript_path // ""' <<<"$input" 2>/dev/null)"
  if [ -n "$tpath" ] && [ -f "$tpath" ]; then
    size="$(wc -c <"$tpath" 2>/dev/null | tr -d ' ')"
    out="$(tail -c 3000000 "$tpath" 2>/dev/null \
      | { if [ "${size:-0}" -gt 3000000 ]; then sed 1d; else cat; fi; } \
      | jq -Rnc '
        def text: .message.content
          | if type == "string" then . elif type == "array" then ([.[] | select(.type == "text") | .text] | join("\n")) else "" end;
        [inputs | fromjson? // empty] as $all
        # Claude Code names each session itself; keep its latest name as the title.
        | ([$all[] | select(.type == "ai-title") | .aiTitle | strings] | last // "") as $title
        | [$all[]
          | select(.isSidechain != true and (.type == "user" or .type == "assistant"))
          | {who: (if .type == "user" then "User" else "Agent" end), text: text}
          # Messages that start with "<" are injected, not typed or written.
          | select(.text != "" and (.text | test("^\\s*<") | not))]
        | (map(.who) | rindex("User")) as $u
        | (if $u == null then .[-8:] else .[:$u][-3:] + [.[$u]] + .[$u + 1:][-6:] end) as $m
        | ($m | length) as $n
        | {title: ($title | .[0:120]), last: ([$m[] | select(.who == "Agent")] | last | .text // "" | gsub("\\s+"; " ") | .[0:600]),
           context: ([$m | to_entries[] | .key as $k | .value.who + ": " + (.value.text | .[0:(if $k == $n - 1 then 4000 else 1200 end)])] | join("\n\n"))}
      ' 2>/dev/null)"
    if [ -n "$out" ]; then
      last_message="$(jq -r '.last' <<<"$out" 2>/dev/null)"
      agent_title="$(jq -r '.title' <<<"$out" 2>/dev/null)"
      cdir="$CC_ROOT/.state/session-context"
      mkdir -p "$cdir" 2>/dev/null
      ctmp="$cdir/$sid.txt.$$.tmp"
      if jq -r '.context' <<<"$out" >"$ctmp" 2>/dev/null && [ -s "$ctmp" ] \
        && ! cmp -s "$ctmp" "$cdir/$sid.txt"; then
        mv -f "$ctmp" "$cdir/$sid.txt" 2>/dev/null
      fi
      rm -f "$ctmp" 2>/dev/null
    fi
  fi
fi

# Hand the neutral event to the shared writer. The event goes on stdin: it
# can be long. The message and title come from the transcript read above.
if [ -n "$last_message" ] || [ -n "$agent_title" ]; then
  neutral="$(jq -c --arg m "$last_message" --arg t "$agent_title" '. + {message: $m, title: $t}' <<<"$neutral" 2>/dev/null)" || exit 0
fi
"$(dirname "$0")/session-record.sh" --procs 'claude|claude-code' --from "$PPID" <<<"$neutral"
exit 0
