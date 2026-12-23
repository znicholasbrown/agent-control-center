// What the panel's Context and Subagents tabs show of a session's turns and
// subagents. Pure: the unit tests import it without the page
// (tests/web-focus.test.ts), and the server's http.ts takes firstLine from it.
import type { Glyph } from "./session-state.ts"
import type { SubagentRecord } from "./types.ts"

/** A record as GET /api/session/subagents lists it. */
export type ListedSubagent = SubagentRecord & { first_line: string | null }
/** With its harness session, which the server needs to read its result. */
export type SubagentRow = ListedSubagent & { harness: string }

export interface SubagentGroup { turn: string; at: string; rows: SubagentRow[] }

/**
 * The subagents grouped under the turn that started them (the last turn that
 * began at or before them), newest turn first; in a group, oldest first. A turn
 * that started none has no group. With no turns at all, one group with turn "".
 */
export function subagentGroups(records: SubagentRow[], turns: { key: string; at: string }[]): SubagentGroup[] {
  const byTime = [...turns].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const groups = new Map<string, SubagentGroup>()
  for (const r of [...records].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))) {
    const turn = byTime.filter((t) => Date.parse(t.at) <= Date.parse(r.started_at)).at(-1) ?? byTime[0]
    const key = turn?.key ?? ""
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { turn: key, at: turn?.at ?? r.started_at, rows: [] }))
    g.rows.push(r)
  }
  return [...groups.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

/** The first line with text, without its Markdown marks; null when there is none. */
export function firstLine(text: string | null | undefined): string | null {
  for (const line of (text ?? "").split("\n")) {
    const plain = line.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+)+/, "").replace(/\*\*|__|`/g, "").trim()
    if (plain) return plain
  }
  return null
}

/** A length of time in whole minutes, one at least: "6 min", "1 h 49 min". */
export function duration(from: string, to: string | number): string {
  const end = typeof to === "number" ? to : Date.parse(to)
  const min = Math.max(1, Math.round((end - Date.parse(from)) / 60_000))
  if (min < 60) return `${min} min`
  return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`
}

/** "Dec 19". */
export const shortDate = (at: string): string => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })

export const subagentGlyph = (state: SubagentRecord["state"]): Glyph => (state === "running" ? "working" : state === "failed" ? "lost" : "idle")
export const SUBAGENT_STATE: Record<SubagentRecord["state"], string> = { running: "Working", done: "Ended", failed: "Failed", unknown: "Ended" }
