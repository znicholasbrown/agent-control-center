// The session API: read a session, start one, send a message, attach or detach a
// goal, rename it (or go back to its automatic title), archive it, and delete it. A refusal comes back as the CLI's one error line,
// which the rejected promise carries. Stop and the notes switch act on one
// dispatch (lib/dispatch.ts).
import { getJSON, post } from "./store"
import type { ModelChoice } from "./chat"
import type { SessionFiles, SessionLogs, DirEntry, FileText, SubagentRecord } from "./types"

export const fetchSession = (id: string) => getJSON<SessionLogs>(`/api/session?id=${encodeURIComponent(id)}`)
export const fetchSubagent = (harness: string, id: string) =>
  getJSON<{ record: SubagentRecord; result: string | null }>(`/api/session/subagent?harness=${encodeURIComponent(harness)}&id=${encodeURIComponent(id)}`)

/**
 * Creates the session and sends the first message; returns the session id. When
 * the session was created but the send failed, the rejected ApiError carries
 * the session's id, so the page can open the session and show the error there.
 */
/** A pasted image the message refers to as "[Image #n]"; name is the stored file (uploadImage). */
export interface MessageImage { n: number; name: string }
/** A file the message refers to as "[File #n]": an upload (name, from uploadAttachment) or a project file (path, center-relative). */
export type MessageFile = { n: number; name: string } | { n: number; path: string }
/** What a send carries besides the text. */
export interface Attachments { images: MessageImage[]; files: MessageFile[] }

export async function newSession(b: { project: string; goals: string[]; agent: string; model?: string; message: string } & Partial<Attachments>): Promise<string> {
  return (await post<{ id: string }>("/api/session/new", b)).id
}

/** model applies to this turn only; leave it out for the harness default. */
export async function sendToSession(id: string, agent: string, message: string, model?: string, a: Attachments = { images: [], files: [] }): Promise<void> {
  await post("/api/session/send", {
    id, agent, message, ...(model ? { model } : {}),
    ...(a.images.length ? { images: a.images } : {}), ...(a.files.length ? { files: a.files } : {}),
  })
}

/** Each harness's models, from the catalogs on disk (server models.ts). Fetched once per page load. */
let models: Promise<Record<string, ModelChoice[]>> | null = null
export function fetchModels(): Promise<Record<string, ModelChoice[]>> {
  models ??= getJSON<Record<string, ModelChoice[]>>("/api/models").catch(() => {
    models = null
    return {}
  })
  return models
}

/** The URL of a stored image (its name from uploadImage). */
export const imageUrl = (name: string) => `/api/session/image?name=${encodeURIComponent(name)}`

/** The download URL of a stored file that is not an image (its name from uploadAttachment). */
export const uploadUrl = (name: string) => `/api/session/upload?name=${encodeURIComponent(name)}`

/** The largest file the server takes (server chat-images.ts IMAGE_MAX). */
export const ATTACH_MAX = 10 << 20

/** Stores an attached file of any type on this machine. The server decides by its bytes whether it is an image. */
export async function uploadAttachment(file: File): Promise<{ kind: "image" | "file"; name: string }> {
  if (file.size > ATTACH_MAX) throw new Error(`${file.name} is larger than 10 MB`)
  const bytes = new Uint8Array(await file.arrayBuffer())
  let bin = ""
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return post<{ kind: "image" | "file"; name: string }>("/api/session/upload", { data: btoa(bin), filename: file.name })
}

export async function attachGoal(id: string, goal: string): Promise<void> {
  await post("/api/session/attach", { id, goal })
}

export async function detachGoal(id: string, goal: string): Promise<void> {
  await post("/api/session/detach", { id, goal })
}

/** Renames the session. Automatic titles stop for it until revertToAutoTitle. */
export async function renameSession(id: string, title: string): Promise<void> {
  await post("/api/session/rename", { id, title })
}

/** Goes back to the automatic title ("Use automatic title"). */
export async function revertToAutoTitle(id: string): Promise<void> {
  await post("/api/session/rename", { id, auto: true })
}

/** Archives sessions (archived: true) or brings them back. Nothing is deleted. */
export async function archiveSessions(ids: string[], archived: boolean): Promise<void> {
  await post("/api/session/archive", { ids, archived })
}

/** Snoozes sessions until a time (ISO); null ends the snooze. */
export async function snoozeSessions(ids: string[], until: string | null): Promise<void> {
  await post("/api/session/snooze", { ids, until })
}

/** Deletes the session and its sessions. Refused (409) while a turn runs in it. */
/** Take over here: stop the terminal process of the session's session. Waits until it exits (up to 10 s). */
export async function takeOverSession(id: string): Promise<void> {
  await post("/api/session/takeover", { id })
}

export async function deleteSession(id: string): Promise<void> {
  await post("/api/session/delete", { id })
}

// The session's files (server chat-files.ts): every path is relative to the center root.
export const fetchSessionFiles = (id: string) => getJSON<SessionFiles>(`/api/session/files?id=${encodeURIComponent(id)}`)

/** within: one worktree's center-relative path, to list only its files (no docs). */
export async function searchSessionFiles(id: string, q: string, within?: string): Promise<string[]> {
  const inPart = within === undefined ? "" : `&in=${encodeURIComponent(within)}`
  return (await getJSON<{ paths: string[] }>(`/api/session/search?id=${encodeURIComponent(id)}&q=${encodeURIComponent(q)}${inPart}`)).paths
}

/** One folder of a session's worktree (`within`, its center-relative path); dir "" is its top. */
export async function listSessionDir(id: string, within: string, dir: string): Promise<DirEntry[]> {
  return (await getJSON<{ entries: DirEntry[] }>(
    `/api/session/dir?id=${encodeURIComponent(id)}&in=${encodeURIComponent(within)}&dir=${encodeURIComponent(dir)}`)).entries
}

/** The URL of a project file's bytes: an image shows; any other file downloads (server /api/file/raw). */
export const rawFileUrl = (chat: string, path: string) => `/api/file/raw?session=${encodeURIComponent(chat)}&path=${encodeURIComponent(path)}`

export const readFile = (chat: string, path: string) =>
  getJSON<FileText>(`/api/file?session=${encodeURIComponent(chat)}&path=${encodeURIComponent(path)}`)

/** Returns the new mtime. A file that changed since `mtime` is refused with status 409. */
export async function saveFile(chat: string, path: string, text: string, mtime: number): Promise<number> {
  return (await post<{ mtime: number }>("/api/file/save", { session: chat, path, text, mtime })).mtime
}

/** The center-relative path of the file that a path in the session names, or null (server resolveSessionPath). */
export async function resolveSessionPath(chat: string, path: string): Promise<string | null> {
  return (await getJSON<{ path: string | null }>(`/api/session/resolve?id=${encodeURIComponent(chat)}&path=${encodeURIComponent(path)}`)).path
}

/** The file's changes against its repo's last commit: "" for none, null when it is not in a git checkout. */
export async function fileDiff(chat: string, path: string): Promise<string | null> {
  return (await getJSON<{ diff: string | null }>(`/api/session/diff?id=${encodeURIComponent(chat)}&path=${encodeURIComponent(path)}`)).diff
}
