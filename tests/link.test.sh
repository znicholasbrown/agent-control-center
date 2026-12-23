#!/usr/bin/env bash
# Tests for permission-prompt avoidance: skills must not use the
# CC=$(...) idiom (allow rules cannot match past an assignment), and
# link.sh must merge allow rules into ~/.claude/settings.json.
# Run: tests/link.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/link-test.$$"
trap 'rm -rf "$TMP"' EXIT
fail=0

# --- skills run the resolver bare -----------------------------------------
if grep -rn 'CC=\$(' "$ROOT/skills/" >/dev/null 2>&1; then
  echo "  FAIL    skills contain no CC=\$() idiom"
  grep -rn 'CC=\$(' "$ROOT/skills/" | sed 's/^/          /'
  fail=1
else
  echo "  ok      skills contain no CC=\$() idiom"
fi

# --- link.sh merges allow rules (sandbox HOME) ----------------------------
command -v jq >/dev/null 2>&1 || { echo "  SKIP    jq missing"; exit $fail; }

CENTER="$TMP/center"
HOMEDIR="$TMP/home"
mkdir -p "$CENTER/bin" "$CENTER/skills/dummy" "$HOMEDIR/.claude" "$HOMEDIR/.local/bin"
cp "$ROOT/bin/link.sh" "$CENTER/bin/link.sh"
cp "$ROOT/bin/resolve" "$CENTER/bin/resolve"
cp "$ROOT/bin/migrate-goals" "$CENTER/bin/migrate-goals"
echo "name=testcenter" >"$CENTER/.control-center"
: >"$CENTER/skills/dummy/SKILL.md"
# A folder from before the rename to goals, which link.sh must migrate.
mkdir -p "$CENTER/projects/demo/handoffs"
printf -- '---\ntask: t1\n---\n' >"$CENTER/projects/demo/handoffs/t1.md"
echo '{"permissions":{"allow":["Bash(echo preserved)"]}}' \
  >"$HOMEDIR/.claude/settings.json"

# Leftovers from older link.sh versions, which link.sh must remove: a
# default pointer, the center registered under an old name, a global
# CLAUDE.md import, and global opencode rules.
CFGDIR="$HOMEDIR/.config/agent-control-center"
mkdir -p "$CFGDIR/centers" "$HOMEDIR/.config/opencode"
echo "$CENTER" >"$CFGDIR/centers/default"
echo "default" >"$CFGDIR/default"
printf 'keep me\n# agent-control-center (managed by link.sh)\n@%s/AGENTS.md\n' "$CENTER" \
  >"$HOMEDIR/.claude/CLAUDE.md"
ln -s "$CENTER/AGENTS.md" "$HOMEDIR/.config/opencode/AGENTS.md"
printf '{"instructions":["%s/guidelines/writing.md","other.md"]}' "$CENTER" \
  >"$HOMEDIR/.config/opencode/opencode.json"

if ! HOME="$HOMEDIR" "$CENTER/bin/link.sh" >/dev/null 2>&1; then
  echo "  FAIL    link.sh exits 0 in sandbox"
  exit 1
fi
S="$HOMEDIR/.claude/settings.json"

want() {
  if jq -e --arg r "$1" '.permissions.allow | index($r)' "$S" >/dev/null; then
    echo "  ok      allow: $1"
  else
    echo "  FAIL    allow: $1"
    fail=1
  fi
}
want "Bash(~/.config/agent-control-center/resolve)"
want "Bash(~/.config/agent-control-center/resolve *)"
want "Bash($CENTER/bin/wt-ls)"
want "Bash($CENTER/bin/wt-ls *)"
want "Bash($CENTER/bin/wt-new *)"
want "Bash($CENTER/bin/wt-prune)"
want "Bash($CENTER/bin/sync.sh pull)"
want "Bash(echo preserved)"
for r in "acc status" "acc status *" "acc sessions" "acc sessions *" "acc wt ls" "acc wt ls *"; do
  want "Bash($r)"
done

# never allowlist the mutating forms
for bad in "Bash($CENTER/bin/wt-prune --apply)" "Bash($CENTER/bin/wt-prune *)" \
           "Bash($CENTER/bin/sync.sh push)" "Bash($CENTER/bin/sync.sh *)"; do
  if jq -e --arg r "$bad" '.permissions.allow | index($r)' "$S" >/dev/null; then
    echo "  FAIL    absent: $bad"
    fail=1
  else
    echo "  ok      absent: $bad"
  fi
done

# --- idempotent: second run adds no duplicates ----------------------------
n1="$(jq '.permissions.allow | length' "$S")"
HOME="$HOMEDIR" "$CENTER/bin/link.sh" >/dev/null 2>&1
n2="$(jq '.permissions.allow | length' "$S")"
if [ "$n1" = "$n2" ]; then
  echo "  ok      idempotent allow merge ($n1 rules)"
else
  echo "  FAIL    idempotent allow merge ($n1 -> $n2)"
  fail=1
fi

# --- session registry hook: one entry per event, after a second run -------
want "Bash($CENTER/bin/status)"
for ev in SessionStart UserPromptSubmit PostToolUse Stop Notification PreCompact SessionEnd; do
  n="$(jq --arg ev "$ev" --arg c "$CENTER/bin/adapters/claude-session.sh" \
    '[.hooks[$ev][]?.hooks[]? | select(.command == $c)] | length' "$S")"
  if [ "$n" = 1 ]; then echo "  ok      session hook on $ev"
  else echo "  FAIL    session hook on $ev (found $n)"; fail=1; fi
done
# at session end the registry write runs before the slower sync push
first="$(jq -r '.hooks.SessionEnd[0].hooks[0].command' "$S")"
if [ "$first" = "$CENTER/bin/adapters/claude-session.sh" ]; then
  echo "  ok      session hook runs before sync push"
else
  echo "  FAIL    session hook runs before sync push (first: $first)"; fail=1
fi
# Claude Code stops SessionEnd hooks after about 1.5 seconds by default.
n="$(jq --arg c "$CENTER/bin/sync.sh push" \
  '[.hooks.SessionEnd[].hooks[] | select(.command == $c and .timeout == 30)] | length' "$S")"
if [ "$n" = 1 ]; then echo "  ok      sync push on SessionEnd with timeout 30"
else echo "  FAIL    sync push on SessionEnd with timeout 30 (found $n)"; fail=1; fi

# --- no default center, no machine-wide rules ------------------------------
check() { if eval "$2"; then echo "  ok      $1"; else echo "  FAIL    $1"; fail=1; fi; }
check "global acc file is executable" '[ -x "$HOMEDIR/.config/agent-control-center/acc" ]'
check "acc linked into ~/.local/bin" '[ "$(readlink "$HOMEDIR/.local/bin/acc")" = "$HOMEDIR/.config/agent-control-center/acc" ]'
check "default pointer removed" '[ ! -e "$CFGDIR/default" ]'
check "old name for this center pruned" '[ ! -e "$CFGDIR/centers/default" ]'
check "link.sh migrates handoffs/ to goals/" \
  '[ ! -e "$CENTER/projects/demo/handoffs" ] && grep -qx "goal: t1" "$CENTER/projects/demo/goals/t1.md"'
check "center registered under its name" '[ "$(cat "$CFGDIR/centers/testcenter")" = "$CENTER" ]'
check "global CLAUDE.md import removed" '! grep -q "agent-control-center" "$HOMEDIR/.claude/CLAUDE.md"'
check "other CLAUDE.md lines kept" 'grep -qx "keep me" "$HOMEDIR/.claude/CLAUDE.md"'
check "global opencode AGENTS.md link removed" '[ ! -e "$HOMEDIR/.config/opencode/AGENTS.md" ] && [ ! -L "$HOMEDIR/.config/opencode/AGENTS.md" ]'
check "global opencode guidelines removed, others kept" \
  '[ "$(jq -c .instructions "$HOMEDIR/.config/opencode/opencode.json")" = "[\"other.md\"]" ]'

# --- Codex hooks (fake HOME with a user entry; real ~/.codex is never read) --
H="$HOMEDIR/.codex/hooks.json"
mkdir -p "$HOMEDIR/.codex"
cat >"$H" <<'JSON'
{"description":"mine","hooks":{"SubagentStart":[{"hooks":[{"type":"command","command":"echo user-hook"}]}]}}
JSON
HOME="$HOMEDIR" "$CENTER/bin/link.sh" >/dev/null 2>&1
cnt() {  # event command-substring
  jq --arg ev "$1" --arg c "$2" '[.hooks[$ev][]?.hooks[]? | select(.command | contains($c))] | length' "$H"
}
check "codex: user hook kept" '[ "$(cnt SubagentStart "echo user-hook")" = 1 ]'
check "codex: top-level keys kept" '[ "$(jq -r .description "$H")" = mine ]'
check "codex: PreToolUse matcher and guard" \
  '[ "$(jq -r "[.hooks.PreToolUse[] | select(.matcher == \"Bash|apply_patch\") | .hooks[].command | select(. == \"$CENTER/bin/adapters/codex-pretooluse.sh\")] | length" "$H")" = 1 ]'
check "codex: SessionStart pull with timeout 30" \
  '[ "$(jq "[.hooks.SessionStart[].hooks[] | select(.command == \"$CENTER/bin/sync.sh pull\" and .timeout == 30)] | length" "$H")" = 1 ]'
for ev in SessionStart UserPromptSubmit PostToolUse PermissionRequest Stop PreCompact SessionEnd; do
  check "codex: session hook on $ev" '[ "$(cnt $ev "$CENTER/bin/adapters/codex-session.sh")" = 1 ]'
done
check "codex: SessionEnd timeout 3" \
  '[ "$(jq "[.hooks.SessionEnd[].hooks[] | select(.command == \"$CENTER/bin/adapters/codex-session.sh\" and .timeout == 3)] | length" "$H")" = 1 ]'
check "codex: no sync push" '[ "$(cnt SessionEnd "sync.sh push")" = 0 ]'
cp "$H" "$TMP/codex-once.json"
HOME="$HOMEDIR" "$CENTER/bin/link.sh" >/dev/null 2>&1
check "codex: second run changes nothing" 'cmp -s "$H" "$TMP/codex-once.json"'

# --- Codex skills: links in ~/.agents/skills, user folders kept ------------
AS="$HOMEDIR/.agents/skills"
check "codex: skill linked into ~/.agents/skills" '[ "$(readlink "$AS/dummy")" = "$CENTER/skills/dummy" ]'
rm "$AS/dummy"; mkdir "$AS/dummy"; echo mine >"$AS/dummy/SKILL.md"
out="$(HOME="$HOMEDIR" "$CENTER/bin/link.sh" 2>&1)"
check "codex: user skill folder kept" '[ ! -L "$AS/dummy" ] && [ "$(cat "$AS/dummy/SKILL.md")" = mine ]'
check "codex: skip line printed for user skill" 'grep -q "SKIPPED Codex skill dummy" <<<"$out"'
rm -rf "$AS/dummy"

# an unparseable hooks.json stays as it is; the other sections still run
echo '{ not json' >"$H"
rm -f "$HOMEDIR/.config/opencode/command/dummy.md"
out="$(HOME="$HOMEDIR" "$CENTER/bin/link.sh" 2>&1)"; rc=$?
check "codex: bad json leaves file unchanged" '[ "$(cat "$H")" = "{ not json" ]'
check "codex: bad json prints an error" 'grep -q "^error: .*hooks.json" <<<"$out"'
check "codex: bad json does not stop link.sh" '[ $rc = 0 ] && [ -f "$HOMEDIR/.config/opencode/command/dummy.md" ] && grep -q "link: done" <<<"$out"'

# an empty or whitespace-only hooks.json is treated as {}
for content in "" "  "; do
  printf '%s' "$content" >"$H"
  HOME="$HOMEDIR" "$CENTER/bin/link.sh" >/dev/null 2>&1
  check "codex: blank hooks.json ends up with our hooks" \
    '[ "$(cnt SessionEnd "$CENTER/bin/adapters/codex-session.sh")" = 1 ]'
done

# an existing ~/.local/bin/acc that is not our link is left alone
rm -f "$HOMEDIR/.local/bin/acc"
echo "my own acc" >"$HOMEDIR/.local/bin/acc"
out="$(HOME="$HOMEDIR" "$CENTER/bin/link.sh" 2>&1)"
check "existing regular acc file is left unchanged" '[ "$(cat "$HOMEDIR/.local/bin/acc")" = "my own acc" ] && [ ! -L "$HOMEDIR/.local/bin/acc" ]'
check "skip line printed for existing acc" 'grep -q "acc not linked" <<<"$out"'
rm -f "$HOMEDIR/.local/bin/acc"

# no ~/.local/bin: the PATH hint is printed and nothing is created
mv "$HOMEDIR/.local/bin" "$HOMEDIR/.local/bin.off"
out="$(HOME="$HOMEDIR" "$CENTER/bin/link.sh" 2>&1)"
check "no ~/.local/bin: PATH hint printed" 'grep -q "to use acc from any directory" <<<"$out"'
check "no ~/.local/bin: nothing created" '[ ! -e "$HOMEDIR/.local/bin" ]'
mv "$HOMEDIR/.local/bin.off" "$HOMEDIR/.local/bin"

# no ~/.codex: nothing is created
rm -rf "$HOMEDIR/.codex" "$HOMEDIR/.agents"
HOME="$HOMEDIR" "$CENTER/bin/link.sh" >/dev/null 2>&1
check "codex: no ~/.codex, nothing created" '[ ! -e "$HOMEDIR/.codex" ] && [ ! -e "$HOMEDIR/.agents" ]'

exit $fail
