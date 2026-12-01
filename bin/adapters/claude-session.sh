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
  --arg now "$now" --arg event "$event" --arg pid "$pid" --arg started "$started" '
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
      | .notification = null
      # Messages that start with "<" are injected (subagent reports, task
      # notifications), not typed by the user: they make poor titles.
      | if (($in.prompt // "") | test("^\\s*<")) then . else
          .last_prompt = ($in.prompt | clip(200))
          | .first_prompt //= ($in.prompt | clip(200))
        end
    elif $event == "Notification" then
      (if $idle then . else .notification = ($in.message | clip(200)) end)
    elif $event == "PostToolUse" then
      .notification = null
    elif $event == "Stop" then
      .notification = null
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
fi
exit 0
