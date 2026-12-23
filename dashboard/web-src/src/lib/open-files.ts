// The session panel's tabs and open files, per session. Which tabs are open and
// which one shows are kept in localStorage (lib/panel-tabs.ts has the rules), so
// they come back after a reload, and a file chip in the conversation can open a
// file and show it. Each file's read text, your edits (draft), and the mtime that
// a save sends back are in memory only: a reload reads the file again. The
// panel's width is one value for every session, kept in localStorage.
import { computed, reactive, watch } from "vue"
import { useLocalStorage } from "@vueuse/core"
import { fileDiff, readFile, saveFile } from "./session-api"
import { fileKind } from "./files"
import { closePanelTab, openFileTab, openPanelTab, panelStateOf, type ClosableTab, type FixedTab, type PanelState, type PanelTab } from "./panel-tabs"
import { ApiError } from "./store"

export interface OpenFile {
  path: string
  /** The text as last read or saved; null until the first read ends. */
  base: string | null
  draft: string
  mtime: number
  /** text: read as text; image: shown from its bytes; binary: not text, offered as a download. */
  kind: "text" | "image" | "binary"
  /** How the text was read (server decodeText); only "utf-8" can be edited. */
  encoding: string
  mode: "preview" | "diff" | "edit"
  /** The file's changes against its repo's last commit: "" for none, null outside git, undefined until read. */
  diff: string | null | undefined
  loading: boolean
  loadError: string | null
  saving: boolean
  saveError: string | null
  /** The last save was refused because the file changed on disk. */
  conflict: boolean
  /** Deleted on disk: there is no text to read, only the diff. */
  deleted?: boolean
}

export { tabKey, FIXED_TABS, type ClosableTab, type FixedTab, type PanelTab } from "./panel-tabs"

/** The panel's width in pixels, as you last dragged it. */
export const PANEL_MIN = 320
export const PANEL_DEFAULT = 420
export const panelWidth = useLocalStorage("acc.chat-panel.width", PANEL_DEFAULT)

const stored = useLocalStorage<Record<string, unknown>>("acc.chat-panel.tabs", {})
export const panelState = (chat: string): PanelState => panelStateOf(stored.value, chat)
const setState = (chat: string, s: PanelState) => { stored.value = { ...stored.value, [chat]: s } }

const byChat = reactive(new Map<string, Map<string, OpenFile>>())

/** The file's data, made empty (not read yet) on first use. */
export function fileOf(chat: string, path: string): OpenFile {
  if (!byChat.has(chat)) byChat.set(chat, new Map())
  const files = byChat.get(chat)!
  if (!files.has(path)) {
    const kind = fileKind(path) === "image" ? "image" : "text"
    files.set(path, {
      path, base: kind === "image" ? "" : null, draft: "", mtime: 0, mode: "preview", diff: undefined,
      kind, encoding: "utf-8", loading: false, loadError: null, saving: false, saveError: null, conflict: false,
    })
  }
  return files.get(path)!
}

/** The files with a file tab in this session, in tab order. */
export const openFiles = (chat: string): OpenFile[] => panelState(chat).tabs.flatMap((t) => ("file" in t ? [fileOf(chat, t.file)] : []))

export const isEdited = (f: OpenFile) => f.base !== null && f.draft !== f.base

/** True while any session has an open file with unsaved edits. */
export const hasUnsavedEdits = computed(() => [...byChat.values()].some((files) => [...files.values()].some(isEdited)))

// The open files live only in this page, so closing or reloading the page drops
// their edits. While any file has unsaved edits, the browser asks first.
function confirmUnload(e: BeforeUnloadEvent) {
  e.preventDefault()
  e.returnValue = ""
}
watch(hasUnsavedEdits, (on) => {
  if (on) window.addEventListener("beforeunload", confirmUnload)
  else window.removeEventListener("beforeunload", confirmUnload)
})

/** Shows a tab; a file, diff, or subagent tab that is not open yet goes at the end. */
export const showTab = (chat: string, tab: PanelTab) => setState(chat, openPanelTab(panelState(chat), tab))

/** Reads the file, unless it is read or being read. */
export function ensureLoaded(chat: string, path: string) {
  const f = fileOf(chat, path)
  // An image shows from its bytes and is never read here.
  if (f.kind === "text" && !f.deleted && f.base === null && !f.loading) void loadFile(chat, path)
}

/** Opens the file (or finds it open) and shows it. */
export function openFile(chat: string, path: string) {
  const edited = new Set(openFiles(chat).filter(isEdited).map((f) => f.path))
  const { state, dropped } = openFileTab(panelState(chat), path, edited)
  setState(chat, state)
  for (const p of dropped) forget(chat, p)
  fileOf(chat, path).deleted = false
  ensureLoaded(chat, path)
}

/** Opens the file's changes as their own tab. */
export function openDiff(chat: string, path: string, deleted = false) {
  showTab(chat, { diff: path })
  fileOf(chat, path).deleted = deleted
  if (deleted) void loadDiff(chat, path)
  else ensureLoaded(chat, path)
}

// Drops a file's data once no tab shows it.
function forget(chat: string, path: string) {
  if (panelState(chat).tabs.some((t) => ("file" in t && t.file === path) || ("diff" in t && t.diff === path))) return
  byChat.get(chat)?.delete(path)
}

/** Closes a tab. The caller asks first when a file tab has unsaved edits: they are dropped. */
export function closeTab(chat: string, tab: ClosableTab, fixed: readonly FixedTab[]) {
  setState(chat, closePanelTab(panelState(chat), tab, fixed))
  if ("subagent" in tab) return
  const path = "file" in tab ? tab.file : tab.diff
  const f = byChat.get(chat)?.get(path)
  if (f && "file" in tab && isEdited(f)) f.draft = f.base!
  forget(chat, path)
}

/** Drops the stored tabs and the file data of a session that was deleted. */
export function forgetPanel(chat: string) {
  stored.value = Object.fromEntries(Object.entries(stored.value).filter(([k]) => k !== chat))
  byChat.delete(chat)
}

/** Reads the file again; your edits are dropped. */
export async function loadFile(chat: string, path: string) {
  const f = byChat.get(chat)?.get(path)
  if (!f) return
  f.loading = true
  try {
    const r = await readFile(chat, path)
    f.kind = "text"
    f.encoding = r.encoding ?? "utf-8"
    f.base = r.text
    f.draft = r.text
    f.mtime = r.mtime
    f.loadError = null
    f.saveError = null
    f.conflict = false
  } catch (e) {
    // Not text (415): the panel offers the file as a download instead.
    if (e instanceof ApiError && e.status === 415) {
      f.kind = "binary"
      f.base = ""
      f.loadError = null
    } else f.loadError = (e as Error).message
  } finally {
    f.loading = false
  }
  if (f.kind === "text") void loadDiff(chat, path)
}

/** Reads the file's git diff. A failed read shows no Diff tab. */
export async function loadDiff(chat: string, path: string) {
  const f = byChat.get(chat)?.get(path)
  if (!f) return
  try {
    f.diff = await fileDiff(chat, path)
  } catch {
    f.diff = null
  }
  if (f.mode === "diff" && !f.diff) f.mode = "preview"
}

export async function saveOpenFile(chat: string, path: string) {
  const f = byChat.get(chat)?.get(path)
  if (!f || f.saving || f.base === null) return
  const text = f.draft
  f.saving = true
  try {
    f.mtime = await saveFile(chat, path, text, f.mtime)
    f.base = text
    f.saveError = null
    f.conflict = false
    void loadDiff(chat, path)
  } catch (e) {
    f.saveError = (e as Error).message
    f.conflict = e instanceof ApiError && e.status === 409
  } finally {
    f.saving = false
  }
}
