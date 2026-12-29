// The dispatch API: read one dispatch's log, send it a message (one turn
// each), and stop a turn. Sessions (lib/session-api.ts) start
// dispatches. The server answers a refusal (a turn already runs, Codex hooks
// not trusted) with one error line, which the rejected promise carries. The
// pure turn grouping lives in lib/chat.ts.
import { getJSON, post } from "./store"
import type { DispatchLog } from "./types"

export {
  AGENTS, agentLabel, chatEntries, chatTurns, findSession, lastSent, logLoader, logTurns, modelSuggestions, newestDispatch,
  sessionTokens, showTurns, STALE_ERROR, targetSession, goalChat, type ChatEntry, type ChatTurn, type GoalTurn,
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

/** Gives a queued message to the agent during the running turn. Refused (409) once that turn ended. */
export async function sendNow(id: string, qid: string): Promise<void> {
  await post("/api/dispatch/now", { id, qid })
}

/** Stops the turn and drops the session's queued messages. */
export async function stopTurn(id: string): Promise<void> {
  await post("/api/dispatch/stop", { id })
}
