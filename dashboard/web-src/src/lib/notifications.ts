// Desktop notifications for a session that finished or needs you. Off until you
// turn them on in Settings, because the browser asks for permission on a click.
// The choices are kept in this browser, and every tab reads them.
//
// The server sends the notices on /api/notices, also to a hidden tab. One tab
// holds that stream (a browser lock): each notice shows one time, and many open
// tabs do not use up the browser's connections to the server. When that tab
// closes, the next one takes the lock. With no tab open, nothing shows. The
// installed app takes the lock from a tab: only its own notifications have the
// control center's name (app-install.ts).
import { computed, ref, watch } from "vue"
import { useLocalStorage, useWindowFocus } from "@vueuse/core"
import { inApp } from "./app-install"
import { checkWaiting } from "./badge"
import { noticeIcon } from "./center-tile"
import { NOTICE_DEFAULTS, noticeText, QUEUE, showsNotice, type Notice, type NoticeOptions, type Watching } from "./notices"
import { pageSessionId, queueTo, router, sessionTo, ui } from "./ui"

const RETRY_MS = 60_000

/** False in a browser without notifications. */
export const canNotify = "Notification" in window && "locks" in navigator
const wanted = useLocalStorage("acc.notifications", false)
export const noticeOptions = useLocalStorage<NoticeOptions>("acc.notifications.options", structuredClone(NOTICE_DEFAULTS), {
  mergeDefaults: (kept, defaults) => ({ ...defaults, ...kept, kinds: { ...defaults.kinds, ...kept.kinds } }),
})
const permission = ref(canNotify ? Notification.permission : "denied")
export const notificationsOn = computed(() => wanted.value && permission.value === "granted")
/** The browser refused, and asks no more: only its site settings can change that. */
export const notificationsBlocked = computed(() => permission.value === "denied")

export async function setNotifications(on: boolean) {
  if (on) permission.value = await Notification.requestPermission()
  wanted.value = on && permission.value === "granted"
  // It also shows whether the operating system lets the browser notify.
  if (wanted.value) sendTest()
}

/** An example with the current choices. */
export function sendTest() {
  const n: Notice = { session: "", agent: "claude", kind: "finished", title: "Test notification", terminal: false, text: "The reply shows here." }
  void notify(n, "acc.test")
}

/** The tag: a newer notification with the same one replaces the older one, and renotify alerts again. */
async function notify(n: Notice, tag: string): Promise<Notification> {
  const { title, body } = noticeText(n, noticeOptions.value)
  const options: NotificationOptions & { renotify: boolean } = {
    body, tag, icon: await noticeIcon(n.kind), renotify: true, silent: !noticeOptions.value.sound,
  }
  return new Notification(title, options)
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

async function show(n: Notice) {
  void checkWaiting() // the badge changes with the notification, not up to a minute later
  if (!showsNotice(n, readWatching()?.what ?? null, noticeOptions.value)) return
  const shown = await notify(n, `acc.${n.session}`)
  shown.onclick = () => {
    window.focus()
    // You stay in the Queue when this window shows it.
    void router.push(ui.view === "queue" ? queueTo(n.session) : sessionTo(n.session))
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
      events.addEventListener("notice", (e) => void show(JSON.parse((e as MessageEvent<string>).data) as Notice))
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

/** Listens while this tab holds the lock, until the signal aborts. */
async function takeTurns(signal: AbortSignal) {
  let steal = inApp
  while (!signal.aborted) {
    const held = new AbortController()
    const end = () => held.abort()
    signal.addEventListener("abort", end)
    try {
      await navigator.locks.request("acc.notices", steal ? { steal } : { signal }, () => (signal.aborted ? undefined : listen(held.signal)))
    } catch (e) {
      // AbortError: turned off while it waited, or the installed app took the lock: wait for it again.
      if ((e as Error).name !== "AbortError") throw e
    } finally {
      held.abort()
      signal.removeEventListener("abort", end)
    }
    // One time only, so that two app windows do not take it from each other without end.
    steal = false
  }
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
    void takeTurns(stop.signal)
  }, { immediate: true })
}
