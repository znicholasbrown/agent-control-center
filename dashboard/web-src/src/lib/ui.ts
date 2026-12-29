// Page-level UI state: the current view, the filter query, and the open
// details panel (all in the URL), plus the confirm dialog.
import { computed, defineComponent, reactive, ref, watch } from "vue"
import { createRouter, createWebHistory, type LocationQuery } from "vue-router"
import { tabsState } from "./last-seen"
import { parse, setProject } from "./query"
import { sessions, snapshot } from "./store"
import { focusTarget } from "./tabs"

const Empty = defineComponent({ render: () => null })

export type View = "goals" | "worktrees" | "releases" | "focus" | "projects" | "project" | "goal" | "settings" | "session" | "session-new" | "queue"
export const VIEWS: View[] = ["queue", "focus", "goals", "projects", "worktrees", "releases", "settings"]
export const VIEW_TITLE: Record<View, string> = {
  project: "Project",
  queue: "Queue",
  goals: "Goals",
  goal: "Goal",
  worktrees: "Worktrees",
  releases: "Releases",
  focus: "Focus",
  projects: "Projects",
  settings: "Settings",
  session: "Session",
  "session-new": "New session",
}
// The tabs of the Goals page, in order. Active is the default and has no ?tab.
export type GoalTab = "active" | "paused" | "cleanup" | "finished"
export const GOAL_TABS: GoalTab[] = ["active", "paused", "cleanup", "finished"]
export const TAB_BUCKET = { active: "inflight", paused: "paused", cleanup: "dangling", finished: "archived" } as const
export const TAB_TITLE: Record<GoalTab, string> = { active: "Active", paused: "Paused", cleanup: "Needs cleanup", finished: "Finished" }

// The URL holds all navigation state, so Back, Forward, reload, and a copied
// link all work:
//   /<view>  or  /projects/<slug>       the page
//   /projects/<slug>/goals/<goal>      one goal as a full page (the panel's expand button)
//   /queue                                 the sessions that wait for you, one card at a time
//   /queue/<id>                            the Queue with that session's card on top. The page
//                                       puts the current card there, with no history entry
//   /sessions                              Focus: the last session tab, else New session
//   /sessions/<id>                         one session
//   /sessions/<id>?goal=<project/goal>     that goal on the session panel's Goal tab
//   /sessions/new?goal=<project/goal>      the New session screen; ?goal attaches that goal
//                                       (here ?goal is not the goal panel)
//   /projects/<slug>/goals|worktrees            that page for one project. The
//                                       path sets the project, so these pages
//                                       never put a project: chip in the query.
//   /goals?tab=paused|cleanup|finished  a tab of the Goals page (no tab: Active)
//   ?q=<query>                          the filter query (lib/query.ts), such as
//                                       project:<slug> repo:<name> -is:merged runs
//   ?goal=<id> | ?worktree=<id>          the open details panel
//   ?repo=<key>                         the expanded repo on Releases
//   ?tab=finished                       the Finished tab on Projects
// Opening a page or a panel adds a history entry; typing in the filter
// replaces the current one.
// Links from before the Goals page used /active, /paused, /cleanup, /finished;
// the routes below redirect them to its tabs.
// Links from before Focus used /sessions and /projects/<slug>/sessions for a
// list of sessions; both open Focus.
// Links from before chats and sessions became one thing used /chats, and
// ?session=<harness session id> for a details panel; both lead to the session.
// Links from before the query language used ?project=<slug>; the router
// moves it into ?q (see beforeEach below).
// Links from before the router used the hash: #/<view>?project=x, #/project/<slug>.
// Rewrite them before the router reads the URL.
const legacy = /^#\/([^?]*)(\?.*)?$/.exec(location.hash)
if (legacy) {
  const [path, qs = ""] = [legacy[1], legacy[2]]
  const m = /^project\/(.+)$/.exec(path)
  const to = m ? `/projects/${m[1]}` : ([...VIEWS, ...GOAL_TABS, "sessions"] as string[]).includes(path) ? `/${path}` : "/queue"
  history.replaceState(null, "", to + qs)
}

/** The pages a project has its own copy of, under /projects/<slug>/. */
export const SCOPED_VIEWS = ["goals", "worktrees"] as const

/** The path Focus opens now, from this browser's tabs. Sessions the page does not know have no tab. */
function focusPath() {
  const { open, active } = tabsState.value
  // With no state yet, the stored tabs are all there is to go on.
  if (!snapshot.value?.sessions) return focusTarget(open, active)
  const known = new Set(sessions.value.map((c) => c.id))
  return focusTarget(open.filter((id) => known.has(id)), active)
}
// ?goal= and ?worktree= were panels on the list; on a session page ?goal= means something else.
const toFocus = (to: { query: LocationQuery }) => {
  const { goal: _g, worktree: _w, ...query } = to.query
  return { path: focusPath(), query }
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // Links to Home and Needs attention, from before the Queue replaced them.
    { path: "/", redirect: "/queue" },
    { path: "/attention", redirect: "/queue" },
    ...VIEWS.filter((v) => v !== "focus").map((v) => ({ path: v === "queue" ? "/queue/:id?" : `/${v}`, name: v, component: Empty })),
    { path: "/sessions", redirect: toFocus },
    { path: "/projects/:slug/sessions", redirect: toFocus },
    { path: "/projects/:slug", name: "project", component: Empty },
    ...SCOPED_VIEWS.map((v) => ({ path: `/projects/:slug/${v}`, name: `project-${v}`, component: Empty, meta: { view: v } })),
    { path: "/projects/:slug/goals/:goal", name: "goal", component: Empty, meta: { view: "goal" } },
    { path: "/sessions/new", name: "session-new", component: Empty },
    { path: "/sessions/:id", name: "session", component: Empty },
    { path: "/chats/:rest(.*)*", redirect: (to: { path: string; query: LocationQuery }) => ({ path: to.path.replace(/^\/chats/, "/sessions"), query: to.query }) },
    ...GOAL_TABS.map((tab) => ({ path: `/${tab}`, redirect: (to: { query: Record<string, unknown> }) => ({ path: "/goals", query: { ...to.query, tab: tab === "active" ? undefined : tab } }) })),
    { path: "/:rest(.*)*", redirect: "/queue" },
  ],
  scrollBehavior: (to, from, saved) => saved ?? (to.path !== from.path ? { top: 0 } : false),
})
router.beforeEach((to) => {
  if (typeof to.query.session === "string" && to.query.session) {
    const { session, ...query } = to.query
    return { path: `/sessions/${encodeURIComponent(session as string)}`, query, replace: true }
  }
  // A project's own pages are limited by the path; a project: chip there
  // would repeat it, or contradict it. Other filters carry over.
  const q = to.query.q
  if (typeof to.params.slug === "string" && typeof q === "string" && parse(q).some((t) => t.key === "project")) {
    return { path: to.path, query: { ...to.query, q: setProject(q, null) || undefined }, replace: true }
  }
  const slug = to.query.project
  if (typeof slug !== "string") return true
  const { project: _, ...rest } = to.query
  return { path: to.path, query: { ...rest, q: setProject(typeof rest.q === "string" ? rest.q : "", slug || null) || undefined }, replace: true }
})

const route = router.currentRoute
const param = (k: string) => {
  const v = route.value.query[k]
  return typeof v === "string" && v ? v : null
}
type Query = Record<string, string | null | undefined>
/** The current URL with some query values changed (null removes one). */
export function withQuery(change: Query, path = route.value.path) {
  const query: Record<string, string> = {}
  for (const [k, v] of Object.entries({ ...route.value.query, ...change })) if (typeof v === "string" && v) query[k] = v
  return { path, query }
}
const KINDS = ["goal", "worktree"] as const
export type ItemKind = (typeof KINDS)[number]
const noPanel = { goal: null, worktree: null }
// On a session page ?goal= is the panel's Goal tab, not a details panel: opening
// or closing a worktree panel there keeps it.
const clearPanel = () => (route.value.name === "session" ? { worktree: null } : noPanel)
// Values that belong to one page; going to another page drops them.
const pageOnly = { ...noPanel, tab: null, repo: null }

// The filter text follows the URL, but the input owns it while you type, so a
// navigation that has not finished cannot overwrite a newer keystroke.
const query = ref(param("q") ?? "")
watch(() => param("q"), (v) => { if ((v ?? "") !== query.value) query.value = v ?? "" })
watch(query, (v) => { if ((param("q") ?? "") !== v) void router.replace(withQuery({ q: v || null })) })
/** The parsed filter query. */
export const tokens = computed(() => parse(query.value))
const projectTokens = computed(() => tokens.value.filter((t) => t.key === "project"))

export const ui = reactive({
  get view(): View { return ((route.value.meta.view ?? route.value.name) as View | undefined) ?? "queue" },
  /** the project shown by the project page */
  get page(): string | null { return route.value.name === "project" ? String(route.value.params.slug) : null },
  /** the project the path limits this page to: the project page and the project's own pages */
  get scope(): string | null { return typeof route.value.params.slug === "string" ? route.value.params.slug : null },
  /** the one project this page is limited to: by its path, or by a query that names exactly one */
  get project(): string | null {
    if (typeof route.value.params.slug === "string") return route.value.params.slug
    const ps = projectTokens.value
    return ps.length === 1 && !ps[0].neg ? ps[0].value : null
  },
  get query(): string { return query.value },
  set query(v: string) { query.value = v },
  get selected(): null | { kind: ItemKind; id: string } {
    if (route.value.name === "session-new") return null   // ?goal= attaches a goal there
    for (const kind of KINDS) {
      if (kind === "goal" && route.value.name === "session") continue   // the Goal tab (panelGoalId)
      const id = param(kind)
      if (id) return { kind, id }
    }
    return null
  },
  set selected(v: null | { kind: ItemKind; id: string }) {
    if (v) {
      void router.push(withQuery({ ...clearPanel(), [v.kind]: v.id }))
      return
    }
    // Closing a panel opened on this page goes back, so Forward reopens it.
    const target = router.resolve(withQuery(clearPanel())).fullPath
    if (window.history.state?.back === target) router.back()
    else void router.replace(target)
  },
})

/** Where a page lives; for links (<RouterLink :to>) and go(). Keeps the filters, closes the panel. */
export const viewTo = (view: View) => withQuery(pageOnly, view === "focus" ? focusPath() : `/${view}`)
/** A project's own copy of a page. */
export const scopedTo = (slug: string, view: (typeof SCOPED_VIEWS)[number]) => withQuery(pageOnly, `/projects/${encodeURIComponent(slug)}/${view}`)
export const projectTo = (slug: string) => withQuery(pageOnly, `/projects/${encodeURIComponent(slug)}`)
/** One goal as a full page. Goal ids are <project>/<goal>. */
export const goalTo = (t: { id: string; project: string }) =>
  withQuery(pageOnly, `/projects/${encodeURIComponent(t.project)}/goals/${encodeURIComponent(t.id.slice(t.project.length + 1))}`)
/** The goal the goal page shows. */
export const pageGoalId = computed(() => (route.value.name === "goal" ? `${route.value.params.slug}/${route.value.params.goal}` : null))
/** The Goals page on one tab; with a slug, that project's Goals page. */
export const goalsTo = (tab: GoalTab = "active", slug: string | null = null) =>
  withQuery({ ...pageOnly, tab: tab === "active" ? null : tab }, slug ? `/projects/${encodeURIComponent(slug)}/goals` : "/goals")
/** One session. */
export const sessionTo = (id: string) => withQuery(pageOnly, `/sessions/${encodeURIComponent(id)}`)
/** The Queue with one session's card on top; with null, the Queue. */
export const queueTo = (id: string | null) => withQuery(pageOnly, id ? `/queue/${encodeURIComponent(id)}` : "/queue")
/** The session whose card the Queue's URL names. */
export const queueUrlId = computed(() => (route.value.name === "queue" && route.value.params.id ? String(route.value.params.id) : null))
/** The New session screen; with a goal ("project/goal"), that goal attached and its project chosen. */
export const newSessionTo = (goal?: string) => withQuery({ ...pageOnly, goal: goal ?? null }, "/sessions/new")
/** The session the session page shows. */
export const pageSessionId = computed(() => (route.value.name === "session" ? String(route.value.params.id) : null))
/** The goal the session panel's Goal tab shows (?goal= on a session page); null shows the session's own goal. */
export const panelGoalId = computed(() => (route.value.name === "session" ? param("goal") : null))
export const onNewSession = computed(() => route.value.name === "session-new")
/** The goal the New session screen attaches first (?goal=). */
export const newSessionGoal = computed(() => (route.value.name === "session-new" ? param("goal") : null))

/** The Goals page section a link asks for (?tab=); the page opens and scrolls to it. */
export const goalTab = computed<GoalTab>(() => {
  const t = param("tab")
  return (GOAL_TABS as string[]).includes(t ?? "") ? (t as GoalTab) : "active"
})
/** The Releases page with one repo open. */
export const releaseTo = (repoKey: string) => withQuery({ ...pageOnly, repo: repoKey }, "/releases")
/** The current page with an item's panel open. */
export const itemTo = (kind: ItemKind, id: string) => withQuery({ ...clearPanel(), [kind]: id })

/** One query value as a ref, for state inside a view (an expanded row, a tab). Changes replace the history entry. */
export function queryParam(name: string) {
  return computed<string | null>({
    get: () => param(name),
    set: (v) => void router.replace(withQuery({ [name]: v })),
  })
}

export function openProject(slug: string) {
  void router.push(projectTo(slug))
}
export function go(view: View) {
  void router.push(viewTo(view))
}
/** Whether a project passes the query's project: parts. The sidebar counts use this. */
export function inProject(slug: string | null | undefined) {
  const s = (slug ?? "").toLowerCase()
  const ps = projectTokens.value
  const want = ps.filter((t) => !t.neg)
  return (!want.length || want.some((t) => t.value.toLowerCase() === s)) && !ps.some((t) => t.neg && t.value.toLowerCase() === s)
}
export function open(kind: ItemKind, id: string) {
  ui.selected = { kind, id }
}

// ---- confirm dialog: one instance, promise based ---------------------------
export interface ConfirmGroup { title: string; note?: string; items: { id: string; label: string; detail?: string }[] }
/** One step a dialog shows: a check before an action, or one item of the action. */
export type StepState = "waiting" | "running" | "done" | "blocked" | "failed" | "review"
/**
 * A step that needs the user's say before it can finish (state "review"): the
 * files to look at, in an expandable list, and the button that goes ahead.
 * The dialog runs it in place and marks the step done or failed.
 */
export interface StepReview { files: string[]; summary: string; action: string; run: () => Promise<void> }
export interface ConfirmStep { id: string; label: string; state: StepState; detail?: string[]; review?: StepReview }
/** How a check or a run reports its steps, and learns that the user stopped it. */
export interface StepControl {
  /** onlyIfWaiting: leave a step the check already reported alone. */
  set(id: string, state: StepState, detail?: string[], onlyIfWaiting?: boolean): void
  /** Ask the user about one step inside the dialog (see StepReview). */
  review(id: string, detail: string[], review: StepReview): void
  add(step: ConfirmStep): void
  signal: AbortSignal
}
export interface ConfirmRequest {
  title: string
  paragraphs?: string[]
  list?: string[]
  listTitle?: string
  groups?: ConfirmGroup[]   // checkbox groups; the result lists the checked ids
  ok?: string               // no ok: an information dialog with only Close
  danger?: boolean
  /** The steps of the check and of the run, each with its state. */
  steps?: ConfirmStep[]
  /**
   * Checks to run with the dialog already open, reported step by step. OK
   * stays disabled until every step is done; a blocked step removes OK. The
   * result's fields then replace the request's. (A dialog that opened only
   * after a slow check once led to a clone being removed by accident.)
   */
  check?: (ctl: StepControl) => Promise<Partial<Omit<ConfirmRequest, "check" | "run">>>
  /**
   * The action itself, run inside the dialog after OK, one step per item
   * (the checked ids). The dialog closes when every step is done, and stays
   * open to show any that failed.
   */
  run?: (ids: string[], ctl: StepControl) => Promise<void>
}
export const confirmState = ref<(ConfirmRequest & { resolve: (r: { ok: boolean; checked: string[] }) => void }) | null>(null)
export function confirm(req: ConfirmRequest): Promise<{ ok: boolean; checked: string[] }> {
  return new Promise((resolve) => { confirmState.value = { ...req, resolve } })
}

export const paletteOpen = ref(false)
export const shortcutsOpen = ref(false)
export const newProjectOpen = ref(false)
// New goal: the dialog's open state and how it was opened. From a session's
// Attach goal list the project is fixed and the new goal is attached on success.
export const newGoal = reactive({ open: false, project: null as string | null, fixed: false, name: "", onCreated: null as ((id: string) => void) | null })
export function openNewGoal(opts: { project?: string | null; fixed?: boolean; name?: string; onCreated?: (id: string) => void } = {}): void {
  Object.assign(newGoal, { project: opts.project ?? null, fixed: opts.fixed ?? false, name: opts.name ?? "", onCreated: opts.onCreated ?? null, open: true })
}
