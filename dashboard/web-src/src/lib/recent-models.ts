// The harness and model pairs that turns ran with most recently, across sessions,
// for the Recent group of the model picker. Kept in this browser
// (localStorage), newest first, each pair once. The session page adds the pairs
// of its turns (the model the harness reported, else the one asked for), so
// the New session screen offers them too.
import { ref } from "vue"

export interface RecentModel { agent: string; model: string; at: string }

const KEY = "acc.recentModels"
const MAX = 6

function read(): RecentModel[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]")
    return Array.isArray(v)
      ? v.filter((x): x is RecentModel => typeof x?.agent === "string" && typeof x?.model === "string" && !!x.model && typeof x?.at === "string")
      : []
  } catch {
    return []
  }
}

export const recentModels = ref<RecentModel[]>(read())
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => { if (e.key === KEY) recentModels.value = read() })
}

/** The list with `seen` added: newest first by time, each pair once (its newest time), at most `max`. */
export function mergeRecent(list: RecentModel[], seen: RecentModel[], max = MAX): RecentModel[] {
  const best = new Map<string, RecentModel>()
  for (const r of [...list, ...seen]) {
    if (!r.model) continue
    const k = `${r.agent}:${r.model}`
    const cur = best.get(k)
    if (!cur || Date.parse(r.at) > Date.parse(cur.at)) best.set(k, r)
  }
  return [...best.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, max)
}

/** Adds pairs that turns ran with; writes only when the list changes. */
export function noteModels(seen: RecentModel[]): void {
  const next = mergeRecent(recentModels.value, seen)
  if (JSON.stringify(next) === JSON.stringify(recentModels.value)) return
  recentModels.value = next
  localStorage.setItem(KEY, JSON.stringify(next))
}
