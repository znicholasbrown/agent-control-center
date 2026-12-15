// The chat API: read a chat, start one, send a message, attach or detach a
// task, rename it, and delete it. A refusal comes back as the CLI's one error line,
// which the rejected promise carries. Stop and the notes switch act on one
// dispatch (lib/dispatch.ts).
import { getJSON, post } from "./store"
import type { ChatFiles, ChatLog, FileText } from "./types"

export const fetchChat = (id: string) => getJSON<ChatLog>(`/api/chat?id=${encodeURIComponent(id)}`)

/**
 * Creates the chat and sends the first message; returns the chat id. When
 * the chat was created but the send failed, the rejected ApiError carries
 * the chat's id, so the page can open the chat and show the error there.
 */
export async function newChat(b: { project: string; tasks: string[]; agent: string; model?: string; message: string }): Promise<string> {
  return (await post<{ id: string }>("/api/chat/new", b)).id
}

/** model applies to this turn only; leave it out for the harness default. */
export async function sendChat(id: string, agent: string, message: string, model?: string): Promise<void> {
  await post("/api/chat/send", model ? { id, agent, model, message } : { id, agent, message })
}

export async function attachTask(id: string, task: string): Promise<void> {
  await post("/api/chat/attach", { id, task })
}

export async function detachTask(id: string, task: string): Promise<void> {
  await post("/api/chat/detach", { id, task })
}

export async function renameChat(id: string, title: string): Promise<void> {
  await post("/api/chat/rename", { id, title })
}

/** Deletes the chat and its sessions. Refused (409) while a turn runs in it. */
export async function deleteChat(id: string): Promise<void> {
  await post("/api/chat/delete", { id })
}

// The chat's files (server chat-files.ts): every path is relative to the center root.
export const fetchChatFiles = (id: string) => getJSON<ChatFiles>(`/api/chat/files?id=${encodeURIComponent(id)}`)

/** within: one worktree's center-relative path, to list only its files (no docs). */
export async function searchChatFiles(id: string, q: string, within?: string): Promise<string[]> {
  const inPart = within === undefined ? "" : `&in=${encodeURIComponent(within)}`
  return (await getJSON<{ paths: string[] }>(`/api/chat/search?id=${encodeURIComponent(id)}&q=${encodeURIComponent(q)}${inPart}`)).paths
}

export const readFile = (chat: string, path: string) =>
  getJSON<FileText>(`/api/file?chat=${encodeURIComponent(chat)}&path=${encodeURIComponent(path)}`)

/** Returns the new mtime. A file that changed since `mtime` is refused with status 409. */
export async function saveFile(chat: string, path: string, text: string, mtime: number): Promise<number> {
  return (await post<{ mtime: number }>("/api/file/save", { chat, path, text, mtime })).mtime
}
