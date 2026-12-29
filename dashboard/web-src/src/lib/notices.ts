// Desktop notifications: what one says, and when it does not show. Pure, so the
// unit tests import it without the page (tests/web-live.test.ts).
import { agentLabel } from "./chat.ts"

/** A notice from the server (dashboard/server/notices.ts). */
export interface Notice {
  session: string
  agent: string
  kind: "finished" | "question" | "failed" | "blocked"
  title: string
  terminal: boolean
  text: string
}

/** What you choose in Settings. */
export interface NoticeOptions {
  kinds: Record<Notice["kind"], boolean>
  /** Also sessions that run in a terminal. */
  terminal: boolean
  /** The reply, question, or error shows, not only what happened. */
  text: boolean
  sound: boolean
}
export const NOTICE_DEFAULTS: NoticeOptions = {
  kinds: { finished: true, question: true, failed: true, blocked: true }, terminal: true, text: true, sound: true,
}

const WHAT: Record<Notice["kind"], string> = {
  finished: "finished",
  question: "asks a question",
  failed: "could not finish",
  blocked: "needs you",
}

const BODY_MAX = 160

/** The notification's title (the session) and text (the agent and what happened; below it the first line of its text, unless you turned that off). */
export function noticeText(n: Notice, options: NoticeOptions): { title: string; body: string } {
  const line = options.text && n.text.split("\n").map((l) => l.replace(/[*_`#>]/g, "").trim()).find(Boolean)
  const body = `${agentLabel(n.agent)} ${WHAT[n.kind]}${line ? `\n${line}` : ""}`
  return { title: n.title, body: body.length > BODY_MAX ? `${body.slice(0, BODY_MAX - 1)}…` : body }
}

/** What the user looks at now, in any tab: a session id, or QUEUE. Null: another page, or another app. */
export type Watching = string | null
export const QUEUE = "queue"

/** False for what you turned off, and when you already see the news: that session, or the Queue, is on the screen in the focused window. */
export const showsNotice = (n: Notice, watching: Watching, options: NoticeOptions): boolean =>
  options.kinds[n.kind] && (options.terminal || !n.terminal) && watching !== n.session && watching !== QUEUE
