// The dispatch API: start a task without a terminal, send a message (one turn
// each), stop a turn, and read the chat. The server answers a refusal (a turn
// already runs, Codex hooks not trusted) with one error line, which the
// rejected promise carries. The pure turn grouping lives in lib/chat.ts.
import { getJSON, post } from "./store"
import type { DispatchLog } from "./types"

export { chatTurns, findSession, logLoader, logTurns, newestDispatch, STALE_ERROR, type ChatTurn } from "./chat"

export const fetchLog = (id: string) => getJSON<DispatchLog>(`/api/dispatch/log?id=${encodeURIComponent(id)}`)

/** Returns the new dispatch id. */
export async function startDispatch(b: { task: string; agent: string; model?: string; message?: string }): Promise<string> {
  return (await post<{ id: string }>("/api/dispatch/start", b)).id
}

export async function sendMessage(id: string, message: string): Promise<void> {
  await post("/api/dispatch/send", { id, message })
}

export async function stopTurn(id: string): Promise<void> {
  await post("/api/dispatch/stop", { id })
}
