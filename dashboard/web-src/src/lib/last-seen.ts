// When this browser last saw each session, for the unread glyph. Kept per
// browser in localStorage under "acc.tabs" (never committed or synced); the
// session tabs (lib/session-tabs.ts) keep their open ids and active id in the same key.
import { useDocumentVisibility, useLocalStorage } from "@vueuse/core"
import { watch, type Ref } from "vue"
import { isUnread, sessionGlyph, type Glyph } from "./session-state"
import type { Session } from "./types"

interface TabsState {
  /** Session id to the ISO time this browser last saw it. */
  seen: Record<string, string>
  /** When this browser started to keep last-seen times. */
  since: string
  /** The sessions open as tabs, in tab order. */
  open: string[]
  /** The active tab's session id. */
  active: string | null
}

export const tabsState = useLocalStorage<TabsState>("acc.tabs", { seen: {}, since: new Date().toISOString(), open: [], active: null }, { mergeDefaults: true })

/** Mark a session seen now, or at its last activity when that is later (clock skew). */
export function markSeen(id: string, lastAt?: string) {
  const at = Math.max(Date.now(), Date.parse(lastAt ?? "") || 0)
  tabsState.value = { ...tabsState.value, seen: { ...tabsState.value.seen, [id]: new Date(at).toISOString() } }
}

export const glyphOf = (c: Pick<Session, "id" | "state" | "last_at" | "terminal">): Glyph =>
  sessionGlyph(c, tabsState.value.seen[c.id], tabsState.value.since)

/** The session had activity after this browser last saw it. */
export const unseen = (c: Pick<Session, "id" | "last_at">): boolean => isUnread(c.last_at, tabsState.value.seen[c.id], tabsState.value.since)

/** Keep a session marked seen while its page is open and the browser tab is visible. Call from the session page. */
export function seeWhileOpen(id: Ref<string>, lastAt: Ref<string | undefined>) {
  const visibility = useDocumentVisibility()
  watch([id, lastAt, visibility], ([cid, at, v]) => {
    if (cid && v === "visible") markSeen(cid, at)
  }, { immediate: true })
}
