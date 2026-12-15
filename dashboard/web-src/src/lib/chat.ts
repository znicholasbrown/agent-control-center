// The dispatch chat's items grouped into turns: each user message starts a
// turn, and the tool lines, agent text, and end that follow belong to it.
// Pure, so the unit tests import it without the page (tests/web-chat.test.ts).
import type { ChatItem, Tokens } from "./types"

export const STALE_ERROR = "The turn stopped without finishing"

export interface TurnEnd { ok: boolean; error: string | null; tokens: Tokens | null }
export interface ChatTurn {
  user: string
  agent: string[]
  tools: { name: string; summary: string }[]
  /** null while the turn runs. */
  end: TurnEnd | "stopped" | null
}

/** stale: no turn runs, so a last turn without an end failed. */
export function chatTurns(items: ChatItem[], stale: boolean): ChatTurn[] {
  const turns: ChatTurn[] = []
  const current = (): ChatTurn => {
    if (!turns.length) turns.push({ user: "", agent: [], tools: [], end: null })
    return turns[turns.length - 1]
  }
  for (const i of items) {
    if (i.type === "user") turns.push({ user: i.text, agent: [], tools: [], end: null })
    else if (i.type === "agent") current().agent.push(i.text)
    else if (i.type === "tool") current().tools.push({ name: i.name, summary: i.summary })
    else if (i.type === "stopped") current().end = "stopped"
    else current().end = { ok: i.ok, error: i.error ?? null, tokens: i.tokens }
  }
  const last = turns[turns.length - 1]
  if (stale && last && last.end === null) last.end = { ok: false, error: STALE_ERROR, tokens: null }
  return turns
}

/**
 * The turns of a fetched dispatch log. A last turn without an end while no
 * turn runs failed: its runner died, possibly in the middle of a write.
 */
export function logTurns(log: { items: ChatItem[]; running: boolean; stale: boolean } | null): ChatTurn[] {
  return log ? chatTurns(log.items, log.stale || !log.running) : []
}

/** The task's most recent dispatched session ("project/task" id), if any. */
export function newestDispatch<S extends { task: string | null; started_at: string | null; dispatch?: unknown }>(sessions: S[], taskId: string): S | undefined {
  return sessions
    .filter((s) => s.task === taskId && s.dispatch)
    .sort((a, b) => (b.started_at ?? "").localeCompare(a.started_at ?? ""))[0]
}

/**
 * The session row a panel id names. A Codex dispatch's row starts with the
 * dispatch id as its id and takes the thread id once the first turn reports
 * it, so an id that names no row falls back to the row with that dispatch id.
 */
export function findSession<S extends { id: string; dispatch?: { id: string } | null }>(sessions: S[], id: string): S | undefined {
  return sessions.find((s) => s.id === id) ?? sessions.find((s) => s.dispatch?.id === id)
}

/**
 * Loads the log of the dispatch a panel shows. Only the newest request
 * sets the log. When the dispatch changes, or the panel shows a session
 * without one (null), the old log is cleared at once, so that one session
 * never shows the chat of another.
 */
export function logLoader<L>(fetchLog: (id: string) => Promise<L>, set: (log: L | null) => void) {
  let seq = 0
  let shown: string | null = null
  return {
    async load(did: string | null) {
      const s = ++seq
      if (did !== shown) {
        shown = did
        set(null)
      }
      if (!did) return
      try {
        const l = await fetchLog(did)
        if (s === seq) set(l)
      } catch {
        if (s === seq) set(null)
      }
    },
  }
}
