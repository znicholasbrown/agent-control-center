// This browser's chat tabs (components/app/TabBar.vue), kept in localStorage
// "acc.tabs" with the last-seen times (lib/last-seen.ts): the open chat ids in
// order and the active one. Opening a chat page shows its tab. Close hides a
// tab and never archives the chat. A browser with no tabs at page load opens
// the newest working and needs-you chats. The tab hotkeys work on every page,
// also in the message box. The chat writes the tab menu makes are here too.
import { computed, ref, watch } from "vue"
import { toast } from "vue-sonner"
import { archiveChat, deleteChat } from "./chats"
import { overlayOpen } from "./keyboard"
import { tabsState } from "./last-seen"
import { chats, fetchState, lastGood, snapshot } from "./store"
import { moveTab, startingTabs, stepTab, tabHotkey, withTab, withoutTab, type TabList } from "./tabs"
import { chatTo, confirm, newChatTo, pageChatId, router } from "./ui"

function save(t: TabList) {
  tabsState.value = { ...tabsState.value, open: t.open, active: t.active }
}

/**
 * The tabs to show, in order: the chats the page knows, and the chat on the
 * page while the snapshot does not list it yet (a chat just made). A chat
 * deleted on another browser drops out here; its id stays in the list unseen.
 */
export const openTabs = computed(() => {
  const known = new Set(chats.value.map((c) => c.id))
  return tabsState.value.open.filter((id) => known.has(id) || id === pageChatId.value)
})
/** The tab of the chat on the page, else the tab last active on this browser. */
const activeTab = computed(() => pageChatId.value ?? tabsState.value.active)

/** The chat whose tab shows its title box (rename in place). */
export const renamingTab = ref<string | null>(null)

/** Show a chat's tab without opening the chat. */
function showTab(id: string, at = tabsState.value.open.length) {
  if (tabsState.value.open.includes(id)) return
  const open = [...tabsState.value.open]
  open.splice(Math.min(at, open.length), 0, id)
  save({ open, active: tabsState.value.active })
}

/** Hide a tab. Closing the tab of the chat on the page opens the next tab, else the New chat screen. */
export function closeTab(id: string) {
  const next = withoutTab({ open: openTabs.value, active: activeTab.value }, id)
  save({ open: tabsState.value.open.filter((x) => x !== id), active: next.active })
  if (id === pageChatId.value) void router.push(next.active ? chatTo(next.active) : newChatTo())
}

/** Drag to reorder: put `id` at the place of `to`. */
export function reorderTab(id: string, to: string) {
  const open = moveTab(tabsState.value.open, id, to)
  if (open !== tabsState.value.open) save({ open, active: tabsState.value.active })
}

/** Run a chat write from a menu: a failure shows as a toast; either way the page reads the new state. */
export async function chatWrite(fn: () => Promise<unknown>): Promise<boolean> {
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

/** Archive hides the tab; Undo in the toast takes the chat out of the archive and shows the tab again. */
export async function archiveFromTab(id: string) {
  const at = tabsState.value.open.indexOf(id)
  if (!(await chatWrite(() => archiveChat(id, true)))) return
  closeTab(id)
  toast.success("Archived the chat.", {
    duration: 8000,
    action: {
      label: "Undo",
      onClick: async () => {
        if (await chatWrite(() => archiveChat(id, false))) showTab(id, at === -1 ? undefined : at)
      },
    },
  })
}

/** Delete asks first. A refusal (a turn runs in the chat) shows as a toast. */
export async function deleteFromTab(id: string) {
  const r = await confirm({
    title: "Delete this chat?",
    paragraphs: ["This deletes the chat and its sessions' transcripts. Files and goals stay."],
    ok: "Delete",
    danger: true,
  })
  if (!r.ok) return
  if (await chatWrite(() => deleteChat(id))) closeTab(id)
}

/** Call once, from the app shell. */
export function useChatTabs() {
  watch(pageChatId, (id) => { if (id) save(withTab(tabsState.value, id)) }, { immediate: true })

  // Tabs are per browser, so another browser starts with none. Decided at
  // page load: a list emptied by closing tabs stays empty until the next load.
  // The cached snapshot can be old, so this waits for the server's.
  if (!tabsState.value.open.some((id) => id !== pageChatId.value)) {
    const stop = watch([snapshot, lastGood], ([s, good]) => {
      if (!good || !s || s.loading || !s.chats) return
      stop()
      const seeds = startingTabs(s.chats).filter((id) => !tabsState.value.open.includes(id))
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
    if (id && id !== pageChatId.value) void router.push(chatTo(id))
  }, { capture: true })
}

/** Put the focus in the tab's title box. A menu calls this when it closes (close-auto-focus), as it holds the focus until then. */
export function focusRename() {
  const el = document.getElementById("tab-rename") as HTMLInputElement | null
  el?.scrollIntoView({ block: "nearest", inline: "nearest" })
  el?.select()
}
