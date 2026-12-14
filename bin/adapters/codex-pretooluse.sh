#!/usr/bin/env bash
# Codex PreToolUse adapter for guard-path.sh.
# Reads the hook JSON from stdin and maps the tool to a guard mode:
#   Bash        -> bash mode on tool_input.command; when the command runs
#                  apply_patch, also write mode on each file its patch names
#   apply_patch -> write mode on each file the patch names (the patch text is
#                  in tool_input.command; the first deny wins)
# Other tools are not checked. A deny from the guard (exit 2 with its BLOCKED
# message) blocks the call. Any other guard failure allows the call with a
# warning, so a broken guard-path.sh cannot block every tool call.
set -u

GUARD="$(cd "$(dirname "$0")/.." && pwd)/guard-path.sh"
command -v jq >/dev/null 2>&1 || exit 0
[ -x "$GUARD" ] || exit 0

input="$(cat)"
tool="$(jq -r '.tool_name // empty' <<<"$input" 2>/dev/null)"
cwd="$(jq -r '.cwd // empty' <<<"$input" 2>/dev/null)"
cmd="$(jq -r '.tool_input.command // empty' <<<"$input" 2>/dev/null)"
[ -z "$cmd" ] && exit 0

check() {  # mode target
  local err rc
  err="$("$GUARD" "$1" "${cwd:-$PWD}" "$2" 2>&1 >/dev/null)"
  rc=$?
  [ "$rc" = 0 ] && return 0
  case "$rc:$err" in
    "2:BLOCKED by control-center guard:"*) echo "$err" >&2; exit 2 ;;
  esac
  echo "control-center guard failed (exit $rc), so this call was not checked: $GUARD" >&2
  echo "$err" | head -3 >&2
  exit 0
}

check_patch() {  # patch text; write-checks each file the patch names
  local line p
  while IFS= read -r line; do
    case "$line" in
      "*** Add File: "*) p="${line#"*** Add File: "}" ;;
      "*** Update File: "*) p="${line#"*** Update File: "}" ;;
      "*** Delete File: "*) p="${line#"*** Delete File: "}" ;;
      "*** Move to: "*) p="${line#"*** Move to: "}" ;;
      *) continue ;;
    esac
    [ -n "$p" ] && check write "$p"
  done <<<"$1"
}

case "$tool" in
  Bash)
    check bash "$cmd"
    # A heredoc patch fed to apply_patch from Bash writes the files it names.
    case "$cmd" in *apply_patch*) check_patch "$cmd" ;; esac
    ;;
  apply_patch) check_patch "$cmd" ;;
esac
exit 0
