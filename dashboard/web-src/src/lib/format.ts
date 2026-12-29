// Pure display helpers. Every user-facing word for states lives here, so the
// page uses one term per concept (guidelines/writing.md).
import type { Bucket, Repo, SessionState, Worktree } from "./types"

export const BUCKET: Record<Bucket, { label: string; mark: string; text: string }> = {
  inflight: { label: "Active", mark: "bg-state-active", text: "text-state-active-foreground" },
  paused: { label: "Paused", mark: "bg-state-paused", text: "text-state-paused-foreground" },
  dangling: { label: "Needs cleanup", mark: "bg-state-cleanup", text: "text-state-cleanup-foreground" },
  archived: { label: "Finished", mark: "bg-state-finished", text: "text-muted-foreground" },
}

/** A session's state: the dot the session rows show, and its words. */
export const CHAT_STATE: Record<string, { mark: string; label: string }> = {
  working: { mark: "bg-session-working", label: "Working" },
  "needs-you": { mark: "bg-session-permission", label: "Needs you" },
  waiting: { mark: "bg-session-idle", label: "Waiting for your message" },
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
  "Has commits on this branch",
  "Branch is on the remote",
  "PR is open",
  "In the default branch",
  "In a release",
]

// Group headings on Needs attention, in display order. The row actions say
// what to do, so a heading only names the problem.
export const GROUP: Record<string, string> = {
  "merged-not-done": "Merged, goal still open",
  "pr-closed": "PR closed without merging",
  "done-worktree": "Finished, worktree still on disk",
  "done-unsaved": "Finished, with work not on the remote",
  "worktree-missing": "Worktree not found",
  "session-lost": "Session stopped without saving",
  stale: "No activity for 14 days or more",
  "no-goal": "Worktrees without a goal",
  "worktree-missing-dir": "Worktree folder missing",
  "unknown-status": "Unknown status",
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

/** ago(), with weeks, months, and years for older times: "2 weeks ago". For messages, which can be old. */
export function agoDate(iso: string, nowMs = Date.now()): string {
  const d = Math.floor((nowMs - Date.parse(iso)) / 86400e3)
  if (!(d >= 7)) return ago(iso)
  const [n, unit] = d < 30 ? [Math.floor(d / 7), "week"] : d < 365 ? [Math.floor(d / 30), "month"] : [Math.floor(d / 365), "year"]
  return `${plural(n as number, unit as string)} ago`
}

/** A time ahead, short: "15:30" today, "Mon 10:00" within a week, else "Jan 12, 10:00". In the browser's own time format. */
export function shortTime(iso: string, nowMs = Date.now()): string {
  const at = new Date(iso)
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
  if (at.toDateString() === new Date(nowMs).toDateString()) return time
  const soon = at.getTime() - nowMs < 6 * 86400e3
  return `${at.toLocaleDateString(undefined, soon ? { weekday: "short" } : { month: "short", day: "numeric" })}${soon ? "" : ","} ${time}`
}

/** How long since a time, without "ago": "3 min", "5 h", "2 days". */
export function since(iso: string | null | undefined): string {
  if (!iso) return "unknown"
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))} min`
  if (s < 86400) return `${Math.floor(s / 3600)} h`
  const d = Math.floor(s / 86400)
  return d === 1 ? "1 day" : `${d} days`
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

// Markdown emphasis in goal file titles reads as noise in a list.
export const plain = (s: string | null | undefined) =>
  String(s ?? "").replace(/`([^`]*)`/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1")

// Injected messages (subagent reports, notifications) start with "<": not the user's words.
export const typed = (p: string | null | undefined) => (p && !/^\s*</.test(p) ? p : null)

export const localOnly = (w: Worktree) => w.local_only_effective ?? w.local_only ?? 0
export const hasLocalWork = (w: Worktree) => !!(w.dirty || w.untracked || localOnly(w) || w.missing)
/** What a worktree needs next: the Worktrees page groups (lib/icons WORKTREE_ICON). */
export const worktreeKind = (w: Worktree): "unsaved" | "progress" | "ready" => (hasLocalWork(w) ? "unsaved" : w.cleanup?.suggested ? "ready" : "progress")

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
  else if (m === "pushed") { fill(2); label = lo ? `Pushed, ${plural(lo, "commit")} not pushed` : "Pushed, no PR" }
  else if (m === "gone") { fill(2); steps[1] = "bad"; label = "Remote branch deleted" }
  else if (m === "open") {
    fill(3)
    if (w.pr?.isDraft) { steps[2] = "draft"; label = "Draft PR" } else label = "PR open"
  } else if (m === "closed") { fill(3); steps[2] = "bad"; label = "PR closed" }
  else if (m === "merged-elsewhere") { fill(4); steps[3] = "half"; label = "Merged into another branch" }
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

/**
 * A worktree's stage in words, for the session card's worktree popover:
 * "Has changes" when it has uncommitted files, else the track's words
 * (trackModel), else the server's label (the reference checkout), with the
 * commits not pushed when the track's words leave them out.
 */
export function stageWords(w: Worktree, repo?: Repo): string {
  if (w.dirty || w.untracked) return "Has changes"
  const label = trackModel(w, repo).label || w.merge?.label || "Unknown"
  const lo = localOnly(w)
  // A merged branch with commits not pushed counts as local changes (spec 8.2): say so.
  return lo && !label.includes("not pushed") && w.merge?.state !== "local" ? `${label}, ${plural(lo, "commit")} not pushed` : label
}

// The one reason a worktree cannot be removed, in two words.
export function removeBlocker(w: Worktree): string {
  if (w.dirty || w.untracked) return "Has changes"
  if (localOnly(w)) return "Not pushed"
  return "Push state unknown"
}

// The most recent thing that happened to a goal, for the one time a row shows:
// a release, a merge, a commit, session activity, or a goal file update.
export interface LastEvent { at: string; what: string }
export function lastEvent(
  t: { last_activity: string | null; updated?: string | null },
  ws: Worktree[],
  sessionTimes: (string | null | undefined)[],
  repoOf?: (w: Worktree) => Repo | undefined,
): LastEvent | null {
  const ev: [string | null | undefined, string][] = [
    [t.last_activity, "Last activity"],
    [t.updated, "Goal file updated"],
    ...ws.flatMap((w): [string | null | undefined, string][] => [
      [w.head?.date, "Last commit"],
      [w.pr?.mergedAt, "Merged"],
      [w.released?.state === "released" ? repoOf?.(w)?.release.date : null, "Released"],
    ]),
    ...sessionTimes.map((at) => [at, "Session activity"] as [string | null | undefined, string]),
  ]
  let best: LastEvent | null = null
  for (const [at, what] of ev) {
    if (!at) continue
    const ms = Date.parse(at)
    if (!Number.isNaN(ms) && (!best || ms > Date.parse(best.at))) best = { at, what }
  }
  return best
}

// Why a session ended, in words. "other" says nothing.
export const END_REASON: Record<string, string> = {
  exited: "exited", cleared: "cleared", "logged-out": "logged out", other: "",
}
/** A PR's review decision in words ("approved", "changes requested", "review required"), as PrState says it. */
export const reviewWords = (decision: string | null | undefined) => (decision ? decision.toLowerCase().replace(/_/g, " ") : "")
export const lowerFirst = (s?: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : "")
// A worktree's local state, only what is there: "Clean" when nothing is uncommitted or unpushed.
export function localState(w: Worktree) {
  if (w.dirty == null) return "Not checked"
  const parts = localParts(w)
  return parts.length ? parts.join(", ") : "Clean"
}
/** What a worktree holds that is not on the remote, one phrase per kind: changed files, untracked files, unpushed commits. */
export function localParts(w: Worktree): string[] {
  const parts = []
  if (w.dirty) parts.push(plural(w.dirty, "changed file"))
  if (w.untracked) parts.push(plural(w.untracked, "untracked file"))
  if (localOnly(w)) parts.push(plural(localOnly(w), "unpushed commit"))
  return parts
}
