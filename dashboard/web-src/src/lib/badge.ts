// The count of unread sessions that wait for you, outside the page: a number on the
// installed app's icon, and a dot on the browser tab's icon
// (components/app/CenterFavicon.vue).
//
// A visible page has the sessions already. A hidden page does not load them
// (store.ts), so it asks the server for only those that wait. Which ones are
// read is kept in this browser (last-seen.ts).
import { ref, watch } from "vue"
import { unseen } from "./last-seen"
import { unreadPile } from "./queue-actions"
import { lastGood, snapshot } from "./store"
import type { Session } from "./types"

/** While hidden. The browser can slow this to one time a minute. */
const HIDDEN_CHECK_MS = 10_000

/** Null until the first count: the badge from before a reload stays until then. */
export const unreadCount = ref<number | null>(null)

/** Asks the server, when the page is hidden. */
export async function checkWaiting() {
  if (!document.hidden) return
  try {
    const r = await fetch("/api/waiting", { cache: "no-store" })
    if (!r.ok) return
    const { waiting } = (await r.json()) as { waiting: Pick<Session, "id" | "last_at">[] | null }
    // The page can show again during the request: its own sessions are then newer.
    if (waiting !== null && document.hidden) unreadCount.value = waiting.filter(unseen).length
  } catch {
    // The server does not answer: keep the last count.
  }
}

/** Call once from the app root. */
export function startBadge() {
  // lastGood: each load counts again, because the count can differ from the one the server gave.
  watch([() => unreadPile.value.length, lastGood], ([n, loaded]) => {
    if (!document.hidden && loaded && !snapshot.value?.loading) unreadCount.value = n
  }, { immediate: true })
  void checkWaiting()
  window.setInterval(() => void checkWaiting(), HIDDEN_CHECK_MS)
  // Only an installed app shows it. A browser without badges has no such function, and one can refuse it.
  watch(unreadCount, (n) => {
    if (n !== null && "setAppBadge" in navigator) navigator.setAppBadge(n).catch(() => {})
  })
}
