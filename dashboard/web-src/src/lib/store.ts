// Live page state. The server pushes "state changed" over server-sent events;
// the page then fetches /api/state. If events fail (an older server, a proxy),
// the page polls every 5 seconds and retries events every minute.
import { computed, ref, shallowRef } from "vue"
import { liveControl } from "./live"
import type { Session, CheckResult, Project, Repo, HarnessSession, Snapshot, Goal, Worktree } from "./types"

// The last complete state is kept in localStorage, so a reload shows it at
// once and the fresh state replaces it when it arrives; the Refresh button's
// "Updated …" time comes from the state, so it shows the cached copy's age.
// While a restarted server is still on its first scan (loading), the cached
// copy stays. The state is about 1 MB; a copy that does not fit is skipped.
// Change the key's version when the state's shape changes: the page draws the
// cached copy before the fresh state arrives, so a copy in the old shape can
// crash it. The old copies are removed so they do not use up the quota.
const CACHE_KEY = "acc.snapshot.v6"
const OLD_CACHE_KEYS = ["acc.snapshot.v1", "acc.snapshot.v2", "acc.snapshot.v3", "acc.snapshot.v4", "acc.snapshot.v5"]   // older key names
let lastKey = ""
function readCache(): Snapshot | null {
  try {
    for (const k of OLD_CACHE_KEYS) localStorage.removeItem(k)
    const raw = localStorage.getItem(CACHE_KEY)
    const j = raw ? (JSON.parse(raw) as Snapshot) : null
    return j && !j.loading ? j : null
  } catch { return null }
}
let cacheTimer: number | undefined
function writeCache(j: Snapshot) {
  window.clearTimeout(cacheTimer)
  cacheTimer = window.setTimeout(() => {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(j)) } catch { /* over quota: keep the older copy */ }
  }, 1000)
}

export const snapshot = shallowRef<Snapshot | null>(readCache())
/** Change the shown state before the server confirms (an icon pick); the next fetch replaces it. */
export function patchSnapshot(f: (s: Snapshot) => Snapshot) {
  if (!snapshot.value) return
  snapshot.value = f(snapshot.value)
  lastKey = ""   // the next fetch applies even if the server state did not change (a failed save)
}
export const connection = ref<"connecting" | "live" | "polling" | "down">("connecting")
export const lastGood = ref<Date | null>(null)
export const refreshing = ref(false)

const token = document.querySelector<HTMLMetaElement>('meta[name="cc-token"]')?.content ?? ""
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
    if (j.loading && snapshot.value && !snapshot.value.loading) return   // keep the cached copy until the first scan ends
    const key = JSON.stringify({ ...j, assembled_at: 0 })
    if (key !== lastKey) {
      lastKey = key
      snapshot.value = j
      if (!j.loading) writeCache(j)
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
    live.failed()
    startPolling()
  }
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = undefined }
}

// The server fetches from GitHub only while a page holds an events stream
// open, so a hidden tab closes its stream and stops polling (lib/live.ts).
// When the tab shows again, it reconnects; the server then fetches if its
// data is old.
const live = liveControl({
  hidden: () => document.hidden,
  isOpen: () => events !== undefined,
  open: startEvents,
  close: () => { events?.close(); events = undefined },
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id),
})

export function startLive() {
  const show = () => { fetchState(); live.resume() }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { live.pause(); stopPolling() } else show()
  })
  if (!document.hidden) show()
  // The relative times ("3 min ago") need a tick even when nothing changes.
  window.setInterval(() => { now.value = Date.now() }, 30_000)
}
export const now = ref(Date.now())

export class ApiError extends Error {
  /** The HTTP status of the refusal. */
  status?: number
  ignored?: string[]
  blockers?: string[]
  /** A session that was created although the request failed (POST /api/session/new). */
  id?: string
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
    e.status = r.status
    e.ignored = j.ignored ?? undefined
    e.blockers = j.blockers ?? undefined
    e.id = typeof j.id === "string" ? j.id : undefined
    throw e
  }
  return j as T
}

export async function getJSON<T = CheckResult>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) {
    const e = new ApiError(j.error || `HTTP ${r.status}`)
    e.status = r.status
    throw e
  }
  return j as T
}

/**
 * A server check with ?stream=1: one JSON object per line. Step lines go to
 * onStep as they arrive; the last line carries the result (or an error).
 */
export async function streamCheck(url: string, onStep: (step: string, state: "running" | "done" | "blocked", detail?: string[]) => void, signal?: AbortSignal): Promise<CheckResult> {
  const r = await fetch(url + (url.includes("?") ? "&" : "?") + "stream=1", { cache: "no-store", signal })
  if (!r.ok || !r.body) {
    const j = await r.json().catch(() => ({}))
    throw new Error(j.error || `HTTP ${r.status}`)
  }
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (value) buf += value
    let i
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line) continue
      const o = JSON.parse(line)
      if (o.error) throw new Error(o.error)
      if (o.result) return o.result as CheckResult
      if (o.step) onStep(o.step, o.state, o.detail)
      else if (Array.isArray(o.blockers)) return o as CheckResult   // a server from before ?stream=1: one answer, no steps
    }
    if (done) throw new Error("the check ended without a result")
  }
}

/** POST that answers with one JSON object per line: steps, then {"result"} or {"error"}. A 4xx answers with one {"error"}. */
export async function streamPost<T>(path: string, body: object, onStep: (step: string, state: "running" | "done" | "blocked", detail?: string[]) => void): Promise<T> {
  const r = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CC-Token": token },
    body: JSON.stringify(body),
  })
  if (!r.ok || !r.body) {
    const j = await r.json().catch(() => ({}))
    throw new ApiError(j.error || `HTTP ${r.status}`)
  }
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (value) buf += value
    let i
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line) continue
      const o = JSON.parse(line)
      if (o.error) throw new Error(o.error)
      if (o.result) return o.result as T
      if (o.step) onStep(o.step, o.state, o.detail)
    }
    if (done) throw new Error("the server stopped before it finished")
  }
}

export async function requestRefresh() {
  refreshing.value = true
  try { await post("/api/refresh", { network: true }) } finally {
    window.setTimeout(() => { refreshing.value = false; fetchState() }, 3000)
  }
}

// ---- indexes over the snapshot -------------------------------------------
const empty: Snapshot["goals"] = []
export const goals = computed<Goal[]>(() => snapshot.value?.goals ?? empty)
export const worktrees = computed<Worktree[]>(() => snapshot.value?.worktrees ?? [])
/** The records the agent CLIs keep (types.ts HarnessSession). */
export const harnessSessions = computed<HarnessSession[]>(() => snapshot.value?.harness_sessions ?? [])
export const repos = computed<Repo[]>(() => snapshot.value?.repos ?? [])
export const projects = computed<Project[]>(() => snapshot.value?.projects ?? [])
/** Every session, newest activity first. */
export const sessions = computed<Session[]>(() => snapshot.value?.sessions ?? [])
export const worktreeById = computed(() => new Map(worktrees.value.map((w) => [w.id, w])))
export const goalById = computed(() => new Map(goals.value.map((t) => [t.id, t])))
/** A goal's worktrees on this machine, in the order its goal file lists them. */
export const worktreesOf = (t: Goal): Worktree[] =>
  (t.worktree_ids ?? []).map((id) => worktreeById.value.get(id)).filter((w): w is Worktree => !!w)
/** A project's active goals (with a goal file), the ones a session can attach. */
export const activeGoals = (slug: string) => goals.value.filter((t) => t.project === slug && t.goal && t.bucket === "inflight")
export const projectName = (slug: string) => projects.value.find((p) => p.slug === slug)?.name ?? slug
export const repoOf = (w: Worktree) => repos.value.find((r) => r.name === w.repo && r.projects.includes(w.project))
