// Keeps the screen awake while a session is working and this tab is visible,
// so the machine does not idle-sleep and stop the agent mid-turn.
//
// The browser releases a screen wake lock by itself when the tab is hidden,
// so the lock is asked for again each time the tab becomes visible. Browsers
// without the Wake Lock API, or that refuse it, change nothing.
import { computed, watch } from "vue"
import { sessions } from "./store"

const working = computed(() => sessions.value.some((c) => c.state === "working"))
let lock: WakeLockSentinel | null = null

async function sync() {
  const want = working.value && document.visibilityState === "visible"
  if (want && !lock && "wakeLock" in navigator) {
    try {
      lock = await navigator.wakeLock.request("screen")
      lock.addEventListener("release", () => { lock = null })
    } catch {
      lock = null
    }
  } else if (!want && lock) {
    const held = lock
    lock = null
    await held.release()
  }
}

/** Call once from the app root. */
export function keepAwakeWhileWorking() {
  watch(working, () => void sync(), { immediate: true })
  document.addEventListener("visibilitychange", () => void sync())
}
