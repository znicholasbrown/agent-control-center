// Chat search (board T11): the filter language of query.ts over chats and the
// sessions that no chat stands for. What each can be asked with is: and has:,
// and the excerpt a result shows. Pure, with type-only imports, so the unit
// tests run it in Node (tests/web-chat.test.ts). The store-backed part is in
// lib/chat-find.ts; the server finds words in chat messages (GET /api/chat/find).
import type { Glyph } from "./chat-state"
import type { Facts, Kind, Page, Token } from "./query"
import type { ChatSummary, Session } from "./types"

export const CHAT: Kind = {
  name: "chat",
  is: {
    working: "working",
    "needs-you": "needs you",
    waiting: "waiting for your message, read or not",
    unread: "has a reply you did not read",
    idle: "waiting, and you read the reply",
    lost: "the runner stopped mid-turn",
    terminal: "running in a terminal",
    open: "has a tab on this browser",
    archived: "archived chat",
  },
  has: { goal: "has a goal" },
}

/** A session in chat search: the session values of filters.ts, plus terminal. */
export const SEARCH_SESSION: Kind = {
  name: "session",
  is: {
    "needs-you": "needs you", waiting: "waiting for you", working: "working", idle: "idle", lost: "lost", ended: "ended",
    terminal: "running in a terminal",
  },
  has: { goal: "has a goal", worktree: "has a worktree" },
}

export const SEARCH_PAGE: Page = { kinds: [CHAT, SEARCH_SESSION] }

/** What a chat's facts need beyond the chat row. found: the words the server found in its messages. */
export interface ChatContext { glyph: Glyph; open: boolean; repos: string[]; found: string[] }

export function chatFacts(c: ChatSummary, x: ChatContext): Facts {
  const is: string[] = [c.state]
  if (x.glyph === "unread" || x.glyph === "idle") is.push(x.glyph)
  if (x.open) is.push("open")
  if (c.archived) is.push("archived")
  return {
    project: [c.project], repo: x.repos, is, has: c.goals.length ? ["goal"] : [],
    updated: c.last_at, text: [c.id, c.title, c.auto_title, ...c.goals, ...x.found],
  }
}

/** A live session in a terminal (the goal list's terminal glyph). */
export const inTerminal = (s: Pick<Session, "mode" | "state">) => s.mode === "interactive" && s.state !== "ended"

/**
 * True when a chat can continue the session (Continue in chat): a session
 * that started in a terminal in a project, of a harness a chat runs, and that
 * no chat resumes yet.
 */
export const canContinueInChat = (s: Pick<Session, "dispatch" | "mode" | "project" | "agent">) =>
  !s.dispatch && s.mode === "interactive" && s.project !== null && (s.agent === "claude" || s.agent === "codex")

/** A session's texts that a search can find, most telling first; the excerpt comes from the first that matches. */
export const sessionTexts = (s: Session) =>
  [s.summary?.needs_you, s.summary?.doing, s.last_message, s.last_prompt, s.first_prompt, s.title]

export function sessionFacts(s: Session): Facts {
  return {
    project: s.project ? [s.project] : [], repo: s.worktree_id ? [s.worktree_id.split("/")[1]] : [],
    is: inTerminal(s) ? [s.state, "terminal"] : [s.state],
    has: [...(s.goal ? ["goal"] : []), ...(s.worktree_id ? ["worktree"] : [])],
    updated: s.last_activity, text: [s.id, s.cwd, s.goal, s.worktree_id, ...sessionTexts(s)],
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
