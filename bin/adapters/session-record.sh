#!/usr/bin/env bash
# Shared session record writer.
#
# Every agent adapter (claude-session.sh, the Codex adapter, ...) translates
# its own hook events into one neutral event and pipes it to this script.
# This script owns the version 1 record in .state/harness-sessions/<session_id>.json.
# The format is in bin/adapters/SESSION-RECORD.md.
#
# Usage: session-record.sh --procs '<name>|<name>' --from <pid>
#   stdin: one JSON event
#     {agent, session_id, cwd, event, prompt?, message?, title?,
#      notification?, reason?, source?, transcript_path?, resume_command}
#   event is one of start|prompt|tool|ask|stop|note|compact|end.
#   reason is already neutral (exited, cleared, logged-out, other).
#   --procs is an extended regex; it must match the whole base name of an
#   ancestor process of --from, which is the agent process. The record keeps
#   that process id and its start time, so a reader can tell a live session
#   from a dead one even after the pid is reused.
#
# Environment: ACC_GOAL ("project/goal") and ACC_MODE (interactive or
# dispatched) set `goal` and `mode` when the record is created or on `start`;
# an empty ACC_GOAL on `start` keeps the goal the record already has.
# ACC_SUMMARIZER set means the status page's summarizer is running: that run
# is not a session to record.
#
# The hook never blocks or fails the session: every error path exits 0 with
# no output.
set -u

[ -n "${ACC_SUMMARIZER:-}" ] && exit 0

procs=""; from=""
while [ $# -gt 0 ]; do
  case "$1" in
    --procs) procs="${2:-}"; shift 2 || break ;;
    --from) from="${2:-}"; shift 2 || break ;;
    *) shift ;;
  esac
done

CC_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
command -v jq >/dev/null 2>&1 || exit 0

input="$(cat)"
# One jq call: this runs after every tool call, so each process counts.
IFS=$'\t' read -r sid agent event cwd < <(jq -r '[.session_id // "", .agent // "", .event // "", .cwd // ""] | @tsv' <<<"$input" 2>/dev/null)
[ -n "$sid" ] && [ -n "$agent" ] && [ -n "$event" ] || exit 0
case "$sid" in *[!A-Za-z0-9-]*) exit 0 ;; esac
case "$event" in start|prompt|tool|ask|stop|note|compact|end) ;; *) exit 0 ;; esac

# Only record sessions that run inside this center. link.sh registers the
# hook once per center, so each center keeps its own registry.
case "${cwd:-}/" in "$CC_ROOT"/*) ;; *) exit 0 ;; esac

dir="$CC_ROOT/.state/harness-sessions"
mkdir -p "$dir" 2>/dev/null || exit 0
file="$dir/$sid.json"
# The record's folder before harness sessions had their own: keep that history.
old="$CC_ROOT/.state/sessions/$sid.json"
[ ! -f "$file" ] && [ -f "$old" ] && mv "$old" "$file" 2>/dev/null
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# Find the agent process: walk up from --from to the first process whose
# base name matches --procs. Record it once, at the first event that finds
# it (or again on a start, which is a resume).
pid=""; started=""
if [ -n "$procs" ] && { [ ! -f "$file" ] || [ "$event" = "start" ]; }; then
  p="$from"
  for _ in 1 2 3 4 5 6; do
    [ -n "$p" ] && [ "$p" -gt 1 ] 2>/dev/null || break
    comm="$(ps -o comm= -p "$p" 2>/dev/null)"
    if [[ "$(basename -- "${comm:-x}")" =~ ^($procs)$ ]]; then
      pid="$p"; started="$(ps -o lstart= -p "$p" 2>/dev/null | sed 's/[[:space:]]*$//')"; break
    fi
    p="$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')"
  done
fi

# Serialize writers for this session: tool events can overlap with stop or
# end. Wait up to ~1 s; break a lock older than 10 s (a crashed hook).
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

# The event arrives on stdin, not as an argument: it can carry long text
# and can exceed the argument size limit.
tmp="$file.$$.tmp"
jq --argjson prev "$prev" \
  --arg now "$now" --arg event "$event" --arg pid "$pid" --arg started "$started" \
  --arg goal "${ACC_GOAL:-}" --arg mode "${ACC_MODE:-interactive}" '
  def clip(n): if type == "string" then (gsub("\\s+"; " ") | .[0:n]) else . end;
  . as $in
  # A record without `version` is from the first, Claude-only hook. Keep the
  # fields that carry over and write version 1 over it.
  | ($prev
     | if (.version // null) == 1 or length == 0 then . else
         {started_at, turns, turn_started, first_prompt, last_prompt, last_message,
          title, compactions, pid, pid_started, ended_at, end_reason, start_source,
          notification, transcript_path,
          # The old hook kept the last Claude Code event name, not a state.
          state: ({Notification: "needs-you", Stop: "waiting", UserPromptSubmit: "working",
                   PreCompact: "working", PostToolUse: "working"}[.last_event // ""])}
         | with_entries(select(.value != null))
       end)
  # A late event after the session ended must not revive it; only a start does.
  | if (.ended_at != null and $event != "start") then empty else
  .version = 1
  | .session_id = $in.session_id
  | .agent = $in.agent
  | .cwd = $in.cwd
  | .transcript_path = ($in.transcript_path // .transcript_path)
  | .resume_command = ($in.resume_command // .resume_command)
  | .started_at //= $now
  # An idle reminder is no activity: a session that you read stays read.
  | (if $event == "note" then .last_activity //= $now else .last_activity = $now end)
  | (if $event == "start" or .mode == null
     # A resume without ACC_GOAL keeps the goal the session already had.
     then .mode = $mode | .goal = (if $goal == "" then .goal else $goal end)
     else . end)
  | (if $pid != "" then .pid = ($pid | tonumber) | .pid_started = $started
     elif $event == "start" then .pid = null | .pid_started = null
     else . end)
  | .state //= "idle"
  | if $event == "start" then
      .state = "idle"
      | .ended_at = null | .end_reason = null | .start_source = ($in.source // "startup")
    elif $event == "prompt" then
      .state = "working"
      | .turns = ((.turns // 0) + 1)
      # When this turn started: the status page shows how long it runs.
      | .turn_started = $now
      | .notification = null
      # Messages that start with "<" are injected (subagent reports, task
      # notifications), not typed by the user: they make poor titles.
      | if (($in.prompt // "") | test("^\\s*<")) then . else
          .last_prompt = ($in.prompt | clip(200))
          | .first_prompt //= ($in.prompt | clip(200))
        end
    elif $event == "ask" or $event == "note" then
      # A note (an idle reminder) is not a request: it keeps the previous
      # state and notification.
      (if $event == "ask" then .state = "needs-you" | .notification = ($in.notification | clip(200)) else . end)
      | (if ($in.message // "") != "" then .last_message = $in.message else . end)
      | (if ($in.title // "") != "" then .title = $in.title else . end)
    elif $event == "tool" then
      .state = "working" | .notification = null
    elif $event == "stop" then
      .state = "waiting" | .notification = null
      | (if ($in.message // "") != "" then .last_message = $in.message else . end)
      | (if ($in.title // "") != "" then .title = $in.title else . end)
    elif $event == "compact" then
      .state = "working"
      | .compactions = ((.compactions // 0) + 1)
    elif $event == "end" then
      .ended_at = $now | .end_reason = ($in.reason // "other")
    else . end
  end
' >"$tmp" 2>/dev/null <<<"$input" && [ -s "$tmp" ] && mv -f "$tmp" "$file" 2>/dev/null
rm -f "$tmp" 2>/dev/null

# Housekeeping at session start: drop records older than 30 days.
if [ "$event" = "start" ]; then
  find "$dir" -name '*.json' -mtime +30 -delete 2>/dev/null
  find "$CC_ROOT/.state/session-context" "$CC_ROOT/.state/session-summaries" \
    -type f -mtime +30 -delete 2>/dev/null
  # A transcript index is saved only when its transcript grows, so an old one
  # can still belong to a live record: keep those.
  # A .tmp file is a save that did not finish.
  find "$CC_ROOT/.state/session-index" \( -name '*.json' -o -name '*.tmp' \) -mtime +30 2>/dev/null \
    | while IFS= read -r f; do
        [ -e "$dir/$(basename "$f")" ] || rm -f "$f"
      done
  # Subagent result texts go with their index.
  for d in "$CC_ROOT/.state/session-index"/*.subagents; do
    [ -d "$d" ] && [ ! -e "${d%.subagents}.json" ] && rm -rf "$d"
  done
fi
exit 0
