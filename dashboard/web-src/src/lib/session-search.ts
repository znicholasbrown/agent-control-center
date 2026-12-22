// Session search (board T11): the filter language of query.ts over sessions:
// what each can be asked with is: and has:, and the excerpt a result shows.
// Pure, with type-only imports, so the unit tests run it in Node
// (tests/web-chat.test.ts). The store-backed part is in lib/session-find.ts;
// the server finds words in messages (GET /api/session/find).
import type { Glyph } from "./session-state"
import type { Facts, Kind, Page, Token } from "./query"
import type { HarnessSession, Session } from "./types"

export const SESSION: Kind = {
  name: "session",
  is: {
    "needs-you": "needs you",
    waiting: "waiting for you, read or not",
    unread: "has a reply you did not read",
    working: "working",
    idle: "idle, or you read the reply",
    lost: "stopped mid-turn",
    ended: "ended",
    terminal: "running in a terminal",
    open: "has a tab on this browser",
    archived: "archived session",
  },
  has: { goal: "has a goal", worktree: "has a worktree", project: "has a project" },
}

export const SEARCH_PAGE: Page = { kinds: [SESSION] }

/** What a session's facts need beyond its row. rows: its harness sessions. found: the words the server found in its messages. */
export interface SessionFactsContext { glyph: Glyph; open: boolean; goals: string[]; repos: string[]; rows: HarnessSession[]; found: string[] }

/** A harness session's texts that a search can find, most telling first; the excerpt comes from the first that matches. */
export const rowTexts = (s: HarnessSession) =>
  [s.summary?.needs_you, s.summary?.doing, s.last_message, s.last_prompt, s.first_prompt, s.title]

export function sessionFacts(c: Session, x: SessionFactsContext): Facts {
  const is: string[] = [c.state]
  if ((x.glyph === "unread" || x.glyph === "idle") && c.state === "waiting") is.push(x.glyph)
  if (c.terminal) is.push("terminal")
  if (x.open) is.push("open")
  if (c.archived) is.push("archived")
  const trees = x.rows.flatMap((r) => (r.worktree_id ? [r.worktree_id] : []))
  return {
    project: c.project ? [c.project] : [], repo: [...new Set([...x.repos, ...trees.map((w) => w.split("/")[1])])], is,
    has: [...(x.goals.length ? ["goal"] : []), ...(trees.length ? ["worktree"] : []), ...(c.project ? ["project"] : [])],
    updated: c.last_at, text: [c.id, c.title, c.auto_title, ...x.goals, ...trees, ...x.rows.flatMap((r) => [r.id, r.cwd, ...rowTexts(r)]), ...x.found],
  }
}

/** The words to look for in messages: every free-text word of the query, excluded ones too. */
export const freeWords = (tokens: Token[]) => [...new Set(tokens.filter((t) => !t.key).map((t) => t.value.toLowerCase()))]
/** The words a result highlights: the free-text words that are not excluded. */
export const wantedWords = (tokens: Token[]) => [...new Set(tokens.filter((t) => !t.key && !t.neg).map((t) => t.value.toLowerCase()))]

const BEFORE = 40
const AFTER = 110

/** The text around the first of `words` that a text contains, on one line; null when none does. Same cut as the server's. */
export function excerptOf(texts: (string | null | undefined)[], words: string[]): string | null {
  for (const w of words) {
    for (const text of texts) {
      if (!text) continue
      const at = text.toLowerCase().indexOf(w)
      if (at < 0) continue
      const start = Math.max(0, at - BEFORE)
      const end = Math.min(text.length, at + w.length + AFTER)
      let s = text.slice(start, end)
      if (start > 0) s = s.replace(/^\S*\s+/, "")
      if (end < text.length) s = s.replace(/\s+\S*$/, "")
      s = s.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim()
      return `${start > 0 ? "..." : ""}${s}${end < text.length ? "..." : ""}`
    }
  }
  return null
}

/** A text cut into parts, with `hit` on each part that is one of `words` (case-insensitive), for highlights. */
export function markWords(text: string, words: string[]): { text: string; hit: boolean }[] {
  const ws = words.filter(Boolean)
  if (!ws.length) return [{ text, hit: false }]
  const re = new RegExp(`(${ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length).join("|")})`, "gi")
  return text.split(re).filter(Boolean).map((p) => ({ text: p, hit: ws.includes(p.toLowerCase()) }))
}
