// The chat API: read a chat, start one, send a message, attach or detach a
// task, and rename it. A refusal comes back as the CLI's one error line,
// which the rejected promise carries. Stop and the notes switch act on one
// dispatch (lib/dispatch.ts).
import { getJSON, post } from "./store"
import type { ChatLog } from "./types"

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
