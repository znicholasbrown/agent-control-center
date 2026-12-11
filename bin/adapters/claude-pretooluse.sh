#!/usr/bin/env bash
# Claude Code PreToolUse adapter for guard-path.sh.
# Reads the hook JSON from stdin, maps the tool to a guard mode, and
# delegates. A deny from the guard (exit 2 with its BLOCKED message) blocks
# the tool call; its stderr is shown to the model so it can self-correct.
# Any other guard failure allows the call with a warning. A bash syntax
# error also exits 2, and this hook runs for every center in every session,
# so a broken guard-path.sh (for example, left with merge conflict markers)
# must not block every tool call on the machine.
set -u

GUARD="$(cd "$(dirname "$0")/.." && pwd)/guard-path.sh"
command -v jq >/dev/null 2>&1 || exit 0
[ -x "$GUARD" ] || exit 0

input="$(cat)"
tool="$(jq -r '.tool_name // empty' <<<"$input")"
cwd="$(jq -r '.cwd // empty' <<<"$input")"

case "$tool" in
  Read|Grep|Glob)
    mode=read
    target="$(jq -r '.tool_input.file_path // .tool_input.path // empty' <<<"$input")"
    ;;
  Edit|Write|MultiEdit)
    mode=write
    target="$(jq -r '.tool_input.file_path // empty' <<<"$input")"
    ;;
  NotebookEdit)
    mode=write
    target="$(jq -r '.tool_input.notebook_path // empty' <<<"$input")"
    ;;
  Bash)
    mode=bash
    target="$(jq -r '.tool_input.command // empty' <<<"$input")"
    ;;
  *) exit 0 ;;
esac

[ -z "$target" ] && exit 0
err="$("$GUARD" "$mode" "${cwd:-$PWD}" "$target" 2>&1 >/dev/null)"
rc=$?
[ "$rc" = 0 ] && exit 0
case "$rc:$err" in
  "2:BLOCKED by control-center guard:"*) echo "$err" >&2; exit 2 ;;
esac
# Exit 1 is a non-blocking hook error: Claude Code shows it and runs the tool.
echo "control-center guard failed (exit $rc), so this call was not checked: $GUARD" >&2
echo "$err" | head -3 >&2
exit 1
