// The Queue page's state that must outlive the page: which card is current,
// and the replies that are held or can still be undone. A held reply goes out
// although you leave /queue before its timer ends.
import { computed, markRaw, ref } from "vue"
import { toast } from "vue-sonner"
import { SendHorizontal } from "@lucide/vue"
import { gotDuring, stopTurn, unqueue } from "./dispatch"
import { readDraft, writeDraft } from "./drafts"
import { fileName } from "./files"
import { readAnswers, type Asked } from "./questions"
import { HOLD_MS, UNDO_MS, UNDO_TOAST_MS, newestSummary, pileOf, waits } from "./queue"
import { fetchSession, newSession, sendToSession, type Attachments } from "./session-api"
import { ApiError, fetchState, harnessSessions, now, sessions } from "./store"
import { router, ui, viewTo } from "./ui"
import type { HarnessSession } from "./types"

/** asked: the questions that the message answers, so an undo can open them again. */
export type ReplyPayload = { agent: string; model?: string; message: string; asked?: Asked } & Attachments

/** The app sessions that ask you a question: with choices (dispatch.asks), or in text, as their newest summary says. */
export const asking = computed(() => {
  const rows = new Map<string, HarnessSession[]>()
  for (const r of harnessSessions.value) rows.set(r.chat_id, [...(rows.get(r.chat_id) ?? []), r])
  return new Set([...rows].filter(([, r]) => r.some((s) => s.dispatch?.asks) || newestSummary(r)?.asks).map(([id]) => id))
})
/** The Queue page's sessions, in Queue order. */
export const queuePile = computed(() => pileOf(sessions.value, (s) => asking.value.has(s.id), now.value))
/** Those that wait for you: the rail's count. */
export const waitingPile = computed(() => queuePile.value.filter(waits))

/** The card the page shows. */
export const currentId = ref<string | null>(null)
/** A card that an undo put back on top; it shows although it is not in the pile yet. */
export const front = ref<string | null>(null)
/** You use the navigation (the icon rail or the page header): QueueScreen.vue sets it, and the card's key tabs give way. */
export const inNav = ref(false)
/** Held replies by session id: the text that is sending. */
export const held = ref<ReadonlyMap<string, string>>(new Map())
/** Counts the times a session's reply text was put back, so its box reads the draft again. */
export const draftRevs = ref<Record<string, number>>({})

let lastUndo: (() => void) | null = null
/** Keeps the undo of the newest card action (Cmd+Z). */
export const remember = (undo: () => void) => { lastUndo = undo }
export function undoLast() {
  const undo = lastUndo
  lastUndo = null
  undo?.()
}

const unsent = new Set<string>()
window.addEventListener("beforeunload", (e) => { if (unsent.size) e.preventDefault() })

function setHeld(id: string, text: string | null) {
  const next = new Map(held.value)
  if (text === null) next.delete(id)
  else next.set(id, text)
  held.value = next
}

/** Puts a reply back in the session's box, before anything typed since. */
function putBack(id: string, b: ReplyPayload) {
  const now = readDraft(id) as { text?: string; attachments?: { n: number }[] } | null
  const attachments = [
    ...b.images.map((i) => ({ n: i.n, kind: "image", label: `Image #${i.n}`, name: i.name, path: null, size: null })),
    ...b.files.map((f) => ({
      n: f.n, kind: "file", label: fileName("path" in f ? f.path : f.name),
      name: "name" in f ? f.name : null, path: "path" in f ? f.path : null, size: null,
    })),
  ]
  const taken = new Set(attachments.map((a) => a.n))
  const answers = b.asked && readAnswers(b.message, b.asked.questions)
  const texts = answers ? answers.map((a) => a.other) : [b.message]
  if (now?.text) texts[0] = [texts[0], now.text].filter(Boolean).join("\n\n")
  writeDraft(id, {
    text: texts.filter(Boolean).join("\n\n"),
    ...(answers ? { asked: { ...b.asked, sent: b.message }, picks: answers.map((a) => a.picks), texts } : {}),
    attachments: [...attachments, ...(now?.attachments ?? []).filter((a) => !taken.has(a.n))],
    agent: b.agent,
    model: b.model ?? "",
  })
  draftRevs.value = { ...draftRevs.value, [id]: (draftRevs.value[id] ?? 0) + 1 }
}

/**
 * Shows a card that came back on top. `show` is the stack's own way (the goal
 * page's overlay); when it has none or declines, the Queue page shows the card.
 */
function toTop(id: string, show: ((id: string) => boolean) | undefined, go: boolean) {
  if (show?.(id)) return
  front.value = id
  currentId.value = id
  if (go && ui.view !== "queue") void router.push(viewTo("queue"))
}

/**
 * Starts a session from the card stack and shows it as the current card. When
 * the session was created but its first message failed, the card shows with the
 * message back in its reply box.
 */
export async function startInQueue(project: string, goals: string[], follows: string | null, b: ReplyPayload, showCard?: (id: string) => boolean) {
  let id: string
  try {
    id = await newSession({ project, goals, ...(follows ? { follows } : {}), agent: b.agent, model: b.model, message: b.message, images: b.images, files: b.files })
  } catch (e) {
    if (!(e instanceof ApiError && e.id)) throw e
    id = e.id
    toast.error(e.message)
    putBack(id, b)
  }
  await fetchState()
  toTop(id, showCard, true)
}

/** The newest hold of each session: its number, and how to take its toast away. */
const newest = new Map<string, { hold: number; close: () => void }>()
let holds = 0

/**
 * Holds a reply for HOLD_MS, then sends it. Undo during the hold cancels the
 * send; until UNDO_MS after the send, undo stops the turn, or takes the reply out
 * back when the agent does not have it yet. Both put the text back and show the
 * card on top: in `showCard`, else on the Queue page (toTop). A reply that the
 * agent got during a turn stays: a stop would end the work from before it too.
 * The toast goes away sooner, after UNDO_TOAST_MS or when you close it; that
 * neither cancels the send nor ends the undo (Cmd+Z).
 */
export function holdReply(id: string, title: string, b: ReplyPayload, showCard?: (id: string) => boolean) {
  // A new reply ends the undo of the one before it: that turn is over.
  newest.get(id)?.close()
  const hold = ++holds
  const toastId = `queue-send-${hold}`
  const replaced = () => newest.get(id)?.hold !== hold
  const end = Date.now() + UNDO_TOAST_MS
  let sending: Promise<boolean> | null = null
  let sentAt = 0
  let undone = false

  const show = () => toast(title, {
    id: toastId,
    description: `${Math.max(0, Math.ceil((end - Date.now()) / 1000))} s`,
    icon: markRaw(SendHorizontal),
    duration: Number.POSITIVE_INFINITY,
    position: "bottom-left",
    // Without this, the next tick would bring a closed toast back.
    onDismiss: () => window.clearInterval(tick),
    action: { label: "Undo", onClick: () => void undo() },
  })
  const tick = window.setInterval(show, 1000)
  const closer = window.setTimeout(() => close(), UNDO_TOAST_MS)
  const close = () => {
    window.clearInterval(tick)
    window.clearTimeout(closer)
    toast.dismiss(toastId)
  }

  newest.set(id, { hold, close })

  async function undo() {
    if (undone || replaced() || (sentAt && Date.now() - sentAt > UNDO_MS)) return
    undone = true
    window.clearTimeout(timer)
    close()
    unsent.delete(id)
    if (sending) {
      if (!(await sending) || replaced()) return
      try {
        const log = await fetchSession(id)
        if (replaced()) return
        // The server can add attachment paths after the text, so compare the start.
        const queued = log.sessions.flatMap((s) => (s.queue ?? []).map((q) => ({ ...q, dispatch: s.meta.dispatch_id })))
          .filter((q) => q.message.startsWith(b.message.trimEnd())).at(-1)
        if (!queued && log.sessions.some((s) => gotDuring(s.items, b.message, sentAt))) throw new Error("The agent already has that message.")
        if (queued) await unqueue(queued.dispatch, queued.qid)
        else for (const s of log.sessions) if (s.running) await stopTurn(s.meta.dispatch_id)
      } catch (e) {
        // The reply is still with the agent or in its queue: a copy in the box could go out twice.
        toast.error((e as Error).message)
        return void fetchState()
      }
      await fetchState()
    }
    setHeld(id, null)
    putBack(id, b)
    toTop(id, showCard, true)
  }

  const timer = window.setTimeout(() => {
    unsent.delete(id)
    sentAt = Date.now()
    sending = sendToSession(id, b.agent, b.message, b.model, { images: b.images, files: b.files }).then(
      async () => {
        await fetchState()
        setHeld(id, null)
        return true
      },
      (e: Error) => {
        close()
        toast.error(e.message)
        setHeld(id, null)
        // Also after an undo during the send: that undo stops here, so the text comes back only from this.
        putBack(id, b)
        toTop(id, showCard, false)
        return false
      },
    )
  }, HOLD_MS)

  unsent.add(id)
  setHeld(id, b.message)
  show()
  remember(() => void undo())
}
