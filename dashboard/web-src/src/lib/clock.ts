// A clock that ticks every second while the component that uses it is
// mounted, for running timers. The store's shared clock ticks every 30 s.
import { onBeforeUnmount, onMounted, ref } from "vue"

export function useSecondClock() {
  const t = ref(Date.now())
  let id = 0
  onMounted(() => { id = window.setInterval(() => { t.value = Date.now() }, 1000) })
  onBeforeUnmount(() => window.clearInterval(id))
  return t
}

/** Time since a start, as a stopwatch reads: "0:42", "12:05", "1:03:20". */
export function elapsed(fromIso: string, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - new Date(fromIso).getTime()) / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  const pad = (n: number) => String(n).padStart(2, "0")
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`
}
