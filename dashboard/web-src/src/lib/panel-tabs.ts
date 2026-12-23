// The session panel's tabs: four fixed ones (Files, Context, Goal,
// Subagents), then one closable tab per opened file, diff, or subagent result,
// and which tab shows. Pure, so the unit tests import it without the page
// (tests/web-focus.test.ts). The page keeps one state per session
// (lib/open-files.ts).
import { openTab } from "./files.ts"

export const FIXED_TABS = ["files", "context", "goal", "subagents"] as const
export type FixedTab = (typeof FIXED_TABS)[number]

/** A tab you opened and can close. A subagent's `harness` is its harness session, which the server needs to read it. */
export type ClosableTab = { file: string } | { diff: string } | { subagent: string; harness: string; name: string }
export type PanelTab = FixedTab | ClosableTab

export interface PanelState { tabs: ClosableTab[]; active: PanelTab }

/** One string per tab: equal tabs have equal keys. */
export function tabKey(t: PanelTab): string {
  if (typeof t === "string") return t
  if ("file" in t) return `file:${t.file}`
  if ("diff" in t) return `diff:${t.diff}`
  return `subagent:${t.subagent}`
}

/** Shows the tab; a closable tab that is not open yet goes at the end. */
export function openPanelTab(s: PanelState, tab: PanelTab): PanelState {
  if (typeof tab === "string" || s.tabs.some((t) => tabKey(t) === tabKey(tab))) return { tabs: s.tabs, active: tab }
  return { tabs: [...s.tabs, tab], active: tab }
}

/**
 * Opens a file tab and shows it. At the file tab limit (files.ts openTab) the
 * oldest file tab without edits closes; `dropped` has the paths that closed.
 */
export function openFileTab(s: PanelState, path: string, edited: Set<string>): { state: PanelState; dropped: string[] } {
  const paths = s.tabs.flatMap((t) => ("file" in t ? [t.file] : []))
  const kept = new Set(openTab(paths, path, edited))
  const tabs = s.tabs.filter((t) => !("file" in t) || kept.has(t.file))
  return { state: openPanelTab({ tabs, active: s.active }, { file: path }), dropped: paths.filter((p) => !kept.has(p)) }
}

/**
 * Closes a tab. When it showed, the tab to its left shows: the closable tab
 * before it, else the last of the fixed tabs on screen (`fixed`).
 */
export function closePanelTab(s: PanelState, tab: ClosableTab, fixed: readonly FixedTab[] = FIXED_TABS): PanelState {
  const key = tabKey(tab)
  const i = s.tabs.findIndex((t) => tabKey(t) === key)
  if (i < 0) return s
  const tabs = s.tabs.filter((_, n) => n !== i)
  if (tabKey(s.active) !== key) return { tabs, active: s.active }
  return { tabs, active: tabs[i - 1] ?? fixed[fixed.length - 1] ?? "files" }
}

const text = (v: unknown): v is string => typeof v === "string" && v !== ""
function storedTab(v: unknown): ClosableTab | null {
  if (typeof v !== "object" || v === null) return null
  const t = v as Record<string, unknown>
  if (text(t.file)) return { file: t.file }
  if (text(t.diff)) return { diff: t.diff }
  if (text(t.subagent) && text(t.harness) && text(t.name)) return { subagent: t.subagent, harness: t.harness, name: t.name }
  return null
}

/** A stored state as read back: a tab this page does not know is dropped, and Files shows in its place. */
export function storedPanel(raw: unknown): PanelState {
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as { tabs?: unknown; active?: unknown }
  let s: PanelState = { tabs: [], active: "files" }
  for (const v of Array.isArray(o.tabs) ? o.tabs : []) {
    const t = storedTab(v)
    if (t) s = openPanelTab(s, t)
  }
  const fixed = FIXED_TABS.find((f) => f === o.active)
  const shown = storedTab(o.active)
  const open = shown && s.tabs.find((t) => tabKey(t) === tabKey(shown))
  return { tabs: s.tabs, active: fixed ?? open ?? "files" }
}

/** One session's state out of the stored states of all sessions. */
export function panelStateOf(all: Record<string, unknown>, session: string): PanelState {
  return storedPanel(Object.hasOwn(all, session) ? all[session] : undefined)
}
