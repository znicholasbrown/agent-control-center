// Desktop notifications: what one says, and when it does not show. Pure, so the
// unit tests import it without the page (tests/web-live.test.ts).
import { agentLabel } from "./chat.ts"

/** A notice from the server (dashboard/server/notices.ts). */
export interface Notice {
  session: string
  agent: string
  kind: "finished" | "question" | "failed" | "blocked"
  title: string
  text: string
}

const WHAT: Record<Notice["kind"], string> = {
  finished: "finished",
  question: "asks a question",
  failed: "could not finish",
  blocked: "needs you",
}

const BODY_MAX = 160

/** The notification's title (the session) and text (the agent, what happened, and its first line). */
export function noticeText(n: Notice): { title: string; body: string } {
  const line = n.text.split("\n").map((l) => l.replace(/[*_`#>]/g, "").trim()).find(Boolean)
  const body = `${agentLabel(n.agent)} ${WHAT[n.kind]}${line ? `: ${line}` : ""}`
  return { title: n.title, body: body.length > BODY_MAX ? `${body.slice(0, BODY_MAX - 1)}…` : body }
}

/** What the user looks at now, in any tab: a session id, or QUEUE. Null: another page, or another app. */
export type Watching = string | null
export const QUEUE = "queue"

/** False when the user already sees the news: that session, or the Queue, is on the screen in the focused window. */
export const showsNotice = (n: Notice, watching: Watching): boolean => watching !== n.session && watching !== QUEUE
