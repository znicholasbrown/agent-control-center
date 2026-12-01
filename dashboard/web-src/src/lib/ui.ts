// Page-level UI state: the current view (kept in the URL hash), the project
// filter, the text filter, the selected item, and the confirm dialog.
import { reactive, ref, watch } from "vue"

export type View =
  | "attention" | "active" | "paused" | "cleanup" | "finished"
  | "worktrees" | "releases" | "sessions" | "projects"
export const VIEWS: View[] = ["attention", "active", "paused", "cleanup", "finished", "worktrees", "releases", "sessions", "projects"]
export const VIEW_TITLE: Record<View, string> = {
  attention: "Needs attention",
  active: "Active tasks",
  paused: "Paused tasks",
  cleanup: "Tasks that need cleanup",
  finished: "Finished tasks",
  worktrees: "Worktrees",
  releases: "Releases",
  sessions: "Sessions",
  projects: "Projects",
}
export const VIEW_BUCKET = { active: "inflight", paused: "paused", cleanup: "dangling", finished: "archived" } as const

function parseHash(): { view: View; project: string | null } {
  const [v, p] = location.hash.replace(/^#\/?/, "").split("?project=")
  return { view: (VIEWS as string[]).includes(v) ? (v as View) : "attention", project: p ? decodeURIComponent(p) : null }
}

const initial = parseHash()
export const ui = reactive({
  view: initial.view as View,
  project: initial.project as string | null,
  query: "",
  selected: null as null | { kind: "task" | "worktree" | "session"; id: string },
})

watch(() => [ui.view, ui.project], () => {
  const h = `#/${ui.view}${ui.project ? `?project=${encodeURIComponent(ui.project)}` : ""}`
  if (location.hash !== h) history.replaceState(null, "", h)
})
window.addEventListener("hashchange", () => Object.assign(ui, parseHash()))

export function go(view: View) {
  ui.view = view
  ui.selected = null
  window.scrollTo({ top: 0 })
}
export const inProject = (slug: string | null | undefined) => !ui.project || slug === ui.project
export function matches(...fields: unknown[]) {
  if (!ui.query) return true
  const q = ui.query.toLowerCase()
  return fields.some((f) => String(f ?? "").toLowerCase().includes(q))
}
export function open(kind: "task" | "worktree" | "session", id: string) {
  ui.selected = { kind, id }
}

// ---- confirm dialog: one instance, promise based ---------------------------
export interface ConfirmGroup { title: string; note?: string; items: { id: string; label: string; detail?: string }[] }
export interface ConfirmRequest {
  title: string
  paragraphs?: string[]
  list?: string[]
  listTitle?: string
  groups?: ConfirmGroup[]   // checkbox groups; the result lists the checked ids
  ok?: string               // no ok: an information dialog with only Close
  danger?: boolean
}
export const confirmState = ref<(ConfirmRequest & { resolve: (r: { ok: boolean; checked: string[] }) => void }) | null>(null)
export function confirm(req: ConfirmRequest): Promise<{ ok: boolean; checked: string[] }> {
  return new Promise((resolve) => { confirmState.value = { ...req, resolve } })
}

export const paletteOpen = ref(false)
export const shortcutsOpen = ref(false)
