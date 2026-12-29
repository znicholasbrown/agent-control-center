// The dispatch API: read one dispatch's log, send it a message (one turn
// each), and stop a turn. Sessions (lib/session-api.ts) start
// dispatches. The server answers a refusal (a turn already runs, Codex hooks
// not trusted) with one error line, which the rejected promise carries. The
// pure turn grouping lives in lib/chat.ts.
import { getJSON, post } from "./store"
import type { DispatchLog } from "./types"

export {
  AGENTS, agentLabel, chatEntries, chatTurns, findSession, gotDuring, lastSent, logLoader, logTurns, modelSuggestions, newestDispatch,
  sessionTokens, showTurns, STALE_ERROR, targetSession, goalChat, type ChatEntry, type ChatTurn, type GoalTurn,
} from "./chat"

export const fetchLog = (id: string) => getJSON<DispatchLog>(`/api/dispatch/log?id=${encodeURIComponent(id)}`)

/** model applies to this turn only; leave it out for the session's model. */
export async function sendMessage(id: string, message: string, model?: string): Promise<void> {
  await post("/api/dispatch/send", model ? { id, message, model } : { id, message })
}

/** Removes a message before the agent has it. Refused (409) after that. */
export async function unqueue(id: string, qid: string): Promise<void> {
  await post("/api/dispatch/unqueue", { id, qid })
}

/** Makes a message for the running turn wait for the next turn. Refused (409) once the agent has it. */
export async function queueInstead(id: string, qid: string): Promise<void> {
  await post("/api/dispatch/queue", { id, qid })
}

/** Stops the turn and drops the session's queued messages. */
export async function stopTurn(id: string): Promise<void> {
  await post("/api/dispatch/stop", { id })
}
