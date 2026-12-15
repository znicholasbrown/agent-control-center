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

/** stale: the runner died, so a last turn without an end failed. */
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

/** The task's most recent dispatched session ("project/task" id), if any. */
export function newestDispatch<S extends { task: string | null; started_at: string | null; dispatch?: unknown }>(sessions: S[], taskId: string): S | undefined {
  return sessions
    .filter((s) => s.task === taskId && s.dispatch)
    .sort((a, b) => (b.started_at ?? "").localeCompare(a.started_at ?? ""))[0]
}
