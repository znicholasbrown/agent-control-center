// What to call a session, and what it needs from you, in one place so every
// list, card, and panel says the same thing.
//
// The best source is the summary the server writes with the configured
// summarizer command ("Doing" and "Needs you", see dashboard/server/summarizer.ts).
// Without one, fall back to the agent's own name for the session, then the
// prompts, and for the request, to the agent's last message.
import { typed } from "./format"
import type { HarnessSession, Session, SessionState } from "./types"

export const isWaiting = (s: { state: SessionState }) => s.state === "waiting" || s.state === "needs-you"

/** Neither archived nor ended: the ones the sidebar counts and lists. */
export const isOpen = (s: Session) => !s.archived && s.state !== "ended"

/** A short name for the work the session does. */
export function sessionTitle(s: HarnessSession): string {
  return s.summary?.doing || typed(s.title) || typed(s.first_prompt) || typed(s.last_prompt) || "No prompt yet"
}

/** What a waiting session needs from you, in one line; null when it waits on nothing. */
export function sessionNeeds(s: HarnessSession): string | null {
  if (!isWaiting(s)) return null
  // A permission prompt or other notification is the exact request: it wins.
  if (s.state === "needs-you" && s.notification) return s.notification
  return s.summary?.needs_you || askOf(s.last_message) || s.notification || null
}

/** The question in an agent's reply, or else its first sentence. */
export function askOf(text: string | null | undefined): string | null {
  const t = (text ?? "").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim()
  if (!t) return null
  const sentences = t.split(/(?<=[.?!:])\s+(?=[A-Z0-9"'(])/)
  const ask = [...sentences].reverse().find((x) => x.endsWith("?"))
  return (ask ?? sentences[0]).replace(/[.:]$/, "")
}
