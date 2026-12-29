// The queue's page logic: which sessions wait for you and in what order, when a
// snooze ends, and the double press. Pure, with type imports only, so the unit
// tests run it in node without the Vue toolchain.

import type { HarnessSession, Session, Snapshot } from "./types.ts"

export type SnoozeRule = "1h" | "3h" | "1d" | "mon10" | { at: string }

export const SNOOZE_RULES: { rule: SnoozeRule; label: string }[] = [
  { rule: "1h", label: "1 hour" },
  { rule: "3h", label: "3 hours" },
  { rule: "1d", label: "1 day" },
  { rule: "mon10", label: "Monday 10:00" },
]

/** How long a sent reply is held before it goes out. */
export const HOLD_MS = 5000
/** How long after the send Cmd+Z can still undo it. */
export const UNDO_MS = 60000
/** How long the message with the Undo button shows. Cmd+Z works after it is gone. */
export const UNDO_TOAST_MS = 10000

const HOUR = 3600e3
const DAY = 24 * HOUR

/** When the snooze ends. Null for a chosen time that is not ahead of now, or more than 366 days ahead. */
export function snoozeTime(rule: SnoozeRule, now: Date): Date | null {
  if (rule === "1h") return new Date(now.getTime() + HOUR)
  if (rule === "3h") return new Date(now.getTime() + 3 * HOUR)
  if (rule === "1d") return new Date(now.getTime() + DAY)
  if (rule === "mon10") {
    // The next Monday at 10:00 local time; today counts until 10:00.
    const at = new Date(now)
    at.setDate(at.getDate() + ((8 - at.getDay()) % 7))
    at.setHours(10, 0, 0, 0)
    if (at <= now) at.setDate(at.getDate() + 7)
    return at
  }
  const at = new Date(rule.at)
  const ahead = at.getTime() - now.getTime()
  // An unreadable date gives NaN, which fails both comparisons.
  return ahead > 0 && ahead <= 366 * DAY ? at : null
}

/** True when you archived the session, or its snooze has not ended: it is not in the Queue. */
export const setAside = (s: Session, nowMs: number): boolean =>
  s.archived || (s.snoozed_until !== null && Date.parse(s.snoozed_until) > nowMs)

/** The newest summary among one session's harness rows: the card shows it, and the pile order reads it. */
export const newestSummary = (rows: HarnessSession[]) =>
  [...rows].sort((a, b) => (b.last_activity ?? "").localeCompare(a.last_activity ?? "")).find((r) => r.summary)?.summary ?? null

/** True when the session waits for your reply. */
export const waits = (s: Pick<Session, "state">): boolean => s.state === "waiting" || s.state === "needs-you"

/** The states that do not wait for you, in Queue order. */
const REST = ["lost", "working", "idle", "ended"]

/**
 * Every session that is not set aside, from the app or a terminal. First those
 * that wait for your reply: questions, then the longest wait. Then the rest by
 * state (REST), newest activity first.
 */
export function pileOf(sessions: Session[], asks: (s: Session) => boolean, nowMs: number): Session[] {
  const rank = (s: Session) => {
    if (waits(s)) return asks(s) ? 0 : 1
    const i = REST.indexOf(s.state)
    return 2 + (i < 0 ? REST.length : i)
  }
  return sessions
    .filter((s) => !setAside(s, nowMs))
    .sort((a, b) => rank(a) - rank(b)
      || (Date.parse(a.last_at) - Date.parse(b.last_at)) * (waits(a) ? 1 : -1)
      || a.id.localeCompare(b.id))
}

/** The sessions attached to a goal now, newest activity first. */
export const goalSessions = (snapshot: Pick<Snapshot, "sessions">, goalId: string): Session[] =>
  snapshot.sessions.filter((s) => s.goals.includes(goalId))
    .sort((a, b) => Date.parse(b.last_at) - Date.parse(a.last_at) || a.id.localeCompare(b.id))

/** A goal's sessions that are not set aside, in Queue order: the pile of the goal page's overlay. */
export const goalPile = (sessions: Session[], asks: (s: Session) => boolean, nowMs: number): Session[] =>
  pileOf(sessions, asks, nowMs)

/** Where the current session is in the pile: the first one when it left, -1 for an empty pile. */
export function keepCurrent(pile: Session[], currentId: string | null): number {
  if (!pile.length) return -1
  return Math.max(0, pile.findIndex((s) => s.id === currentId))
}

/** The position `by` steps from `index` in a pile of n cards. The pile has no ends: after the last card comes the first. */
export const stepIndex = (index: number, by: number, n: number): number => (((index + by) % n) + n) % n

/** The cards that come after the current one, at most `max`: after the last card comes the first. */
export const nextInPile = <T>(pile: T[], index: number, max: number): T[] =>
  Array.from({ length: Math.max(0, Math.min(max, pile.length - 1)) }, (_, i) => pile[stepIndex(index, i + 1, pile.length)])

/** The snoozed sessions, the one that comes back first at the start. Archived ones are out. */
export const snoozedOf = (sessions: Session[], nowMs: number): Session[] =>
  sessions.filter((s) => !s.archived && setAside(s, nowMs))
    .sort((a, b) => Date.parse(a.snoozed_until!) - Date.parse(b.snoozed_until!) || a.id.localeCompare(b.id))

/** A working session with no new log item for this long is stuck (spec 10.3). */
export const STUCK_MS = 600_000

/** Whole minutes since the last log item of a stuck working session; null when it is not stuck. */
export function stuckMinutes(s: { state: string; last_item_at: string | null }, nowMs: number): number | null {
  if (s.state !== "working" || !s.last_item_at) return null
  const ms = nowMs - Date.parse(s.last_item_at)
  return ms >= STUCK_MS ? Math.floor(ms / 60_000) : null
}

/** A session card's stuck minutes: the longest among its sessions that work now; null when none is stuck. */
export function cardStuckMinutes(s: Pick<Session, "state" | "working_item_at">, nowMs: number): number | null {
  const all = Object.values(s.working_item_at ?? {}).flatMap((at) => stuckMinutes({ state: s.state, last_item_at: at }, nowMs) ?? [])
  return all.length ? Math.max(...all) : null
}

/** The window of a double press. */
export const DOUBLE_PRESS_MS = 400

/** Says whether a key press is the second of the same key within the window. A third press starts over. */
export function doublePress(windowMs = DOUBLE_PRESS_MS): (key: string, atMs: number) => 1 | 2 {
  let last: { key: string; at: number } | null = null
  return (key, atMs) => {
    const second = last !== null && last.key === key && atMs - last.at <= windowMs
    last = second ? null : { key, at: atMs }
    return second ? 2 : 1
  }
}
