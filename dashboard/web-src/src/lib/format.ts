// Pure display helpers. Every user-facing word for states lives here, so the
// page uses one term per concept (guidelines/writing.md).
import type { Bucket, Repo, SessionState, Worktree } from "./types"

export const BUCKET: Record<Bucket, { label: string; mark: string; text: string }> = {
  inflight: { label: "Active", mark: "bg-state-active", text: "text-state-active-foreground" },
  paused: { label: "Paused", mark: "bg-state-paused", text: "text-state-paused-foreground" },
  dangling: { label: "Needs cleanup", mark: "bg-state-cleanup", text: "text-state-cleanup-foreground" },
  archived: { label: "Finished", mark: "bg-state-finished", text: "text-muted-foreground" },
}

export const SESSION: Record<SessionState, { label: string; mark: string }> = {
  "needs-you": { label: "Needs permission", mark: "bg-session-permission" },
  waiting: { label: "Waiting on you", mark: "bg-session-waiting" },
  working: { label: "Working", mark: "bg-session-working" },
  idle: { label: "Idle", mark: "bg-session-idle" },
  lost: { label: "Lost", mark: "bg-session-lost" },
  ended: { label: "Ended", mark: "bg-session-idle" },
}

export const STEPS = ["Committed", "Pushed", "PR open", "Merged", "Released"] as const
export const STEP_MARK = ["bg-track-committed", "bg-track-pushed", "bg-track-pr", "bg-track-merged", "bg-track-released"]
export const STEP_HELP = [
  "Commits exist in this worktree.",
  "The branch is on the remote.",
  "A pull request is open.",
  "The work is in the default branch.",
  "A release contains the work.",
]

// Groups on Needs attention, in display order: heading, then what to do.
export const GROUP: Record<string, [string, string]> = {
  "merged-not-done": ["Merged, but the task is still open", "Mark these done, then remove their worktrees."],
  "pr-closed": ["PR closed without merging", "Abandon the task, or open a new PR."],
  "done-worktree": ["Finished, but the worktree is still on disk", "Remove the worktrees. No work is lost."],
  "done-unsaved": ["Finished, with work that is not pushed", "Push or discard this work, then remove the worktree."],
  "worktree-missing": ["The worktree is missing", "The handoff names a folder that does not exist."],
  "session-lost": ["A session stopped without saving", "Resume the session, or check that the handoff is current."],
  stale: ["No activity for 14 days or more", "Pause or finish these tasks so that they do not show as active."],
  "no-task": ["Worktrees without a task", "No handoff names these worktrees."],
  "worktree-missing-dir": ["Git lists a worktree whose folder is gone", "Remove the record."],
  "unknown-status": ["Status value is not known", "Set a status: active, paused, done, or abandoned."],
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "unknown"
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return "just now"
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  const d = Math.floor(s / 86400)
  return d === 1 ? "1 day ago" : `${d} days ago`
}

// Links from GitHub data: only https URLs become links.
export const safeUrl = (u: string | null | undefined) => (u && /^https:\/\//.test(u) ? u : undefined)

export const plural = (n: number, one: string, many?: string) => `${n} ${n === 1 ? one : many ?? one + "s"}`

export function fmtSize(kb: number | null | undefined): string {
  if (kb == null) return "size unknown"
  if (kb < 1024) return `${kb} KB`
  if (kb < 1024 * 1024) return `${Math.round(kb / 1024)} MB`
  return `${(kb / 1024 / 1024).toFixed(1)} GB`
}

// Markdown emphasis in handoff titles reads as noise in a list.
export const plain = (s: string | null | undefined) =>
  String(s ?? "").replace(/`([^`]*)`/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1")

// Injected messages (subagent reports, notifications) start with "<": not the user's words.
export const typed = (p: string | null | undefined) => (p && !/^\s*</.test(p) ? p : null)

export const localOnly = (w: Worktree) => w.local_only_effective ?? w.local_only ?? 0
export const hasLocalWork = (w: Worktree) => !!(w.dirty || w.untracked || localOnly(w) || w.missing)

export type StepStyle = "on" | "off" | "half" | "draft" | "bad" | "na" | "unknown"
export interface TrackModel { steps: StepStyle[]; reached: number; label: string; full: string }

// How far a worktree's work has gone: committed, pushed, PR open, merged, released.
export function trackModel(w: Worktree, repo?: Repo): TrackModel {
  const m = w.merge?.state
  const rel = w.released ?? { state: undefined }
  const steps: StepStyle[] = ["off", "off", "off", "off", "off"]
  let n = 0
  let label = ""
  const lo = localOnly(w)
  const fill = (k: number) => { n = k; for (let i = 0; i < k; i++) steps[i] = "on" }
  if (m === "local") { fill(1); label = "Not pushed" }
  else if (m === "pushed") { fill(2); label = lo ? `Pushed, ${lo} not pushed` : "Pushed, no PR" }
  else if (m === "gone") { fill(2); steps[1] = "bad"; label = "Remote branch deleted" }
  else if (m === "open") {
    fill(3)
    if (w.pr?.isDraft) { steps[2] = "draft"; label = "Draft PR" } else label = "PR open"
  } else if (m === "closed") { fill(3); steps[2] = "bad"; label = "PR closed" }
  else if (m === "merged-elsewhere") { fill(4); steps[3] = "half"; label = "Merged into a stacked branch" }
  else if (m === "merged") {
    if (rel.state === "released") { fill(5); label = `Released ${ago(repo?.release.date)}` }
    else {
      fill(4)
      if (rel.state === "no-releases") { steps[4] = "na"; label = w.merge?.via?.startsWith("base") ? "Merged through a stacked branch" : "Merged" }
      else if (rel.state === "unknown") { steps[4] = "unknown"; label = "Merged, release unknown" }
      else label = "Merged, not released"
    }
  } else if (m === "fresh") label = "No commits yet"
  else if (m === "missing") label = "Folder is missing"
  else if (m === "unknown") { steps.fill("unknown"); label = "Unknown" }
  const full = rel.state === "released" ? `Released in ${rel.tag}` : w.merge?.label ?? label
  return { steps, reached: n, label, full }
}

// The one reason a worktree cannot be removed, in two words.
export function removeBlocker(w: Worktree): string {
  if (w.dirty || w.untracked) return "Has changes"
  if (localOnly(w)) return "Not pushed"
  return "Cannot check"
}
