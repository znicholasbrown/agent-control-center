// The files open in a session's panel, per session, in memory only: a reload or a
// new page starts with none. Each file keeps its read text, your edits
// (draft), and the mtime that a save sends back. The panel's tab ("goal",
// "context", or "files") and the file it shows (active, or null) are here too, so a
// file chip in the conversation can open a file and show it. The panel's
// width is one value for every session, kept in localStorage.
import { computed, reactive, watch } from "vue"
import { useLocalStorage } from "@vueuse/core"
import { fileDiff, readFile, saveFile } from "./session-api"
import { fileKind, openTab } from "./files"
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
}

export type PanelTab = "goal" | "context" | "files"
interface PanelFiles { files: OpenFile[]; tab: PanelTab; active: string | null }

/** The panel's width in pixels, as you last dragged it. */
export const PANEL_MIN = 320
export const PANEL_DEFAULT = 420
export const panelWidth = useLocalStorage("acc.chat-panel.width", PANEL_DEFAULT)

const byChat = reactive(new Map<string, PanelFiles>())

export function panelFiles(chat: string): PanelFiles {
  if (!byChat.has(chat)) byChat.set(chat, { files: [], tab: "context", active: null })
  return byChat.get(chat)!
}

export const isEdited = (f: OpenFile) => f.base !== null && f.draft !== f.base

/** True while any session has an open file with unsaved edits. */
export const hasUnsavedEdits = computed(() => [...byChat.values()].some((p) => p.files.some(isEdited)))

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

/** Opens the file (or finds it open) and shows it. */
export function openFile(chat: string, path: string) {
  const p = panelFiles(chat)
  const edited = new Set(p.files.filter(isEdited).map((f) => f.path))
  const tabs = openTab(p.files.map((f) => f.path), path, edited)
  const known = new Map(p.files.map((f) => [f.path, f]))
  p.files = tabs.map((t) => known.get(t) ?? {
    path: t, base: null, draft: "", mtime: 0, mode: "preview", diff: undefined,
    kind: fileKind(t) === "image" ? "image" : "text", encoding: "utf-8",
    loading: false, loadError: null, saving: false, saveError: null, conflict: false,
  })
  p.active = path
  const f = p.files.find((x) => x.path === path)!
  if (f.kind === "image") f.base ??= ""
  if (f.base === null && !f.loading) void loadFile(chat, path)
}

export function closeFile(chat: string, path: string) {
  const p = panelFiles(chat)
  const i = p.files.findIndex((f) => f.path === path)
  if (i < 0) return
  p.files = p.files.filter((f) => f.path !== path)
  if (p.active === path) p.active = p.files[Math.min(i, p.files.length - 1)]?.path ?? null
}

/** Reads the file again; your edits are dropped. */
export async function loadFile(chat: string, path: string) {
  const f = panelFiles(chat).files.find((x) => x.path === path)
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
  const f = panelFiles(chat).files.find((x) => x.path === path)
  if (!f) return
  try {
    f.diff = await fileDiff(chat, path)
  } catch {
    f.diff = null
  }
  if (f.mode === "diff" && !f.diff) f.mode = "preview"
}

export async function saveOpenFile(chat: string, path: string) {
  const f = panelFiles(chat).files.find((x) => x.path === path)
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
