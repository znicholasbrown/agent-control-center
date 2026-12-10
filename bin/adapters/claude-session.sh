#!/usr/bin/env bash
# Claude Code session registry hook.
#
# Registered by link.sh for SessionStart, UserPromptSubmit, PostToolUse,
# Stop, Notification, PreCompact, and SessionEnd. Each event updates one file,
# .state/sessions/<session_id>.json, in the center that contains the
# session's working directory. bin/status and bin/dashboard read these
# files to show which sessions are working, waiting on you, or lost
# (ended without a SessionEnd: a crash, a closed terminal, a reboot).
#
# The file records the Claude Code process id and its start time, so a
# reader can tell a live session from a dead one even after the pid is
# reused. The hook never blocks or fails the session: every error path
# exits 0 with no output.
set -u

# The status page runs a summarizer command (often an agent CLI) on a
# session's recent messages. That run is not a session to record.
[ -n "${ACC_SUMMARIZER:-}" ] && exit 0

CC_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
command -v jq >/dev/null 2>&1 || exit 0

input="$(cat)"
# One jq call: this runs after every tool call, so each process counts.
IFS=$'\t' read -r sid event cwd < <(jq -r '[.session_id // "", .hook_event_name // "", .cwd // ""] | @tsv' <<<"$input" 2>/dev/null)
[ -n "$sid" ] && [ -n "$event" ] || exit 0
case "$sid" in *[!A-Za-z0-9-]*) exit 0 ;; esac

# Only record sessions that run inside this center. link.sh registers the
# hook once per center, so each center keeps its own registry.
case "${cwd:-}/" in "$CC_ROOT"/*) ;; *) exit 0 ;; esac

dir="$CC_ROOT/.state/sessions"
mkdir -p "$dir" 2>/dev/null || exit 0
file="$dir/$sid.json"
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# Find the Claude Code process: walk up from our parent to the first
# process named "claude". Record it once, at the first event that finds it.
pid=""; started=""
if [ ! -f "$file" ] || [ "$event" = "SessionStart" ]; then
  p="$PPID"
  for _ in 1 2 3 4 5 6; do
    [ -n "$p" ] && [ "$p" -gt 1 ] 2>/dev/null || break
    comm="$(ps -o comm= -p "$p" 2>/dev/null)"
    case "$(basename "${comm:-x}")" in
      claude|claude-code) pid="$p"; started="$(ps -o lstart= -p "$p" 2>/dev/null)"; break ;;
    esac
    p="$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')"
  done
fi

# When the agent stops (or asks for something), save its recent messages for
# the status page: .state/session-context/<id>.txt holds the last prompt, a
# few messages around it, and the agent's latest reply, as plain text. The
# server feeds that file to the configured summarizer, so the server never
# reads a Claude Code transcript itself. Read only the end of the transcript:
# it can be hundreds of megabytes.
last_message=""; agent_title=""
if [ "$event" = "Stop" ] || [ "$event" = "Notification" ]; then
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

# Serialize writers for this session: tool events can overlap with Stop or
# SessionEnd. Wait up to ~1 s; break a lock older than 10 s (a crashed hook).
lock="$file.lock"
for _ in $(seq 1 40); do
  if mkdir "$lock" 2>/dev/null; then trap 'rmdir "$lock" 2>/dev/null' EXIT; break; fi
  m="$(stat -f %m "$lock" 2>/dev/null || stat -c %Y "$lock" 2>/dev/null || echo 0)"
  [ "$(( $(date +%s) - ${m:-0} ))" -gt 10 ] && rmdir "$lock" 2>/dev/null
  sleep 0.025
done

prev='{}'
[ -f "$file" ] && prev="$(cat "$file" 2>/dev/null || echo '{}')"
jq -e 'type == "object"' >/dev/null 2>&1 <<<"$prev" || prev='{}'

# The event arrives on stdin, not as an argument: PostToolUse events carry
# the tool output and can exceed the argument size limit.
tmp="$file.$$.tmp"
jq --argjson prev "$prev" \
  --arg now "$now" --arg event "$event" --arg pid "$pid" --arg started "$started" \
  --arg last_message "$last_message" --arg agent_title "$agent_title" '
  def clip(n): if type == "string" then (gsub("\\s+"; " ") | .[0:n]) else . end;
  . as $in
  | $prev
  # A late event after SessionEnd must not revive the session; only a resume does.
  | if (.ended_at != null and $event != "SessionStart") then . else
  .session_id = $in.session_id
  | .agent = "claude"
  | .cwd = $in.cwd
  | .transcript_path = ($in.transcript_path // .transcript_path)
  | .started_at //= $now
  | .last_activity = $now
  # An idle reminder is not a request: keep the previous state (waiting).
  | ($event == "Notification" and (($in.notification_type // "") == "idle_prompt"
      or (($in.message // "") | test("waiting for your input"; "i")))) as $idle
  | (if $idle then . else .last_event = $event end)
  | (if $pid != "" then .pid = ($pid | tonumber) | .pid_started = $started
     elif $event == "SessionStart" then .pid = null | .pid_started = null
     else . end)
  | if $event == "SessionStart" then
      .ended_at = null | .end_reason = null | .start_source = ($in.source // "startup")
    elif $event == "UserPromptSubmit" then
      .turns = ((.turns // 0) + 1)
      # When this turn started: the status page shows how long it runs.
      | .turn_started = $now
      | .notification = null
      # Messages that start with "<" are injected (subagent reports, task
      # notifications), not typed by the user: they make poor titles.
      | if (($in.prompt // "") | test("^\\s*<")) then . else
          .last_prompt = ($in.prompt | clip(200))
          | .first_prompt //= ($in.prompt | clip(200))
        end
    elif $event == "Notification" then
      (if $idle then . else .notification = ($in.message | clip(200)) end)
      | (if $last_message != "" then .last_message = $last_message else . end)
      | (if $agent_title != "" then .title = $agent_title else . end)
    elif $event == "PostToolUse" then
      .notification = null
    elif $event == "Stop" then
      .notification = null
      | (if $last_message != "" then .last_message = $last_message else . end)
      | (if $agent_title != "" then .title = $agent_title else . end)
    elif $event == "PreCompact" then
      .compactions = ((.compactions // 0) + 1)
    elif $event == "SessionEnd" then
      .ended_at = $now | .end_reason = ($in.reason // "other")
    else . end
  end
' >"$tmp" 2>/dev/null <<<"$input" && mv -f "$tmp" "$file" 2>/dev/null
rm -f "$tmp" 2>/dev/null

# Housekeeping at session start: drop records older than 30 days.
if [ "$event" = "SessionStart" ]; then
  find "$dir" -name '*.json' -mtime +30 -delete 2>/dev/null
  find "$CC_ROOT/.state/session-context" "$CC_ROOT/.state/session-summaries" \
    -type f -mtime +30 -delete 2>/dev/null
fi
exit 0
