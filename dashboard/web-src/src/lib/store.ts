// Live page state. The server pushes "state changed" over server-sent events;
// the page then fetches /api/state. If events fail (an older server, a proxy),
// the page polls every 5 seconds and retries events every minute.
import { computed, ref, shallowRef } from "vue"
import type { CheckResult, Project, Repo, Session, Snapshot, Task, Worktree } from "./types"

export const snapshot = shallowRef<Snapshot | null>(null)
export const connection = ref<"connecting" | "live" | "polling" | "down">("connecting")
export const lastGood = ref<Date | null>(null)
export const refreshing = ref(false)

const token = document.querySelector<HTMLMetaElement>('meta[name="cc-token"]')?.content ?? ""
let lastKey = ""
let requestSeq = 0   // an SSE event and the poll can overlap; only the newest response wins
let appliedSeq = 0
let pollTimer: number | undefined
let events: EventSource | undefined

export async function fetchState(): Promise<void> {
  const seq = ++requestSeq
  try {
    const r = await fetch("/api/state", { cache: "no-store" })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const j = (await r.json()) as Snapshot
    if (seq < appliedSeq) return
    appliedSeq = seq
    lastGood.value = new Date()
    if (connection.value === "down") connection.value = events ? "live" : "polling"
    const key = JSON.stringify({ ...j, assembled_at: 0 })
    if (key !== lastKey) {
      lastKey = key
      snapshot.value = j
    }
  } catch {
    connection.value = "down"
  }
}

function startPolling() {
  if (pollTimer) return
  connection.value = connection.value === "down" ? "down" : "polling"
  pollTimer = window.setInterval(fetchState, 5000)
}

function startEvents() {
  if (typeof EventSource === "undefined") return startPolling()
  events = new EventSource("/api/events")
  events.addEventListener("state", () => {
    connection.value = "live"
    if (pollTimer) { clearInterval(pollTimer); pollTimer = undefined }
    fetchState()
  })
  events.onerror = () => {
    events?.close()
    events = undefined
    startPolling()
    window.setTimeout(startEvents, 60_000)
  }
}

export function startLive() {
  fetchState()
  startEvents()
  // The relative times ("3 min ago") need a tick even when nothing changes.
  window.setInterval(() => { now.value = Date.now() }, 30_000)
}
export const now = ref(Date.now())

export class ApiError extends Error {
  ignored?: string[]
  blockers?: string[]
}

export async function post<T = { ok: boolean; message?: string }>(path: string, body: object = {}): Promise<T> {
  const r = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CC-Token": token },
    body: JSON.stringify(body),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) {
    const e = new ApiError(j.error || `HTTP ${r.status}`)
    e.ignored = j.ignored ?? undefined
    e.blockers = j.blockers ?? undefined
    throw e
  }
  return j as T
}

export async function getJSON<T = CheckResult>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
  return j as T
}

export async function requestRefresh() {
  refreshing.value = true
  try { await post("/api/refresh", { network: true }) } finally {
    window.setTimeout(() => { refreshing.value = false; fetchState() }, 3000)
  }
}

// ---- indexes over the snapshot -------------------------------------------
const empty: Snapshot["tasks"] = []
export const tasks = computed<Task[]>(() => snapshot.value?.tasks ?? empty)
export const worktrees = computed<Worktree[]>(() => snapshot.value?.worktrees ?? [])
export const sessions = computed<Session[]>(() => snapshot.value?.sessions ?? [])
export const repos = computed<Repo[]>(() => snapshot.value?.repos ?? [])
export const projects = computed<Project[]>(() => snapshot.value?.projects ?? [])
export const worktreeById = computed(() => new Map(worktrees.value.map((w) => [w.id, w])))
export const taskById = computed(() => new Map(tasks.value.map((t) => [t.id, t])))
export const projectName = (slug: string) => projects.value.find((p) => p.slug === slug)?.name ?? slug
export const repoOf = (w: Worktree) => repos.value.find((r) => r.name === w.repo && r.projects.includes(w.project))
