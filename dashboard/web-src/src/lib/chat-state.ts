// The state glyphs (components/app/StateGlyph.vue): which glyph a chat or a
// session shows, and the word each glyph stands for. Pure, so the unit tests
// import it without the page (tests/web-chat.test.ts).
import type { ChatSummary, SessionState } from "./types"

export type Glyph = "working" | "needs-you" | "unread" | "idle" | "terminal" | "lost" | "archived"

export const GLYPH_LABEL: Record<Glyph, string> = {
  working: "Working",
  "needs-you": "Needs you",
  unread: "Waiting for your message",
  idle: "Idle",
  terminal: "Running in a terminal",
  lost: "Lost",
  archived: "Archived",
}

/**
 * True when the chat's last activity came after this browser last saw it.
 * A chat this browser never saw counts from `since`, the time the browser
 * first kept last-seen times, so older chats do not all start unread.
 */
export function isUnread(lastAt: string, seen: string | undefined, since: string): boolean {
  const at = Date.parse(lastAt), was = Date.parse(seen ?? since)
  return !Number.isNaN(at) && (Number.isNaN(was) || at > was)
}

/** The glyph for a chat: its server state, with waiting split by this browser's last-seen time. */
export function chatGlyph(c: Pick<ChatSummary, "state" | "last_at">, seen: string | undefined, since: string): Glyph {
  if (c.state !== "waiting") return c.state
  return isUnread(c.last_at, seen, since) ? "unread" : "idle"
}

/** The glyph for a session state. Session labels stay their own (lib/format.ts SESSION). */
export const SESSION_GLYPH: Record<SessionState, Glyph> = {
  "needs-you": "needs-you",
  waiting: "unread",
  working: "working",
  idle: "idle",
  lost: "lost",
  ended: "idle",
}
