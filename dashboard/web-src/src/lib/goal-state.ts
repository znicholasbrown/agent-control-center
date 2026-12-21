// What the goal list and the panel's Goal tab show for a goal: its state
// glyph (the most urgent of its open chats and of its sessions that no chat
// stands for), the request of a session that waits for you, its open chat
// count, and its newest activity. Archived chats do not count.
import { computed } from "vue"
import { asksOnRow, chatsByGoal, goalGlyph, newest, sessionGlyph } from "./goal-list"
import { glyphOf } from "./last-seen"
import { sessionNeeds } from "./sessions"
import { chats, sessions } from "./store"
import type { Glyph } from "./chat-state"
import type { ChatSummary, Goal, Session } from "./types"

/** Each goal id to its chats that are not archived. */
export const openChatsByGoal = computed(() => chatsByGoal(chats.value.filter((c) => !c.archived)))
/** Each goal id to every chat attached to it, archived ones too. */
export const allChatsByGoal = computed(() => chatsByGoal(chats.value))

const sessionById = computed(() => new Map(sessions.value.map((s) => [s.id, s])))
const sessionsByChat = computed(() => {
  const m = new Map<string, Session[]>()
  for (const s of sessions.value) {
    const c = s.dispatch?.chat_id
    if (c) m.set(c, [...(m.get(c) ?? []), s])
  }
  return m
})

export interface GoalState { glyph: Glyph; ask: string | null; chats: ChatSummary[]; at: string | null }

export function goalState(t: Goal): GoalState {
  const cs = openChatsByGoal.value.get(t.id) ?? []
  const own = t.sessions.map((id) => sessionById.value.get(id)).filter((s): s is Session => !!s)
  const all = [...new Set([...own, ...cs.flatMap((c) => sessionsByChat.value.get(c.id) ?? [])])]
  return {
    glyph: goalGlyph([...cs.map(glyphOf), ...own.map(sessionGlyph).filter((g): g is Glyph => !!g)]),
    ask: all.filter(asksOnRow).map(sessionNeeds).find((x) => !!x) ?? null,
    chats: cs,
    at: newest([t.last_activity, ...cs.map((c) => c.last_at), ...own.map((s) => s.last_activity)]),
  }
}
