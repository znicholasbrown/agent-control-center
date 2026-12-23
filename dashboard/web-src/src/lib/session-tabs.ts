// This browser's session tabs (components/app/TabBar.vue), kept in localStorage
// "acc.tabs" with the last-seen times (lib/last-seen.ts): the open session ids in
// order and the active one. Opening a session page shows its tab. Close hides a
// tab and never archives the session. A browser with no tabs at page load opens
// the newest working and needs-you sessions. The tab hotkeys work on every page,
// also in the message box. The session writes the tab menu makes are here too,
// and the project filter beside the tabs (components/app/ProjectSwitcher.vue).
import { computed, ref, watch } from "vue"
import { useLocalStorage } from "@vueuse/core"
import { toast } from "vue-sonner"
import { pending } from "./feedback"
import { archiveSessions, deleteSession } from "./session-api"
import { overlayOpen } from "./keyboard"
import { tabsState } from "./last-seen"
import { forgetPanel } from "./open-files"
import { sessions, projects, fetchState, lastGood, snapshot } from "./store"
import { moveTab, startingTabs, stepTab, storedProject, tabHotkey, withTab, withoutTab, type TabList } from "./tabs"
import { sessionTo, confirm, newSessionTo, pageSessionId, router } from "./ui"

export { boxProject, focusTarget, pickSessions, pickTarget, storedProject } from "./tabs"

function save(t: TabList) {
  tabsState.value = { ...tabsState.value, open: t.open, active: t.active }
}

/**
 * The tabs to show, in order: the sessions the page knows, and the session on the
 * page while the snapshot does not list it yet (a session just made). A session
 * deleted on another browser drops out here; its id stays in the list unseen.
 */
export const openTabs = computed(() => {
  const known = new Set(sessions.value.map((c) => c.id))
  return tabsState.value.open.filter((id) => known.has(id) || id === pageSessionId.value)
})
/** The tab of the session on the page, else the tab last active on this browser. */
const activeTab = computed(() => pageSessionId.value ?? tabsState.value.active)

/** The projects the switcher lists. */
export const activeProjects = computed(() => projects.value.filter((p) => p.status === "active"))

const focusStored = useLocalStorage<string | null>("acc.focus.project", null)
/**
 * The project whose sessions the New session screen shows, and where its box starts; null is All projects.
 * A stored project that is not listed reads as null and stays stored, as the
 * list is empty until the first snapshot.
 */
export const focusProject = computed<string | null>({
  get: () => storedProject(focusStored.value, activeProjects.value.map((p) => p.slug)),
  set: (slug) => { focusStored.value = slug },
})

/** The session whose tab shows its title box (rename in place). */
export const renamingTab = ref<string | null>(null)

/** Show a session's tab without opening the session. */
function showTab(id: string, at = tabsState.value.open.length) {
  if (tabsState.value.open.includes(id)) return
  const open = [...tabsState.value.open]
  open.splice(Math.min(at, open.length), 0, id)
  save({ open, active: tabsState.value.active })
}

/** Hide a tab. Closing the tab of the session on the page opens the next tab, else the New session screen. */
export function closeTab(id: string) {
  const next = withoutTab({ open: openTabs.value, active: activeTab.value }, id)
  save({ open: tabsState.value.open.filter((x) => x !== id), active: next.active })
  if (id === pageSessionId.value) void router.push(next.active ? sessionTo(next.active) : newSessionTo())
}

/** Drag to reorder: put `id` at the place of `to`. */
export function reorderTab(id: string, to: string) {
  const open = moveTab(tabsState.value.open, id, to)
  if (open !== tabsState.value.open) save({ open, active: tabsState.value.active })
}

/** Run a session write from a menu: a failure shows as a toast; either way the page reads the new state. */
export async function sessionWrite(fn: () => Promise<unknown>): Promise<boolean> {
  try {
    await fn()
    return true
  } catch (e) {
    toast.error((e as Error).message)
    return false
  } finally {
    void fetchState()
  }
}

/**
 * Archive sessions, one or many: their tabs close, and Undo in the toast
 * brings back the sessions and their tabs. Resolves true when it worked.
 */
export async function archive(ids: string[]): Promise<boolean> {
  if (!ids.length) return false
  const tabs = ids.map((id) => ({ id, at: tabsState.value.open.indexOf(id) })).filter((t) => t.at !== -1).sort((a, b) => a.at - b.at)
  if (!(await pending(ids.map((id) => `session:${id}`), () => sessionWrite(() => archiveSessions(ids, true))))) return false
  for (const { id } of tabs) closeTab(id)
  toast.success(ids.length === 1 ? "Archived the session." : `Archived ${ids.length} sessions.`, {
    duration: 8000,
    action: {
      label: "Undo",
      onClick: async () => {
        if (await unarchive(ids)) for (const t of tabs) showTab(t.id, t.at)
      },
    },
  })
  return true
}

/** Take sessions out of the archive. */
export const unarchive = (ids: string[]) => sessionWrite(() => archiveSessions(ids, false))

/** Delete asks first. A refusal (a turn runs in the session) shows as a toast. Resolves true when all are gone. */
export async function removeSessions(ids: string[]): Promise<boolean> {
  const one = ids.length === 1
  const r = await confirm({
    title: one ? "Delete this session?" : `Delete ${ids.length} sessions?`,
    paragraphs: ["The page forgets the messages. Files and goals stay, and a terminal can still resume it."],
    ok: "Delete",
    danger: true,
  })
  if (!r.ok) return false
  let ok = true
  for (const id of ids) {
    if (await sessionWrite(() => deleteSession(id))) {
      closeTab(id)
      forgetPanel(id)
    } else ok = false
  }
  return ok
}

/** Call once, from the app shell. */
export function useSessionTabs() {
  watch(pageSessionId, (id) => { if (id) save(withTab(tabsState.value, id)) }, { immediate: true })

  // Tabs are per browser, so another browser starts with none. Decided at
  // page load: a list emptied by closing tabs stays empty until the next load.
  // The cached snapshot can be old, so this waits for the server's.
  if (!tabsState.value.open.some((id) => id !== pageSessionId.value)) {
    const stop = watch([snapshot, lastGood], ([s, good]) => {
      if (!good || !s || s.loading || !s.sessions) return
      stop()
      const seeds = startingTabs(s.sessions).filter((id) => !tabsState.value.open.includes(id))
      if (seeds.length) save({ open: [...tabsState.value.open, ...seeds], active: tabsState.value.active })
    })
  }

  // Capture phase, so the message box never sees the key and Option types no symbol.
  window.addEventListener("keydown", (e) => {
    const k = tabHotkey(e)
    if (!k || overlayOpen()) return
    e.preventDefault()
    const open = openTabs.value
    const id = "index" in k ? open[k.index] : stepTab(open, activeTab.value, k.step)
    if (id && id !== pageSessionId.value) void router.push(sessionTo(id))
  }, { capture: true })
}

/** Put the focus in the tab's title box. A menu calls this when it closes (close-auto-focus), as it holds the focus until then. */
export function focusRename() {
  const el = document.getElementById("tab-rename") as HTMLInputElement | null
  el?.scrollIntoView({ block: "nearest", inline: "nearest" })
  el?.select()
}
