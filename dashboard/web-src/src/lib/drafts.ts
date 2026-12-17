// Drafts kept in this browser's localStorage under acc.draft.<key>: the
// message box of each chat (key: the chat id, or "new" for the New chat
// screen) and the project and tasks of the New chat screen ("new-setup").
// `drafts` holds every stored draft, so other parts of the page (the
// sidebar's Draft row) update when one changes. It follows other tabs
// through the storage event.
import { computed, ref } from "vue"

const PREFIX = "acc.draft."

function readAll(): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (!k?.startsWith(PREFIX)) continue
    try {
      out[k.slice(PREFIX.length)] = JSON.parse(localStorage.getItem(k) ?? "null")
    } catch {
      // A value this page did not write: leave it out.
    }
  }
  return out
}

export const drafts = ref<Record<string, unknown>>(readAll())
window.addEventListener("storage", (e) => {
  if (e.key === null || e.key.startsWith(PREFIX)) drafts.value = readAll()
})

export function readDraft(key: string): unknown {
  return drafts.value[key] ?? null
}

/** Stores the draft, or removes it when value is null. */
export function writeDraft(key: string, value: unknown) {
  const next = { ...drafts.value }
  if (value === null) {
    localStorage.removeItem(PREFIX + key)
    delete next[key]
  } else {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
    next[key] = value
  }
  drafts.value = next
}

/** The New chat screen's project and attached tasks. */
export interface NewChatSetup { project: string; tasks: string[] }

/** The New chat draft for the sidebar: its first line and its project. Null when the New chat box is empty. */
export const newChatDraft = computed(() => {
  const d = drafts.value.new as { text?: unknown } | undefined
  if (!d || typeof d.text !== "string") return null
  const s = drafts.value["new-setup"] as Partial<NewChatSetup> | undefined
  return {
    title: d.text.split("\n").find((l) => l.trim())?.trim() ?? "",
    project: typeof s?.project === "string" ? s.project : null,
  }
})
