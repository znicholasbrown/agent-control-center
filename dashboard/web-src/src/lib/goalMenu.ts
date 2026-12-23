// The ⋯ menu for a goal, shared by the goal rows and the goal page. The one
// action the goal's situation calls for comes first (RowMenu moves a
// destructive one to the bottom).
import type { MenuItem } from "@/components/app/RowMenu.vue"
import { removeWorktrees, setGoalStatus } from "./actions"
import { openSessionsByGoal } from "./goal-state"
import { ACTION_ICON, STATUS_ICON } from "./icons"
import { plural } from "./format"
import { worktreesOf } from "./store"
import { newSessionTo, open, openProject, router, sessionTo } from "./ui"
import type { Goal } from "./types"

const named = (w: { repo: string; name: string }) => `${w.repo}/${w.name}`

/** `group` is the row's group on the Goals page; without one (a list of mixed goals), a goal that needs cleanup uses its first reason. */
export function goalMenu(t: Goal, group?: string): MenuItem[] {
  const ws = worktreesOf(t)
  const orphan = t.kind === "orphan-worktree"
  // The worktrees that can go without losing work.
  const removable = ws.filter((w) => w.cleanup?.safe)
  const removeLabel = removable.length > 1 ? `Remove ${plural(removable.length, "worktree")}` : "Remove worktree"

  const g = group ?? (t.bucket === "dangling" ? t.reasons[0]?.code : undefined)
  let p: MenuItem | null = null
  if (t.goal && (g === "merged-not-done" || g === "pr-closed" || g === "stale" || g === "unknown-status")) {
    const st = g === "pr-closed" ? "abandoned" : g === "stale" ? "paused" : g === "unknown-status" ? "active" : "done"
    p = { label: `Mark ${st}`, icon: STATUS_ICON[st], run: () => setGoalStatus(t.id, st) }
  } else if (removable.length && (g === "done-worktree" || g === "no-goal" || g === "worktree-missing-dir")) {
    p = { label: removeLabel, icon: ACTION_ICON.remove, danger: true, run: () => removeWorktrees(removable) }
  }

  const details = () => open(orphan ? "worktree" : "goal", orphan ? t.worktree_ids[0] : t.id)
  const items: MenuItem[] = p ? [p] : []
  items.push({ label: "Open details", icon: ACTION_ICON.details, run: details, separatorBefore: !!p && !p.danger })
  if (!orphan) {
    for (const w of ws) {
      items.push({ label: ws.length > 1 ? `Open worktree ${named(w)}` : "Open worktree", icon: ACTION_ICON.worktree, run: () => open("worktree", w.id) })
    }
  }
  items.push({ label: "Open project", icon: ACTION_ICON.project, run: () => openProject(t.project) })
  if (t.goal) {
    // The goal's newest session first, when it has one: going back to it is the usual step.
    const c = openSessionsByGoal.value.get(t.id)?.[0]
    if (c) items.push({ label: "Open session", icon: ACTION_ICON.session, run: () => void router.push(sessionTo(c.id)) })
    items.push({ label: "New session", icon: ACTION_ICON.newSession, run: () => void router.push(newSessionTo(t.id)) })
  }
  if (t.goal) {
    const marks = ["active", "paused", "done", "abandoned"].filter((st) => st !== t.status_raw && `Mark ${st}` !== p?.label)
    marks.forEach((st, i) => items.push({ label: `Mark ${st}`, icon: STATUS_ICON[st], run: () => setGoalStatus(t.id, st), separatorBefore: i === 0 }))
  }
  if (removable.length && p?.label !== removeLabel) items.push({ label: removeLabel, icon: ACTION_ICON.remove, run: () => removeWorktrees(removable), danger: true, separatorBefore: true })
  return items
}
