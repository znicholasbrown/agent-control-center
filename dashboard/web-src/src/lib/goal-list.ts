// A goal's glyph and sessions, for the goal state (lib/goal-state.ts). Pure,
// with type-only imports, so the unit tests run it in Node (tests/web-chat.test.ts).
import type { Glyph } from "./session-state"
import type { HarnessSession } from "./types"

/** Most urgent first. A goal shows the first of these that any of its sessions has. */
export const GLYPH_ORDER: Glyph[] = ["needs-you", "lost", "working", "terminal", "unread", "idle", "archived"]

export function goalGlyph(glyphs: Glyph[]): Glyph {
  return GLYPH_ORDER.find((g) => glyphs.includes(g)) ?? "idle"
}

/** A session whose request goes on the goal row's second line: a permission prompt, or a terminal waiting for you. */
export const asksOnRow = (s: Pick<HarnessSession, "state" | "mode">) =>
  s.state === "needs-you" || (s.mode === "interactive" && s.state === "waiting")

/** The newest of some ISO times; null when there are none. */
export function newest(times: (string | null | undefined)[]): string | null {
  let best: string | null = null
  for (const t of times) if (t && (!best || Date.parse(t) > Date.parse(best))) best = t
  return best
}

/** Each goal id to the sessions attached to it, in the order given. */
export function sessionsByGoal<C extends { goals: string[] }>(chats: C[]): Map<string, C[]> {
  const m = new Map<string, C[]>()
  for (const c of chats) for (const g of c.goals) m.set(g, [...(m.get(g) ?? []), c])
  return m
}
