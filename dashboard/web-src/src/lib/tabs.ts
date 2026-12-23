// The session tab list (components/app/TabBar.vue): open session ids in order and the
// active one. Pure, so the unit tests import it without the page
// (tests/web-chat.test.ts). The page keeps the list per browser (lib/session-tabs.ts).
import type { Session } from "./types"

export interface TabList { open: string[]; active: string | null }

/** Show a session as a tab (at the end when it has none) and make it active. */
export function withTab(t: TabList, id: string): TabList {
  return { open: t.open.includes(id) ? t.open : [...t.open, id], active: id }
}

/**
 * Hide a session's tab. When it was active, the tab to its right becomes active,
 * else the one to its left, else none.
 */
export function withoutTab(t: TabList, id: string): TabList {
  const i = t.open.indexOf(id)
  if (i === -1) return t
  const open = t.open.filter((x) => x !== id)
  if (t.active !== id) return { open, active: t.active }
  return { open, active: open[Math.min(i, open.length - 1)] ?? null }
}

/** Where Focus opens: the last active tab, else the first open tab, else the New session screen. */
export function focusTarget(openTabs: string[], lastActive: string | null): string {
  const id = lastActive && openTabs.includes(lastActive) ? lastActive : openTabs[0]
  return id ? `/sessions/${encodeURIComponent(id)}` : "/sessions/new"
}

/** Move a tab to the place of another tab (drag to reorder). */
export function moveTab(open: string[], id: string, to: string): string[] {
  const from = open.indexOf(id), at = open.indexOf(to)
  if (from === -1 || at === -1 || from === at) return open
  const out = open.filter((x) => x !== id)
  out.splice(at, 0, id)
  return out
}

/** The tab `step` places from the active one, wrapping at the ends. With no active tab, the first or last. */
export function stepTab(open: string[], active: string | null, step: number): string | null {
  if (!open.length) return null
  const i = active ? open.indexOf(active) : -1
  if (i === -1) return step > 0 ? open[0] : open[open.length - 1]
  return open[(((i + step) % open.length) + open.length) % open.length]
}

/**
 * The tab hotkeys, by physical key (KeyboardEvent.code), so Option does not
 * type a symbol in the message box: Option+1 to 9 open that tab, Option+[ and
 * Option+] the previous and next one.
 */
export function tabHotkey(e: Pick<KeyboardEvent, "code" | "altKey" | "metaKey" | "ctrlKey" | "shiftKey">): { index: number } | { step: number } | null {
  if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return null
  const d = /^Digit([1-9])$/.exec(e.code)
  if (d) return { index: Number(d[1]) - 1 }
  if (e.code === "BracketLeft") return { step: -1 }
  if (e.code === "BracketRight") return { step: 1 }
  return null
}

/** How many sessions a browser with no tabs opens. */
export const STARTING_TABS = 9

/** The sessions a browser with no tabs opens: the newest working and needs-you sessions that are not archived. */
export function startingTabs(chats: Pick<Session, "id" | "state" | "last_at" | "archived">[]): string[] {
  return chats
    .filter((c) => (c.state === "working" || c.state === "needs-you") && !c.archived)
    .sort((a, b) => (a.last_at < b.last_at ? 1 : a.last_at > b.last_at ? -1 : 0))
    .slice(0, STARTING_TABS)
    .map((c) => c.id)
}

/** The project filter as stored (lib/session-tabs.ts focusProject): a project that is not listed reads as null, All projects. */
export function storedProject(raw: string | null, projects: string[]): string | null {
  return raw && projects.includes(raw) ? raw : null
}

/** The sessions the New session screen offers to pick up: not archived, newest first, of one project when set. */
export function pickSessions(sessions: Session[], project: string | null): Session[] {
  return sessions
    .filter((s) => !s.archived && (!project || s.project === project))
    .sort((a, b) => (a.last_at < b.last_at ? 1 : a.last_at > b.last_at ? -1 : 0))
}

/** Where picking a session goes: its page. An open session switches to its tab; any other gets a new tab. */
export function pickTarget(id: string, openTabs: string[]): { path: string; newTab: boolean } {
  return { path: `/sessions/${encodeURIComponent(id)}`, newTab: !openTabs.includes(id) }
}

/**
 * The project of the New session box: the project the switcher picks, unless the
 * box's own is held (you chose it, or a link or a kept draft set it).
 */
export function boxProject(focus: string | null, current: string, held: boolean): string {
  return held || !focus ? current : focus
}
