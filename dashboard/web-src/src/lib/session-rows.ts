// The harness sessions behind a session: what it asks, what it does now, and
// where it runs come from these records.
import { computed } from "vue"
import { sessionNeeds } from "./sessions"
import { harnessSessions } from "./store"
import type { HarnessSession, Session } from "./types"

const bySession = computed(() => {
  const m = new Map<string, HarnessSession[]>()
  for (const r of harnessSessions.value) m.set(r.chat_id, [...(m.get(r.chat_id) ?? []), r])
  for (const rows of m.values()) rows.sort((a, b) => (b.last_activity ?? "").localeCompare(a.last_activity ?? ""))
  return m
})
/** A session's harness sessions, newest activity first. */
export const rowsOf = (id: string): HarnessSession[] => bySession.value.get(id) ?? []
/** The harness session that gives a session its state, else its newest one. */
export const leadRow = (s: Session): HarnessSession | undefined => rowsOf(s.id).find((r) => r.state === s.state) ?? rowsOf(s.id)[0]
/** What a session needs from you, in one line; null when it waits on nothing. */
export function needsOf(s: Session): string | null {
  const r = leadRow(s)
  return r ? sessionNeeds(r) : null
}
