#!/usr/bin/env bash
# sync.sh — keeps control-center docs current with the remote.
#
# Usage: sync.sh pull | push
#   pull: rebase-pull the control center, keeping local merge commits, then
#         push sync commits an earlier session left behind (run at session
#         start)
#   push: commit projects/ + memory/ docs and push (run at session end)
#
# Only ever commits paths under projects/ and memory/ (code/ is gitignored
# and can never be committed). Never touches repos under code/.
# Always exits 0 so a sync problem never breaks an agent session; problems
# are logged to .sync.log and printed to stderr.
set -u

# A summarizer run from the status page is not a working session: skip it.
[ -n "${ACC_SUMMARIZER:-}" ] && exit 0

CC_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODE="${1:-}"
LOCK="$CC_ROOT/.sync.lock"
LOG="$CC_ROOT/.sync.log"

note() { echo "sync: $1" >&2; echo "$(date '+%F %T') $1" >>"$LOG"; }

git -C "$CC_ROOT" rev-parse --git-dir >/dev/null 2>&1 || exit 0
git -C "$CC_ROOT" remote get-url origin >/dev/null 2>&1 || exit 0
. "$CC_ROOT/bin/template-remote.sh"

# One sync at a time; a stale lock (>10 min) is reclaimed.
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +10 2>/dev/null)" ]; then
    rmdir "$LOCK" 2>/dev/null
    mkdir "$LOCK" 2>/dev/null || exit 0
  else
    exit 0
  fi
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

# True while a merge, rebase, cherry-pick, or revert is in progress, for
# example while the user merges a template update. Committing then would
# commit the half-finished merge, and a rebase-pull would replay it.
busy() {
  local g f
  g="$(git -C "$CC_ROOT" rev-parse --absolute-git-dir 2>/dev/null)" || return 1
  for f in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD rebase-merge rebase-apply; do
    [ -e "$g/$f" ] && return 0
  done
  return 1
}

remote_has_main() {
  git -C "$CC_ROOT" ls-remote --exit-code --heads origin main >/dev/null 2>&1
}

do_pull() {
  remote_has_main || return 0
  # --rebase=merges keeps local merge commits (such as a template update)
  # as merges; a plain --rebase would replay every merged commit one by one.
  if ! git -C "$CC_ROOT" pull --rebase=merges --autostash --quiet origin main 2>>"$LOG"; then
    git -C "$CC_ROOT" rebase --abort >/dev/null 2>&1
    note "PULL FAILED — resolve manually in $CC_ROOT (see .sync.log)"
    return 1
  fi
}

# A session end can be cut off after the commit and before the push. Push what
# it left behind. Commits that touch anything outside projects/ and memory/
# are the user's own, so a pull never publishes them.
push_pending() {
  remote_is_template "$CC_ROOT" origin && return 0
  [ -n "$(git -C "$CC_ROOT" rev-list -1 origin/main..main 2>/dev/null)" ] || return 0
  [ -z "$(git -C "$CC_ROOT" rev-list -1 origin/main..main -- . ':!projects' ':!memory' 2>/dev/null)" ] || return 0
  if ! git -C "$CC_ROOT" push --quiet origin main 2>>"$LOG"; then
    note "PUSH FAILED — will retry next session (see .sync.log)"
  fi
}

do_push() {
  # A center cloned straight from the template still has the template as
  # origin. Pushing would publish this center's project docs to the template.
  if remote_is_template "$CC_ROOT" origin; then
    note "PUSH SKIPPED — origin is the template repo ($(template_repo "$CC_ROOT")). Run bin/bootstrap.sh to give this center its own remote."
    return 0
  fi
  git -C "$CC_ROOT" add -A -- projects memory 2>>"$LOG"
  if ! git -C "$CC_ROOT" diff --cached --quiet; then
    git -C "$CC_ROOT" commit --quiet \
      -m "sync($(hostname -s)): $(date '+%F %T')" 2>>"$LOG" \
      || { note "COMMIT FAILED (see .sync.log)"; return 0; }
  fi
  # Push only what a successful pull has checked against the remote. After a
  # failed pull, a push can still fast-forward the remote and publish local
  # history that the pull could not reconcile.
  if ! do_pull; then
    note "PUSH SKIPPED — pull failed; the sync commit stays local until the next sync"
    return 0
  fi
  if ! git -C "$CC_ROOT" push --quiet origin main 2>>"$LOG"; then
    note "PUSH FAILED — will retry next session (see .sync.log)"
  fi
}

if busy; then
  note "SYNC SKIPPED — a merge or rebase is in progress in $CC_ROOT; finish it and sync runs next session"
  exit 0
fi

case "$MODE" in
  pull) do_pull && push_pending ;;
  push) do_push ;;
  *) echo "usage: sync.sh pull|push" >&2 ;;
esac

exit 0
