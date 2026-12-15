// The dispatch API: start a task without a terminal, send a message (one turn
// each), stop a turn, and read the chat. The server answers a refusal (a turn
// already runs, Codex hooks not trusted) with one error line, which the
// rejected promise carries. The pure turn grouping lives in lib/chat.ts.
import { getJSON, post } from "./store"
import type { DispatchLog, TaskLog } from "./types"

export {
  AGENTS, agentLabel, chatTurns, defaultAgent, findSession, logLoader, logTurns, modelSuggestions, newestDispatch, sendPlan, sessionTokens,
  showTurns, STALE_ERROR, targetSession, taskChat, type ChatTurn, type TaskTurn,
} from "./chat"

export const fetchLog = (id: string) => getJSON<DispatchLog>(`/api/dispatch/log?id=${encodeURIComponent(id)}`)

/** The chat of every dispatch of a task ("project/task"), oldest first. */
export const fetchTaskLog = (task: string) => getJSON<TaskLog>(`/api/dispatch/log?task=${encodeURIComponent(task)}`)

/** Returns the new dispatch id. */
export async function startDispatch(b: { task: string; agent: string; model?: string; message?: string }): Promise<string> {
  return (await post<{ id: string }>("/api/dispatch/start", b)).id
}

/** model applies to this turn only; leave it out for the session's model. */
export async function sendMessage(id: string, message: string, model?: string): Promise<void> {
  await post("/api/dispatch/send", model ? { id, message, model } : { id, message })
}

/** isolated: no notes about the other sessions of the task go to this session. */
export async function setIsolated(id: string, isolated: boolean): Promise<void> {
  await post("/api/dispatch/isolate", { id, isolated })
}

export async function stopTurn(id: string): Promise<void> {
  await post("/api/dispatch/stop", { id })
}
