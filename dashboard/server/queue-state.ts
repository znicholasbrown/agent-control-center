// When a session is out of the queue: archived, or snoozed. Both end with a new
// turn after the time they were set: a turn that a harness row records when it
// starts, and an app turn also when it ends. Other activity (idle reminders, tool calls, resume, session
// end) does not count. Times are epoch seconds (parseTime).
import { parseTime } from "./util.ts";

export const SNOOZE_MAX_DAYS = 366;

/** True when the session had a new turn after t. */
export type TurnAfter = (t: number) => boolean;

/**
 * appEnds: the newest turn end of each dispatch (DispatchView.last_end_at).
 * rows: the session rows. A record keeps no turn-end time, so a row counts from
 * the start of its turn, in any state and mode: the answer then stays true when
 * the next turn starts, or when Take over or an app send changes the mode.
 */
export function turnAfter(
  appEnds: (string | null)[], rows: { turn_started?: unknown }[],
): TurnAfter {
  return (t) => appEnds.some((end) => (parseTime(end) ?? 0) > t)
    || rows.some((r) => (parseTime(r.turn_started) ?? 0) > t);
}

/** Archived until a new turn after the archive time. */
export function archivedNow(archivedAt: number | null, hadTurn: TurnAfter): boolean {
  return archivedAt !== null && !hadTurn(archivedAt);
}

/** The stored snooze time while it is in the future and there is no new turn since the snooze; else null. */
export function snoozedUntil(
  m: { snoozed_until?: string; snoozed_at?: string }, hadTurn: TurnAfter, nowSec: number,
): string | null {
  const until = parseTime(m.snoozed_until);
  const at = parseTime(m.snoozed_at);
  if (until === null || at === null || until <= nowSec) return null;
  return hadTurn(at) ? null : m.snoozed_until!;
}

/** The end time of a new snooze, or null: not a time, not in the future, or too far ahead. */
export function snoozeTime(value: string, nowSec: number): number | null {
  const t = parseTime(value);
  return t === null || t <= nowSec || t > nowSec + SNOOZE_MAX_DAYS * 86400 ? null : t;
}
