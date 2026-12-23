// A worktree's stage for the session card's shapes (spec 8.2): PRs with review
// comments without a reply first, then local changes, pushed, PR open, closed,
// and merged last. Pure, with type imports only, so the unit tests run it in
// node without the Vue toolchain (tests/web-worktree.test.ts).
import type { PullRequest, Worktree } from "./types.ts"

export type Stage = "comments" | "local" | "pushed" | "open" | "closed" | "merged"

export const STAGES: Stage[] = ["comments", "local", "pushed", "open", "closed", "merged"]

/**
 * Each stage's shape (spec 7), shared by the session card's small shapes
 * (WorktreeShapes) and the goal graph's nodes (StageNode), so both read as one
 * system. Size is the component's; use shapeOf for the draft variant.
 */
export const STAGE_SHAPE: Record<Stage, string> = {
  comments: "bg-track-pr outline-2 outline-offset-1 outline-state-cleanup",
  local: "border-[1.5px] border-dashed border-track-empty",
  pushed: "border-2 border-track-pushed",
  open: "bg-track-pr",
  closed: "border-2 border-dashed border-state-cleanup",
  merged: "bg-track-merged",
}

/** An open draft PR is an outlined disc (spec 7); every other stage uses STAGE_SHAPE. */
export function shapeOf(stage: Stage, draft: boolean): string {
  return stage === "open" && draft ? "border-2 border-track-pr bg-track-pr bg-clip-content p-[2px]" : STAGE_SHAPE[stage]
}

/** Uncommitted changes or commits not pushed (lib/format.ts hasLocalWork, without the missing folder). */
const hasLocal = (w: Worktree) => !!(w.dirty || w.untracked || (w.local_only_effective ?? w.local_only ?? 0))

/**
 * The stage, for order and shape only; the words come from lib/format.ts
 * stageWords. A stale PR (a merged PR of an earlier use of the branch name,
 * server/scan.ts) does not describe the worktree, so the merge state decides.
 * Merge states outside the five steps: fresh, missing, and unknown count as
 * local (work not proven to be on the remote); gone (remote branch deleted)
 * counts as pushed; merged-elsewhere as merged; trunk (the reference
 * checkout, nothing to push or merge) as merged, so it sorts last.
 */
export function stageOf(w: Worktree, pr: PullRequest | null): Stage {
  const p = pr?.stale ? null : pr
  if (p?.state === "OPEN" && (p.unanswered ?? 0) > 0) return "comments"
  if (hasLocal(w)) return "local"
  if (p?.state === "MERGED") return "merged"
  if (p?.state === "CLOSED") return "closed"
  if (p?.state === "OPEN") return "open"
  const m = w.merge?.state
  if (m === "merged" || m === "merged-elsewhere" || m === "trunk") return "merged"
  if (m === "closed") return "closed"
  if (m === "open") return "open"
  if (m === "pushed" || m === "gone") return "pushed"
  return "local"
}

/** Stable: items of one stage keep their order. */
export function orderWorktrees<T>(items: T[], stage: (t: T) => Stage): T[] {
  return items
    .map((t, i) => ({ t, i, r: STAGES.indexOf(stage(t)) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.t)
}
