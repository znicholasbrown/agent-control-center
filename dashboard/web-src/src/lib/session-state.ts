// The state glyphs (components/app/StateGlyph.vue): which glyph a session
// shows, and the word each glyph stands for. Pure, so the unit tests import it
// without the page (tests/web-chat.test.ts).
import type { Session, SessionState } from "./types"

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
 * True when the session's last activity came after this browser last saw it.
 * A session this browser never saw counts from `since`, the time the browser
 * first kept last-seen times, so older sessions do not all start unread.
 */
export function isUnread(lastAt: string, seen: string | undefined, since: string): boolean {
  const at = Date.parse(lastAt), was = Date.parse(seen ?? since)
  return !Number.isNaN(at) && (Number.isNaN(was) || at > was)
}

/**
 * The glyph for a session: its state, with waiting split by this browser's
 * last-seen time. A session that is open in a terminal and wants nothing from
 * you shows the terminal.
 */
export function sessionGlyph(c: Pick<Session, "state" | "last_at" | "terminal">, seen: string | undefined, since: string): Glyph {
  if (c.state === "ended") return "idle"
  const g = c.state !== "waiting" ? c.state : isUnread(c.last_at, seen, since) ? "unread" : "idle"
  return g === "idle" && c.terminal ? "terminal" : g
}

/** The glyph for a harness session's state. */
export const SESSION_GLYPH: Record<SessionState, Glyph> = {
  "needs-you": "needs-you",
  waiting: "unread",
  working: "working",
  idle: "idle",
  lost: "lost",
  ended: "idle",
}
