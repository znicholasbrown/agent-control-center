// Drafts kept in this browser's localStorage under acc.draft.<key>: the
// message box of each session (key: the session id, or "new" for the New session
// screen) and the project and goals of the New session screen ("new-setup").
// `drafts` holds every stored draft, so the page updates when one changes.
// It follows other tabs through the storage event.
import { ref } from "vue"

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

/** The New session screen's project and attached goals. */
export interface NewSessionSetup { project: string; goals: string[] }
