// Desktop notifications for a session that finished or needs you. Off until you
// turn them on in Settings, because the browser asks for permission on a click.
// The choice is kept in this browser.
//
// The server sends the notices on /api/notices, also to a hidden tab. One tab
// holds that stream (a browser lock): each notice shows one time, and many open
// tabs do not use up the browser's connections to the server. When that tab
// closes, the next one takes the lock. With no tab open, nothing shows.
import { computed, ref, watch } from "vue"
import { useLocalStorage, useWindowFocus } from "@vueuse/core"
import { noticeText, QUEUE, showsNotice, type Notice, type Watching } from "./notices"
import { pageSessionId, router, sessionTo, ui } from "./ui"

const RETRY_MS = 60_000

/** False in a browser without notifications. */
export const canNotify = "Notification" in window && "locks" in navigator
const wanted = useLocalStorage("acc.notifications", false)
const permission = ref(canNotify ? Notification.permission : "denied")
export const notificationsOn = computed(() => wanted.value && permission.value === "granted")
/** The browser refused, and asks no more: only its site settings can change that. */
export const notificationsBlocked = computed(() => permission.value === "denied")

export async function setNotifications(on: boolean) {
  if (on) permission.value = await Notification.requestPermission()
  wanted.value = on && permission.value === "granted"
  // It also shows whether the operating system lets the browser notify.
  if (wanted.value) new Notification("Notifications are on", { body: "You get one when an agent finishes or needs you.", tag: "acc.on" })
}

// What the focused tab shows, for the tab that holds the stream. A tab clears only its own entry.
const WATCHING_KEY = "acc.watching"
const tab = crypto.randomUUID()
function readWatching(): { tab: string; what: Watching } | null {
  try {
    return JSON.parse(localStorage.getItem(WATCHING_KEY) ?? "null")
  } catch {
    return null
  }
}
function setWatching(what: Watching) {
  if (what !== null) localStorage.setItem(WATCHING_KEY, JSON.stringify({ tab, what }))
  else if (readWatching()?.tab === tab) localStorage.removeItem(WATCHING_KEY)
}

function show(n: Notice) {
  if (!showsNotice(n, readWatching()?.what ?? null)) return
  // The tag: a newer notice of the session replaces the older one, and renotify alerts again.
  const options: NotificationOptions & { renotify: boolean } = { body: noticeText(n).body, tag: `acc.${n.session}`, renotify: true }
  const shown = new Notification(noticeText(n).title, options)
  shown.onclick = () => {
    window.focus()
    void router.push(sessionTo(n.session))
    shown.close()
  }
}

/** Reads the notices until the signal aborts. */
function listen(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let events: EventSource | undefined
    let retry: number | undefined
    const open = () => {
      events = new EventSource("/api/notices")
      events.addEventListener("notice", (e) => show(JSON.parse((e as MessageEvent<string>).data) as Notice))
      events.onerror = () => {
        // The browser connects again by itself, except after an HTTP error.
        if (events?.readyState === EventSource.CLOSED) retry = window.setTimeout(open, RETRY_MS)
      }
    }
    signal.addEventListener("abort", () => {
      window.clearTimeout(retry)
      events?.close()
      resolve()
    })
    open()
  })
}

/** Call once from the app root. */
export function startNotifications() {
  if (!canNotify) return
  const focused = useWindowFocus()
  watch(() => (!focused.value ? null : ui.view === "queue" ? QUEUE : pageSessionId.value), setWatching, { immediate: true })
  window.addEventListener("pagehide", () => setWatching(null))
  // Another tab can turn them on: the permission is then new here too.
  watch(wanted, () => { permission.value = Notification.permission })
  watch(notificationsOn, (on, _, onCleanup) => {
    if (!on) return
    const stop = new AbortController()
    onCleanup(() => stop.abort())
    navigator.locks.request("acc.notices", { signal: stop.signal }, () => listen(stop.signal)).catch(() => { /* turned off while it waited for the lock */ })
  }, { immediate: true })
}
