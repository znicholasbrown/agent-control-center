// When this browser last saw each chat, for the unread glyph. Kept per
// browser in localStorage under "acc.tabs" (never committed or synced); the
// chat tabs (lib/chat-tabs.ts) keep their open ids and active id in the same key.
import { useDocumentVisibility, useLocalStorage } from "@vueuse/core"
import { watch, type Ref } from "vue"
import { chatGlyph, type Glyph } from "./chat-state"
import type { ChatSummary } from "./types"

interface TabsState {
  /** Chat id to the ISO time this browser last saw it. */
  seen: Record<string, string>
  /** When this browser started to keep last-seen times. */
  since: string
  /** The chats open as tabs, in tab order. */
  open: string[]
  /** The active tab's chat id. */
  active: string | null
}

export const tabsState = useLocalStorage<TabsState>("acc.tabs", { seen: {}, since: new Date().toISOString(), open: [], active: null }, { mergeDefaults: true })

/** Mark a chat seen now, or at its last activity when that is later (clock skew). */
export function markSeen(id: string, lastAt?: string) {
  const at = Math.max(Date.now(), Date.parse(lastAt ?? "") || 0)
  tabsState.value = { ...tabsState.value, seen: { ...tabsState.value.seen, [id]: new Date(at).toISOString() } }
}

export const glyphOf = (c: Pick<ChatSummary, "id" | "state" | "last_at">): Glyph =>
  chatGlyph(c, tabsState.value.seen[c.id], tabsState.value.since)

/** Keep a chat marked seen while its page is open and the browser tab is visible. Call from the chat page. */
export function seeWhileOpen(id: Ref<string>, lastAt: Ref<string | undefined>) {
  const visibility = useDocumentVisibility()
  watch([id, lastAt, visibility], ([cid, at, v]) => {
    if (cid && v === "visible") markSeen(cid, at)
  }, { immediate: true })
}
