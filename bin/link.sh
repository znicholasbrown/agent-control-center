#!/usr/bin/env bash
# link.sh — registers this control center and wires it into agent CLIs.
# Idempotent; safe to re-run from any center at any time.
#
# Multiple control centers per machine are supported:
#   - each center has a unique name in its .control-center file
#   - all centers are recorded in ~/.config/agent-control-center/centers/
#   - centers are separate: there is no default center. A session uses
#     the center it runs inside (walk-up); each center's CLAUDE.md imports
#     its own AGENTS.md, so no center's rules are installed machine-wide
#   - guard + sync hooks are registered for EVERY center, so each
#     center's worktrees are protected regardless of where you work
#
# Usage: link.sh
set -euo pipefail

CC_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CFG="$HOME/.config/agent-control-center"
say() { echo "link: $1"; }

[ $# -eq 0 ] || { echo "usage: link.sh" >&2; exit 1; }

# ---- Identity --------------------------------------------------------------
if [ ! -f "$CC_ROOT/.control-center" ]; then
  echo "error: $CC_ROOT/.control-center is missing — run bootstrap.sh --name <name>" >&2
  exit 1
fi
NAME="$(sed -n 's/^name=//p' "$CC_ROOT/.control-center" | head -1)"
case "$NAME" in
  ""|*[!a-z0-9-]*)
    echo "error: invalid center name '$NAME' — use lowercase letters, digits, hyphens (bootstrap.sh --name <name>)" >&2
    exit 1
    ;;
esac

# ---- Registry --------------------------------------------------------------
mkdir -p "$CFG/centers"
if [ -f "$CFG/centers/$NAME" ] && [ "$(cat "$CFG/centers/$NAME")" != "$CC_ROOT" ]; then
  echo "error: '$NAME' is already registered to $(cat "$CFG/centers/$NAME")." >&2
  echo "       give this center a unique name: bootstrap.sh --name <other-name>" >&2
  exit 1
fi
echo "$CC_ROOT" >"$CFG/centers/$NAME"

# Prune entries whose checkout no longer exists, and entries for this
# checkout under an old name (left behind when a center is renamed, for
# example from the template's name=default).
for f in "$CFG/centers"/*; do
  [ -f "$f" ] || continue
  if [ ! -d "$(cat "$f")" ]; then
    say "pruned stale center: $(basename "$f")"
    rm "$f"
  elif [ "$(basename "$f")" != "$NAME" ] && [ "$(cat "$f")" = "$CC_ROOT" ]; then
    say "pruned old name for this center: $(basename "$f")"
    rm "$f"
  fi
done
rm -f "$CFG/root"     # legacy singleton pointer, superseded by the registry
rm -f "$CFG/default"  # legacy default-center pointer; centers are separate
say "registered '$NAME' -> $CC_ROOT"

# ---- Resolver: how skills and humans find the right center ----------------
cp "$CC_ROOT/bin/resolve" "$CFG/resolve"
chmod +x "$CFG/resolve"

# ---- Global acc: runs the acc of the center you are inside ------------------
# The file is the same for every center; it asks the resolver which center
# applies. Outside every center it prints one line and exits 1.
cat >"$CFG/acc" <<'ACC'
#!/bin/sh
# Runs bin/acc of the control center that contains the current directory.
root="$("$HOME/.config/agent-control-center/resolve" 2>/dev/null)" \
  || { echo "acc: not inside a control center" >&2; exit 1; }
[ -x "$root/bin/acc" ] \
  || { echo "acc: $root has no bin/acc; update it from the template to use acc" >&2; exit 1; }
exec "$root/bin/acc" "$@"
ACC
chmod +x "$CFG/acc"
if [ -d "$HOME/.local/bin" ]; then
  if [ ! -e "$HOME/.local/bin/acc" ] && [ ! -L "$HOME/.local/bin/acc" ] \
     || [ "$(readlink "$HOME/.local/bin/acc" 2>/dev/null)" = "$CFG/acc" ]; then
    ln -sfn "$CFG/acc" "$HOME/.local/bin/acc"
    say "acc linked into ~/.local/bin"
  else
    say "acc not linked: ~/.local/bin/acc already exists and is not the link to $CFG/acc"
  fi
else
  say "to use acc from any directory, add $CFG to your PATH, or link $CFG/acc into a directory on it"
fi

# ---- Claude Code: no global import ----------------------------------------
# Each center's CLAUDE.md imports its own AGENTS.md, and Claude Code loads
# it for any session inside the center. Remove the machine-wide import that
# older versions wrote, so one center's rules do not leak into the others.
CLAUDE_DIR="$HOME/.claude"
CLAUDE_MD="$CLAUDE_DIR/CLAUDE.md"
MARK="# agent-control-center (managed by link.sh)"
mkdir -p "$CLAUDE_DIR"
if [ -f "$CLAUDE_MD" ] && grep -qxF "$MARK" "$CLAUDE_MD"; then
  awk -v m="$MARK" '$0 == m {skip = 2} skip > 0 {skip--; next} {print}' "$CLAUDE_MD" >"$CLAUDE_MD.tmp"
  mv "$CLAUDE_MD.tmp" "$CLAUDE_MD"
  say "removed the old global import from ~/.claude/CLAUDE.md"
fi

# ---- Claude Code: skills ---------------------------------------------------
# Skills are center-agnostic (they resolve $CC contextually), so one link
# per skill name serves every center. Last center linked wins. A skill
# folder that the user made (not a symlink) is never replaced.
link_skills() {  # <skills dir> <label for messages>
  mkdir -p "$1"
  for skill_dir in "$CC_ROOT"/skills/*/; do
    name="$(basename "$skill_dir")"
    dest="$1/$name"
    if [ -L "$dest" ] || [ ! -e "$dest" ]; then
      ln -sfn "${skill_dir%/}" "$dest"
      say "$2 linked: $name"
    else
      say "SKIPPED $2 $name — $dest exists and is not a symlink"
    fi
  done
}
link_skills "$CLAUDE_DIR/skills" "skill"

# ---- Claude Code: hooks for EVERY registered center -----------------------
SETTINGS="$CLAUDE_DIR/settings.json"
if command -v jq >/dev/null 2>&1; then
  [ -f "$SETTINGS" ] || echo '{}' >"$SETTINGS"
  cp "$SETTINGS" "$SETTINGS.bak"
  ROOTS_JSON="$(for f in "$CFG/centers"/*; do [ -f "$f" ] && cat "$f"; done | jq -R . | jq -s 'unique')"
  jq --argjson roots "$ROOTS_JSON" '
    def ours: tojson | test("bin/adapters/claude-pretooluse\\.sh|bin/adapters/claude-session\\.sh|bin/sync\\.sh");
    def session_hook: {hooks: [{type: "command", command: (. + "/bin/adapters/claude-session.sh")}]};
    .hooks //= {} |
    .hooks.PreToolUse = ((.hooks.PreToolUse // []) | map(select(ours | not))) + [$roots[] | {
      matcher: "Read|Grep|Glob|Edit|Write|MultiEdit|NotebookEdit|Bash",
      hooks: [{type: "command", command: (. + "/bin/adapters/claude-pretooluse.sh")}]
    }] |
    .hooks.SessionStart = ((.hooks.SessionStart // []) | map(select(ours | not))) + [$roots[] | {
      hooks: [{type: "command", command: (. + "/bin/sync.sh pull")}]
    }] + [$roots[] | session_hook] |
    # Claude Code stops SessionEnd hooks after about 1.5 seconds unless they
    # set a timeout, which can cut sync.sh off between its commit and its push.
    .hooks.SessionEnd = ((.hooks.SessionEnd // []) | map(select(ours | not))) + [$roots[] | session_hook] + [$roots[] | {
      hooks: [{type: "command", command: (. + "/bin/sync.sh push"), timeout: 30}]
    }] |
    # Session registry: the hook records each session in .state/harness-sessions/
    # of the center that contains it; bin/status and bin/dashboard read it.
    reduce ("UserPromptSubmit", "PostToolUse", "Stop", "Notification", "PreCompact") as $ev (.;
      .hooks[$ev] = ((.hooks[$ev] // []) | map(select(ours | not))) + [$roots[] | session_hook]) |
    # Routine helper commands run promptless. Mutating forms
    # (wt-prune --apply, sync.sh push) stay behind the prompt.
    # `unique` makes the merge idempotent; it also sorts the list.
    .permissions //= {} |
    .permissions.allow = ((.permissions.allow // []) + [
      "Bash(~/.config/agent-control-center/resolve)",
      "Bash(~/.config/agent-control-center/resolve *)",
      "Bash(acc status)",
      "Bash(acc status *)",
      "Bash(acc sessions)",
      "Bash(acc sessions *)",
      "Bash(acc wt ls)",
      "Bash(acc wt ls *)"
    ] + [$roots[] |
      "Bash(" + . + "/bin/wt-ls)",
      "Bash(" + . + "/bin/wt-ls *)",
      "Bash(" + . + "/bin/wt-new *)",
      "Bash(" + . + "/bin/wt-prune)",
      "Bash(" + . + "/bin/status)",
      "Bash(" + . + "/bin/status *)",
      "Bash(" + . + "/bin/sync.sh pull)"
    ] | unique)
  ' "$SETTINGS.bak" >"$SETTINGS.tmp" && mv "$SETTINGS.tmp" "$SETTINGS" || {
    rm -f "$SETTINGS.tmp"
    echo "error: could not merge hooks into $SETTINGS; it is unchanged" >&2
    exit 1
  }
  say "hooks + allow rules registered for all centers (backup: settings.json.bak)"
else
  say "SKIPPED hooks — jq not installed (brew install jq, then re-run)"
fi

# ---- opencode: no global rules ---------------------------------------------
# opencode reads AGENTS.md and opencode.json (which lists the writing
# guidelines) from the center it runs inside. Remove the machine-wide rules
# that older versions installed for one center.
OC_DIR="$HOME/.config/opencode"
mkdir -p "$OC_DIR"
if [ -L "$OC_DIR/AGENTS.md" ]; then
  rm "$OC_DIR/AGENTS.md"
  say "removed the old global opencode AGENTS.md link"
fi
OC_JSON="$OC_DIR/opencode.json"
if [ -f "$OC_JSON" ] && command -v jq >/dev/null 2>&1; then
  jq '
    if .instructions then
      .instructions |= map(select(test("/guidelines/(writing|models)\\.md$") | not))
    else . end
  ' "$OC_JSON" >"$OC_JSON.tmp" && mv "$OC_JSON.tmp" "$OC_JSON"
fi

# ---- opencode: guard plugin (registry-aware, one copy serves all) ---------
mkdir -p "$OC_DIR/plugin"
ln -sfn "$CC_ROOT/bin/adapters/opencode-control-center.js" \
  "$OC_DIR/plugin/opencode-control-center.js"
say "opencode guard plugin linked"

# ---- opencode: lifecycle command shims ------------------------------------
# Like the Claude Code skills, the shims are center-agnostic; last center
# linked wins.
mkdir -p "$OC_DIR/command"
for skill_dir in "$CC_ROOT"/skills/*/; do
  name="$(basename "$skill_dir")"
  cat >"$OC_DIR/command/$name.md" <<EOF
---
description: Control-center lifecycle: $name
---
Read $CC_ROOT/skills/$name/SKILL.md and follow it exactly.
EOF
done
say "opencode command shims written"

# ---- Codex: hooks for EVERY registered center -----------------------------
# Runs only when ~/.codex exists, so a machine without Codex gets nothing.
# User entries and top-level keys other than `hooks` are kept. A failure
# here prints one error and does not stop the rest of link.sh. Codex runs a
# hook only after the user trusts it with /hooks. SessionEnd allows 3
# seconds, too short for sync.sh push, so Codex gets no push hook; the next
# session's pull and `acc run` push instead.
CODEX_DIR="$HOME/.codex"
CODEX_HOOKS="$CODEX_DIR/hooks.json"

# ---- Codex: skills -----------------------------------------------------------
# Codex reads personal skills from ~/.agents/skills (the shared Agent Skills
# folder), not from ~/.codex. It follows symlinks there, so one link per skill
# serves every center, the same as for Claude Code.
[ -d "$CODEX_DIR" ] && link_skills "$HOME/.agents/skills" "Codex skill"
if [ -d "$CODEX_DIR" ] && command -v jq >/dev/null 2>&1; then
  # A missing, empty, or whitespace-only file counts as {}.
  [ -n "$(tr -d '[:space:]' <"$CODEX_HOOKS" 2>/dev/null)" ] || echo '{}' >"$CODEX_HOOKS"
  ROOTS_JSON="$(for f in "$CFG/centers"/*; do [ -f "$f" ] && cat "$f"; done | jq -R . | jq -s 'unique')"
  if jq --argjson roots "$ROOTS_JSON" '
    def ours: tojson | test("bin/adapters/codex-pretooluse\\.sh|bin/adapters/codex-session\\.sh|bin/sync\\.sh");
    def session_hook(t): {hooks: [{type: "command", command: (. + "/bin/adapters/codex-session.sh"), timeout: t}]};
    .hooks //= {} |
    .hooks.PreToolUse = ((.hooks.PreToolUse // []) | map(select(ours | not))) + [$roots[] | {
      matcher: "Bash|apply_patch",
      hooks: [{type: "command", command: (. + "/bin/adapters/codex-pretooluse.sh"), timeout: 10}]
    }] |
    .hooks.SessionStart = ((.hooks.SessionStart // []) | map(select(ours | not))) + [$roots[] | {
      hooks: [{type: "command", command: (. + "/bin/sync.sh pull"), timeout: 30}]
    }] + [$roots[] | session_hook(10)] |
    .hooks.SessionEnd = ((.hooks.SessionEnd // []) | map(select(ours | not))) + [$roots[] | session_hook(3)] |
    reduce ("UserPromptSubmit", "PostToolUse", "PermissionRequest", "Stop", "PreCompact") as $ev (.;
      .hooks[$ev] = ((.hooks[$ev] // []) | map(select(ours | not))) + [$roots[] | session_hook(10)])
  ' "$CODEX_HOOKS" >"$CODEX_HOOKS.tmp" 2>/dev/null && [ -s "$CODEX_HOOKS.tmp" ] && mv "$CODEX_HOOKS.tmp" "$CODEX_HOOKS"; then
    say "Codex hooks written; run /hooks in Codex once to trust them"
  else
    rm -f "$CODEX_HOOKS.tmp"
    echo "error: could not merge hooks into $CODEX_HOOKS; it is unchanged" >&2
  fi
fi

# ---- Data: tasks and handoffs become goals ----------------------------------
# The template update re-runs link.sh on every machine, so this carries the
# migration to each machine's .state/. It is idempotent.
"$CC_ROOT/bin/migrate-goals" "$CC_ROOT" \
  || echo "error: bin/migrate-goals failed; fix the error above, then re-run link.sh" >&2

say "done"
