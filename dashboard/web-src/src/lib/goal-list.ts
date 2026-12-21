// The goal list in the sidebar (components/app/GoalList.vue): which goals it
// shows, the glyph each goal shows, and its time. Pure, with type-only
// imports, so the unit tests run it in Node (tests/web-chat.test.ts).
import type { Glyph } from "./chat-state"
import type { Token } from "./query"
import type { Goal, Session } from "./types"

/** Most urgent first. A goal shows the first of these that any of its chats or sessions has. */
export const GLYPH_ORDER: Glyph[] = ["needs-you", "lost", "working", "terminal", "unread", "idle", "archived"]

export function goalGlyph(glyphs: Glyph[]): Glyph {
  return GLYPH_ORDER.find((g) => glyphs.includes(g)) ?? "idle"
}

/**
 * The glyph of a goal's session that no chat shows: a terminal session, or a
 * dispatch from before chats. Null for an ended session and for a chat's own
 * session (the chat's glyph stands for it).
 */
export function sessionGlyph(s: Pick<Session, "state" | "mode" | "dispatch">): Glyph | null {
  if (s.state === "ended" || s.dispatch?.chat_id) return null
  if (s.state === "needs-you" || s.state === "lost") return s.state
  if (s.mode === "interactive") return "terminal"
  return s.state === "waiting" ? "unread" : s.state   // as SESSION_GLYPH in chat-state.ts
}

/** A session whose request goes on the goal row's second line: a permission prompt, or a terminal waiting for you. */
export const asksOnRow = (s: Pick<Session, "state" | "mode">) =>
  s.state === "needs-you" || (s.mode === "interactive" && s.state === "waiting")

/**
 * The goals the list shows without an is: in its filter: the active ones,
 * including an active goal that needs cleanup (its PR merged, its worktree
 * is gone), since its goal file still says the work goes on.
 */
export const listedByDefault = (t: Pick<Goal, "bucket" | "goal" | "status">) =>
  t.bucket === "inflight" || (t.bucket === "dangling" && !!t.goal && t.status === "active")

/** Paused, finished, and cleanup goals show only when the filter asks for them with is:. */
export const filterPicksBucket = (tokens: Token[]) => tokens.some((t) => t.key === "is" && !t.neg)

/** The newest of some ISO times; null when there are none. */
export function newest(times: (string | null | undefined)[]): string | null {
  let best: string | null = null
  for (const t of times) if (t && (!best || Date.parse(t) > Date.parse(best))) best = t
  return best
}

/** Each goal id to the chats attached to it, in the order given. */
export function chatsByGoal<C extends { goals: string[] }>(chats: C[]): Map<string, C[]> {
  const m = new Map<string, C[]>()
  for (const c of chats) for (const g of c.goals) m.set(g, [...(m.get(g) ?? []), c])
  return m
}

/** How far a worktree's work has gone, by the track's reached step (trackModel): 0 is none or unknown. */
export const STAGE_LABEL = ["No commits or unknown", "Not pushed", "Pushed", "PR open", "Merged", "Released"] as const

export interface RepoGroup<W> { repo: string; worktrees: W[]; counts: { stage: number; count: number }[] }

/**
 * A goal's worktrees in one group per repo, in the order of the first
 * worktree of each repo, with a count for each stage the group has (most
 * advanced stage first; stage 0 last).
 */
export function worktreeGroups<W extends { repo: string }>(ws: W[], stageOf: (w: W) => number): RepoGroup<W>[] {
  const byRepo = new Map<string, W[]>()
  for (const w of ws) byRepo.set(w.repo, [...(byRepo.get(w.repo) ?? []), w])
  return [...byRepo].map(([repo, list]) => {
    const n = new Map<number, number>()
    for (const w of list) n.set(stageOf(w), (n.get(stageOf(w)) ?? 0) + 1)
    const order = (s: number) => (s === 0 ? -1 : s)
    return { repo, worktrees: list, counts: [...n].map(([stage, count]) => ({ stage, count })).sort((a, b) => order(b.stage) - order(a.stage)) }
  })
}
