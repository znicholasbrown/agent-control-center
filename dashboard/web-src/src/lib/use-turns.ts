// The turns of a session as its chat shows them, and each turn's first line.
import { computed, type Ref } from "vue"
import { goalChat, splitAttachments, splitWork, withRecordItems, type GoalTurn } from "./chat"
import { withoutQuotes } from "./questions"
import { harnessSessions } from "./store"
import { firstLine } from "./subagents"
import type { SessionLogs } from "./types"

export function useTurns(log: Ref<SessionLogs>) {
  return computed(() => goalChat(withRecordItems(log.value.sessions, harnessSessions.value.filter((r) => r.chat_id === log.value.chat.chat_id))))
}

/** Your message's first line that is not a quote (an answer quotes its question), else the reply's. */
export const turnLine = (t: GoalTurn): string => firstLine(withoutQuotes(splitAttachments(t.user).text)) ?? firstLine(splitWork(t.work).reply) ?? ""
