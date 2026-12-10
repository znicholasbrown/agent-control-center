// Feedback for writes, in addition to the toast: which items have a write in
// progress (their buttons show a spinner and their rows dim), and which items
// just changed (their rows show a short highlight).
// Keys name an item: "task:<id>", "worktree:<id>", "session:<id>",
// "project:<slug>", "clone:<slug>/<repo>".
import { reactive } from "vue"

const pendingKeys = reactive(new Set<string>())
const flashedKeys = reactive(new Map<string, number>())
const FLASH_MS = 1600

export const isPending = (key: string) => pendingKeys.has(key)
/** The flash counter for a key, or 0. Use it as a :key so each change restarts the animation. */
export const flashOf = (key: string) => flashedKeys.get(key) ?? 0

export function flash(key: string) {
  const n = (flashedKeys.get(key) ?? 0) + 1
  flashedKeys.set(key, n)
  window.setTimeout(() => { if (flashedKeys.get(key) === n) flashedKeys.delete(key) }, FLASH_MS)
}

/** Mark keys pending while fn runs. */
export async function pending<T>(keys: string | string[], fn: () => Promise<T>): Promise<T> {
  const ks = Array.isArray(keys) ? keys : [keys]
  for (const k of ks) pendingKeys.add(k)
  try { return await fn() } finally { for (const k of ks) pendingKeys.delete(k) }
}
