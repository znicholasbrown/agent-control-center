// Which sessions a goal has, and what the goal list and the panel's Goal tab
// show for it: its state glyph (the most urgent of its open sessions), the
// request of a session that waits for you, and its newest activity. A goal has
// the sessions attached to it and the ones that ran in its worktrees. Archived
// sessions do not count.
import { computed } from "vue"
import { asksOnRow, goalGlyph, newest, sessionsByGoal } from "./goal-list"
import { glyphOf } from "./last-seen"
import { sessionNeeds } from "./sessions"
import { rowsOf } from "./session-rows"
import { goals, harnessSessions, sessions } from "./store"
import type { Glyph } from "./session-state"
import type { Goal, Session } from "./types"

/** Each goal id to its sessions, archived ones too, newest activity first. */
export const allSessionsByGoal = computed(() => {
  const m = sessionsByGoal(sessions.value)
  const byId = new Map(sessions.value.map((s) => [s.id, s]))
  const owner = new Map(harnessSessions.value.map((r) => [r.id, r.chat_id]))
  for (const t of goals.value) {
    const own = new Set(m.get(t.id) ?? [])
    for (const id of t.sessions) {
      const s = byId.get(owner.get(id) ?? "")
      if (s) own.add(s)
    }
    if (own.size) m.set(t.id, [...own].sort((a, b) => b.last_at.localeCompare(a.last_at)))
  }
  return m
})
/** Each goal id to its sessions that are not archived. */
export const openSessionsByGoal = computed(() =>
  new Map([...allSessionsByGoal.value].map(([id, ss]) => [id, ss.filter((s) => !s.archived)])))

const goalsBySession = computed(() => {
  const m = new Map<string, string[]>()
  for (const t of goals.value) if (t.goal) for (const s of allSessionsByGoal.value.get(t.id) ?? []) m.set(s.id, [...(m.get(s.id) ?? []), t.id])
  return m
})
/** The goals a session belongs to: the attached ones first, then the ones it ran for. */
export const goalsOf = (s: Session): string[] => [...new Set([...s.goals, ...(goalsBySession.value.get(s.id) ?? [])])]

export interface GoalState { glyph: Glyph; ask: string | null; sessions: Session[]; at: string | null }

export function goalState(t: Goal): GoalState {
  const ss = openSessionsByGoal.value.get(t.id) ?? []
  return {
    glyph: goalGlyph(ss.map(glyphOf)),
    ask: ss.flatMap((s) => rowsOf(s.id)).filter(asksOnRow).map(sessionNeeds).find((x) => !!x) ?? null,
    sessions: ss,
    at: newest([t.last_activity, ...ss.map((s) => s.last_at)]),
  }
}
