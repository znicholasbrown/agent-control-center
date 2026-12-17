// The dispatch API: read one dispatch's log, send it a message (one turn
// each), and stop a turn. Chats (lib/chats.ts) start
// dispatches. The server answers a refusal (a turn already runs, Codex hooks
// not trusted) with one error line, which the rejected promise carries. The
// pure turn grouping lives in lib/chat.ts.
import { getJSON, post } from "./store"
import type { DispatchLog } from "./types"

export {
  AGENTS, agentLabel, chatEntries, chatTurns, defaultAgent, findSession, logLoader, logTurns, modelSuggestions, newestDispatch, recentChats,
  relatedSessions, sessionTokens, showTurns, STALE_ERROR, targetSession, taskChat, type ChatEntry, type ChatTurn, type TaskTurn,
} from "./chat"

export const fetchLog = (id: string) => getJSON<DispatchLog>(`/api/dispatch/log?id=${encodeURIComponent(id)}`)

/** model applies to this turn only; leave it out for the session's model. */
export async function sendMessage(id: string, message: string, model?: string): Promise<void> {
  await post("/api/dispatch/send", model ? { id, message, model } : { id, message })
}

/** Removes a queued message before its turn starts. Refused (409) once the turn started. */
export async function unqueue(id: string, qid: string): Promise<void> {
  await post("/api/dispatch/unqueue", { id, qid })
}

/** Stops the turn and drops the session's queued messages. */
export async function stopTurn(id: string): Promise<void> {
  await post("/api/dispatch/stop", { id })
}
