// The dispatch session's items grouped into turns: each user message starts a
// turn, and the tool lines, agent text, and end that follow belong to it.
// Pure, so the unit tests import it without the page (tests/web-chat.test.ts).
import type { ChatEvent, ChatItem, HarnessSession, Question, SessionLogs, Goal, Tokens } from "./types"

export const STALE_ERROR = "The turn stopped without finishing"

export interface TurnEnd { ok: boolean; error: string | null; tokens: Tokens | null; /** The model the harness reported it ran. */ model?: string; /** "auth": the harness has no valid login. */ error_kind?: "auth" }
/** One part of a turn's work, in order: a text the agent wrote, a tool it ran, or a message it got from you during the turn. */
export type WorkItem = { kind: "text"; text: string } | { kind: "tool"; name: string; summary: string } | { kind: "user"; text: string; at: string }

export interface ChatTurn {
  user: string
  agent: string[]
  tools: { name: string; summary: string }[]
  /** The agent's texts and tool calls in order. */
  work: WorkItem[]
  /** The paths the turn's edit tools changed, once each, as the tools gave them (absolute or relative to the session's cwd). */
  edits: string[]
  /** The questions the agent asked in the turn, with their choices. */
  questions: Question[]
  /** null while the turn runs. */
  end: TurnEnd | "stopped" | null
}

// The turns, each with the item that started it: its user message, or the
// first item when the log starts without one.
function grouped(items: ChatItem[], stale: boolean): { turn: ChatTurn; first: ChatItem; last: ChatItem }[] {
  const out: { turn: ChatTurn; first: ChatItem; last: ChatItem }[] = []
  const current = (i: ChatItem): ChatTurn => {
    if (!out.length) out.push({ turn: { user: "", agent: [], tools: [], work: [], edits: [], questions: [], end: null }, first: i, last: i })
    return out[out.length - 1].turn
  }
  for (const i of items) {
    if (i.type === "user" && i.during) current(i).work.push({ kind: "user", text: i.text, at: i.at })
    else if (i.type === "user") out.push({ turn: { user: i.text, agent: [], tools: [], work: [], edits: [], questions: [], end: null }, first: i, last: i })
    else if (i.type === "agent") {
      const t = current(i)
      t.agent.push(i.text)
      t.work.push({ kind: "text", text: i.text })
    }
    else if (i.type === "tool") {
      const t = current(i)
      t.tools.push({ name: i.name, summary: i.summary })
      t.work.push({ kind: "tool", name: i.name, summary: i.summary })
      if (i.action === "edit") for (const p of i.paths ?? []) if (!t.edits.includes(p)) t.edits.push(p)
    }
    else if (i.type === "question") current(i).questions.push(...i.questions)
    else if (i.type === "stopped") current(i).end = "stopped"
    else current(i).end = { ok: i.ok, error: i.error ?? null, tokens: i.tokens, ...(i.model ? { model: i.model } : {}), ...(i.error_kind ? { error_kind: i.error_kind } : {}) }
    out[out.length - 1].last = i
  }
  const last = out[out.length - 1]?.turn
  if (stale && last && last.end === null) last.end = { ok: false, error: STALE_ERROR, tokens: null }
  return out
}

/** stale: no turn runs, so a last turn without an end failed. */
export function chatTurns(items: ChatItem[], stale: boolean): ChatTurn[] {
  return grouped(items, stale).map((g) => g.turn)
}

/**
 * The turns of a fetched dispatch log. A last turn without an end while no
 * turn runs failed: its runner died, possibly in the middle of a write.
 */
export function logTurns(log: { items: ChatItem[]; running: boolean; stale: boolean } | null): ChatTurn[] {
  return log ? chatTurns(log.items, log.stale || !log.running) : []
}

/** The goal's most recent dispatched session ("project/goal" id), if any. */
export function newestDispatch<S extends { goal: string | null; started_at: string | null; dispatch?: unknown }>(sessions: S[], goalId: string): S | undefined {
  return sessions
    .filter((s) => s.goal === goalId && s.dispatch)
    .sort((a, b) => (b.started_at ?? "").localeCompare(a.started_at ?? ""))[0]
}

/**
 * The session row a panel id names. A Codex dispatch's row starts with the
 * dispatch id as its id and takes the thread id once the first turn reports
 * it, so an id that names no row falls back to the row with that dispatch id.
 */
export function findSession<S extends { id: string; dispatch?: { id: string } | null }>(sessions: S[], id: string): S | undefined {
  return sessions.find((s) => s.id === id) ?? sessions.find((s) => s.dispatch?.id === id)
}

/**
 * Loads the log of the dispatch a panel shows. Only the newest request
 * sets the log. When the dispatch changes, or the panel shows a session
 * without one (null), the old log is cleared at once, so that one session
 * never shows the session of another.
 */
export function logLoader<L>(fetchLog: (id: string) => Promise<L>, set: (log: L | null) => void) {
  let seq = 0
  let shown: string | null = null
  return {
    async load(did: string | null) {
      const s = ++seq
      if (did !== shown) {
        shown = did
        set(null)
      }
      if (!did) return
      try {
        const l = await fetchLog(did)
        if (s === seq) set(l)
      } catch {
        if (s === seq) set(null)
      }
    },
  }
}

/** One dispatch's log, as GET /api/session?id= lists it. */
export interface SessionLog {
  meta: { dispatch_id: string; agent: string; model: string | null; created_at: string; isolated?: boolean; cwd?: string; turn_model?: { at: string; model: string } }
  items: ChatItem[]
  running: boolean
  stale: boolean
  /** Messages sent while a turn ran; they run as the next turn (server dispatch.ts). */
  queue?: QueuedMessage[]
  /** The harness takes a message during a turn. */
  during?: boolean
}

/** A message that the agent does not have yet. */
export interface QueuedMessage { qid: string; message: string; model: string | null; at: string; /** The agent gets it during this turn; without it, the message waits for the next turn. */ now?: true; /** The harness has it; the agent does not have it yet. */ sent?: true }

/**
 * A turn of a session. ChatTurn.agent holds the reply texts, so the
 * harness that ran the turn is `harness` ("claude" or "codex").
 */
export interface GoalTurn extends ChatTurn {
  harness: string
  dispatchId: string
  /** The session's working folder: tool paths are relative to it. */
  cwd: string
  /** The model the turn ran with: the one the harness reported at the end, else the one picked; null: the harness default, not known yet. */
  model: string | null
  /** The model picked for the message; null: the harness default. */
  picked: string | null
  /** The notes about other sessions that went to the agent; null: none. */
  note: string | null
  /** Stable across refetches: the dispatch id and the turn's number in its session. */
  key: string
  /** The turn ran in the terminal: read from the harness transcript, not sent from the session. */
  terminal: boolean
  /** When the turn started: its user message, or its first item. */
  at: string
  /** When its last item came. */
  until: string
}

/**
 * Every session's turns in the time order of their user messages. Each
 * session fails its own open last turn when it runs no turn now.
 */
/**
 * The model a turn ran with: the one the harness reported (turn_end, or while
 * the turn runs, meta.turn_model of the session's newest turn), else the one
 * the message asked for. Null: not known yet, the harness default.
 */
function turnModel(s: SessionLog, turn: ChatTurn, first: ChatItem): string | null {
  const ended = turn.end && turn.end !== "stopped" ? turn.end.model : undefined
  const live = s.meta.turn_model?.at === first.at ? s.meta.turn_model.model : undefined
  return ended ?? live ?? (first.type === "user" ? first.model : null) ?? null
}

export function goalChat(sessions: SessionLog[]): GoalTurn[] {
  const all: { turn: GoalTurn; at: string }[] = []
  for (const s of sessions) {
    for (const [n, { turn, first, last }] of grouped(s.items, s.stale || !s.running).entries()) {
      const user = first.type === "user" ? first : null
      all.push({
        turn: {
          ...turn, harness: s.meta.agent, dispatchId: s.meta.dispatch_id, cwd: s.meta.cwd ?? "", model: turnModel(s, turn, first), picked: user?.model ?? null, note: user?.note ?? null,
          key: `${s.meta.dispatch_id}:${n}`, at: first.at, until: last.at, terminal: user?.from === "terminal",
        },
        at: first.at,
      })
    }
  }
  // A stable sort: turns at the same time keep the session order.
  return all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map((x) => x.turn)
}

/** The keys of the turns that offer sign-in: the newest turn of each harness, when it failed because the harness has no valid login. */
export function signInKeys(turns: GoalTurn[]): Set<string> {
  const newest = new Map(turns.map((t) => [t.dispatchId, t]))
  return new Set([...newest.values()].filter((t) => t.end && t.end !== "stopped" && t.end.error_kind === "auth").map((t) => t.key))
}

/** The turns the session filter shows: "all", or one harness. */
export function showTurns(turns: GoalTurn[], show: string): GoalTurn[] {
  return show === "all" ? turns : turns.filter((t) => t.harness === show)
}

/** The newest dispatch id of that harness, or null. */
export function targetSession(sessions: SessionLog[], agent: string): string | null {
  let best: SessionLog["meta"] | null = null
  for (const s of sessions) {
    if (s.meta.agent === agent && (!best || s.meta.created_at >= best.created_at)) best = s.meta
  }
  return best?.dispatch_id ?? null
}

/**
 * The harness and model of the session's last sent message: a turn's user item,
 * a queued message, or a session whose first turn has not started. The model
 * is "" for the harness default. With no message: claude and its default.
 */
export function lastSent(sessions: SessionLog[]): { agent: string; model: string } {
  let last = { agent: "claude", model: "", at: -Infinity }
  const see = (agent: string, model: string | null | undefined, stamp: string) => {
    const at = Date.parse(stamp)
    if (at >= last.at) last = { agent, model: model ?? "", at }
  }
  for (const s of sessions) {
    let users = 0
    for (const i of s.items) if (i.type === "user") { users++; see(s.meta.agent, i.model, i.at) }
    for (const q of s.queue ?? []) see(s.meta.agent, q.model, q.at)
    // A session whose first turn has not started yet has no user item.
    if (!users) see(s.meta.agent, s.meta.model, s.meta.created_at)
  }
  return { agent: last.agent, model: last.model }
}

/** A message that its agent does not have yet. now: the agent gets it during this turn. */
export interface WaitingMessage extends QueuedMessage { harness: string; dispatchId: string }

/**
 * The messages that no agent has yet, oldest first. One that is in the log too
 * is left out: the agent just got it, and the server takes it out of the queue next.
 */
export function waitingMessages(sessions: SessionLog[]): WaitingMessage[] {
  return sessions.flatMap((s) => {
    const got = new Set(s.items.flatMap((i) => (i.type === "user" && i.qid ? [i.qid] : [])))
    return (s.queue ?? []).filter((q) => !got.has(q.qid)).map((q) => ({ ...q, harness: s.meta.agent, dispatchId: s.meta.dispatch_id }))
  }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

/**
 * The agent got the message during a turn, at `since` (ms) or later. The server can
 * add attachment paths after the text, so this compares the start.
 */
export function gotDuring(items: ChatItem[], message: string, since: number): boolean {
  // The log's times have no milliseconds.
  const from = Math.floor(since / 1000) * 1000
  return items.some((i) => i.type === "user" && !!i.during && Date.parse(i.at) >= from && i.text.startsWith(message.trimEnd()))
}

/** The distinct models used with that harness on the goal, newest first. */
export function modelSuggestions(sessions: SessionLog[], agent: string): string[] {
  const used: { model: string; at: string }[] = []
  for (const s of sessions) {
    if (s.meta.agent !== agent) continue
    if (s.meta.model) used.push({ model: s.meta.model, at: s.meta.created_at })
    for (const i of s.items) if (i.type === "user" && i.model) used.push({ model: i.model, at: i.at })
  }
  used.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  return [...new Set(used.map((u) => u.model))]
}

/** The harnesses a dispatch can run, in the order the page lists them. */
export const AGENTS = ["claude", "codex"]

/** The harness name the page shows. */
export function agentLabel(agent: string): string {
  return agent === "codex" ? "Codex" : agent === "claude" ? "Claude" : agent
}

/** A session's token counts, summed over its turns (as the server sums them). */
export function sessionTokens(items: ChatItem[]): Tokens {
  const t: Tokens = { input: 0, output: 0, cache_read: 0 }
  for (const i of items) {
    if (i.type !== "turn_end" || !i.tokens) continue
    t.input += i.tokens.input
    t.output += i.tokens.output
    t.cache_read += i.tokens.cache_read
  }
  return t
}

/** One line of a session's conversation: a turn, or an attach or detach. */
export type ChatEntry = { kind: "turn"; turn: GoalTurn } | { kind: "event"; event: ChatEvent }

/**
 * The session's turns and its attach and detach events in time order. An event
 * at the same time as a turn comes first: the turn can use what it attached.
 */
export function chatEntries(sessions: SessionLog[], events: ChatEvent[]): ChatEntry[] {
  const all: { e: ChatEntry; at: string; rank: number }[] = [
    ...events.map((event) => ({ e: { kind: "event" as const, event }, at: event.at, rank: 0 })),
    ...goalChat(sessions).map((turn) => ({ e: { kind: "turn" as const, turn }, at: turn.at, rank: 1 })),
  ]
  return all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.rank - b.rank)).map((x) => x.e)
}

/**
 * What the New session screen does with a ?goal= that was not in the snapshot when
 * the page opened. "drop" when the project is no longer the one the page chose
 * (the user picked another), "apply" once the goal is in the snapshot, else "wait".
 */
export function pendingGoalStep(hasRow: boolean, project: string, autoProject: string): "apply" | "drop" | "wait" {
  if (project !== autoProject) return "drop"
  return hasRow ? "apply" : "wait"
}

/** A model the picker offers: its id (passed to the harness) and the name it shows. */
export interface ModelChoice { id: string; name: string }

/**
 * The models the picker lists for one harness, each once: the ones used in
 * this session (newest first), then the harness's catalog, then the names you
 * typed before. A used or typed id that the catalog knows takes its name.
 */
export function modelChoices(catalog: ModelChoice[], used: string[], typed: string[]): { used: ModelChoice[]; catalog: ModelChoice[]; typed: ModelChoice[] } {
  const known = new Map(catalog.map((m) => [m.id, m]))
  const seen = new Set<string>()
  const take = (ids: string[]) => ids.filter((id) => id && !seen.has(id) && seen.add(id)).map((id) => known.get(id) ?? { id, name: id })
  const u = take(used)
  const c = take(catalog.map((m) => m.id))
  return { used: u, catalog: c, typed: take(typed) }
}

/** The name the picker shows for a model id: the catalog's name, else the id. */
export function modelLabel(catalog: ModelChoice[], id: string): string {
  return catalog.find((m) => m.id === id)?.name ?? id
}

// A draft refers to its attachments as "[Image #n]" (an image) or "[File #n]"
// (any other file); images and files share one numbering.
const REF = /\[(?:Image|File) #(\d+)\]/g

/** The attachment numbers a draft refers to, in order, each once. */
export function attachmentRefs(text: string): number[] {
  return [...new Set([...text.matchAll(REF)].map((m) => Number(m[1])))]
}

/** The draft without its references to attachment n, and without the spaces they leave behind. */
export function dropRef(text: string, n: number): string {
  // At the start of a line the space after it goes; elsewhere the space before it.
  const t = `\\[(?:Image|File) #${n}\\]`
  return text.replace(new RegExp(`^${t}[ \\t]?|[ \\t]?${t}`, "gm"), "")
}

/** The text with "[Image #n]" or "[File #n]" put in at the cursor, with a space before it where it needs one and a space after it. */
export function insertRef(text: string, at: number, n: number, kind: "Image" | "File" = "Image"): { text: string; caret: number } {
  const before = text.slice(0, at), after = text.slice(at)
  // A space always follows, so text typed next stays apart from the reference.
  const token = `${before && !/\s$/.test(before) ? " " : ""}[${kind} #${n}]${/^\s/.test(after) ? "" : " "}`
  return { text: before + token + after, caret: before.length + token.length }
}

/** Where reference n is in the text: [start, end) of each occurrence, for marking it. */
export function refSpans(text: string, n: number): [number, number][] {
  return [...text.matchAll(new RegExp(`\\[(?:Image|File) #${n}\\]`, "g"))].map((m) => [m.index!, m.index! + m[0].length])
}

const IMAGE_LINE = /^\[Image #(\d+)\]: (.*\/([0-9a-f]{64}\.(?:png|jpg|gif|webp)))$/
const FILE_LINE = /^\[File #(\d+)\]: (\/.+)$/
const UPLOAD = /\/(files\/[0-9a-f]{64}\/[^/]+)$/

/** A file a sent message names: an upload (`upload` is its stored name) or a file on this machine. */
export interface SentFile { n: number; path: string; upload: string | null }

/**
 * A sent message split into its text and the images and files the server
 * named at its end (server chat-images.ts: one "[Image #n]: <path>" or
 * "[File #n]: <path>" line each).
 */
export function splitAttachments(text: string): { text: string; images: { n: number; name: string }[]; files: SentFile[] } {
  const images: { n: number; name: string }[] = []
  const files: SentFile[] = []
  // Attachment lines go at the end of a message. Messages that ran together as
  // one turn before the runner gathered their lines (2026-12-17) have them
  // after each part, so a line counts wherever it is.
  const kept = text.split("\n").filter((line) => {
    const m = IMAGE_LINE.exec(line)
    const f = m ? null : FILE_LINE.exec(line)
    if (m) images.push({ n: Number(m[1]), name: m[3] })
    else if (f) files.push({ n: Number(f[1]), path: f[2], upload: UPLOAD.exec(f[2])?.[1] ?? null })
    return !m && !f
  })
  if (!images.length && !files.length) return { text, images, files }
  return { text: kept.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, ""), images, files }
}

/** A file on this machine as a center-relative project path (projects/<project>/...), or null when it is not in the project. */
export function projectPathOf(abs: string, project: string): string | null {
  const i = abs.indexOf(`/projects/${project}/`)
  return i < 0 ? null : abs.slice(i + 1)
}

/**
 * A turn's reply and the work before it. The reply is the agent's last text
 * (the answer, as in a terminal session); the work is every other text and
 * tool call, in order, which the conversation folds. null: no text yet.
 */
export function splitWork(work: WorkItem[]): { work: WorkItem[]; reply: string | null } {
  let last = -1
  for (let i = work.length - 1; i >= 0; i--) if (work[i].kind === "text") { last = i; break }
  if (last < 0) return { work, reply: null }
  return { work: work.filter((_, i) => i !== last), reply: (work[last] as { text: string }).text }
}

/** A part of a turn between two of your messages: its folded work, the reply that shows, then the message that came next. */
export interface TurnPart { work: WorkItem[]; reply: string | null; next: { text: string; at: string } | null }

/**
 * A turn's work, cut at each message you sent during it. The last part shows
 * the turn's reply (splitWork). An earlier part shows a reply only when the
 * agent had finished it: its text is the last thing before your message.
 */
export function turnParts(work: WorkItem[]): TurnPart[] {
  const out: TurnPart[] = []
  let items: WorkItem[] = []
  for (const w of work) {
    if (w.kind !== "user") items.push(w)
    else {
      const done = items.at(-1)?.kind === "text"
      out.push({ ...(done ? splitWork(items) : { work: items, reply: null }), next: { text: w.text, at: w.at } })
      items = []
    }
  }
  return [...out, { ...splitWork(items), next: null }]
}

// The Attach goal list's groups, in this order: a session can pick up active,
// paused, and needs-cleanup work; finished goals stay out.
const ATTACH_GROUPS = [["inflight", "Active"], ["paused", "Paused"], ["dangling", "Needs cleanup"]] as const
export type AttachGroup = { title: (typeof ATTACH_GROUPS)[number][1]; goals: Goal[] }

/** The project's goals a session can attach, by group, newest activity first; attached ones are left out. */
export function attachGroups(goals: Goal[], project: string, attached: string[]): AttachGroup[] {
  const mine = goals.filter((t) => t.project === project && t.goal && !attached.includes(t.id))
  const newest = (a: Goal, b: Goal) => (b.last_activity ?? "").localeCompare(a.last_activity ?? "") || a.id.localeCompare(b.id)
  return ATTACH_GROUPS
    .map(([bucket, title]) => ({ title, goals: mine.filter((t) => t.bucket === bucket).sort(newest) }))
    .filter((g) => g.goals.length)
}

/** Log items made from a harness session's record, for a harness whose transcript the server cannot read. */
export function recordItems(r: Pick<HarnessSession, "first_prompt" | "last_prompt" | "started_at" | "last_activity"> & { last_message?: string | null }): ChatItem[] {
  const first = r.started_at ?? r.last_activity ?? "", last = r.last_activity ?? first
  const end = (at: string): ChatItem => ({ type: "turn_end", at, ok: true, exit_code: null, tokens: null })
  const out: ChatItem[] = []
  if (r.first_prompt && r.first_prompt !== r.last_prompt) out.push({ type: "user", text: r.first_prompt, at: first, from: "terminal" }, end(first))
  if (r.last_prompt) out.push({ type: "user", text: r.last_prompt, at: last, from: "terminal" })
  if (r.last_message) out.push({ type: "agent", text: r.last_message, at: last })
  if (r.last_prompt || r.last_message) out.push(end(last))
  return out
}

/**
 * The session's logs as the page shows them: a harness whose transcript the
 * server cannot read has no items in its log, so the prompts and the last reply
 * in its record stand in.
 */
export function withRecordItems(sessions: SessionLog[], rows: HarnessSession[]): SessionLog[] {
  return sessions.map((x) => {
    const r = x.items.length || x.running ? undefined : findSession(rows, x.meta.dispatch_id)
    return r ? { ...x, items: recordItems(r) } : x
  })
}

/** The title to show (server chat.ts displayTitle): the renamed title, else the automatic one, else the first message line. */
export function sessionLogTitle(c: Pick<SessionLogs["chat"], "title" | "auto_title" | "title_source">): string {
  return c.title_source === "user" ? c.title : c.auto_title || c.title
}
