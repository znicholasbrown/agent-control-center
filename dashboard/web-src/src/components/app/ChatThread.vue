<script setup lang="ts">
// A session's conversation: each turn (your message with a sent mark, the logo
// of the harness it went to, the model, and its notes about other sessions folded, the
// agent's work folded (its texts and tool calls before the reply, in order;
// while the turn runs, the latest tool call shows under the fold), the reply
// with its harness logo and model, and an error line for a failed turn), with a line for each goal that you or an agent attached or
// detached, all in time order. Then your messages that the agent does not have
// yet, with a dashed edge: you can remove one, or make it wait for the turn to
// end. Under them, a working line for each session
// that runs a turn (Stop is the message box's button). A message's attached
// files show as chips: a project file opens in the panel, an upload downloads. Under a turn that edited files, a chip for each
// file in the project; a click asks the page to open it (open-file). `show`
// filters the turns by harness ("all", or one harness); attach lines always show.
// A message's pasted images show as thumbnails under it; a click opens one in ImageViewer.
// A question with choices shows under the agent, unless the message box shows it
// (asking); your answer shows as what you picked (AnswerList).
// A message's date shows after its sender while you hover or focus the message.
// Links in agent text: a web link opens in a new tab; a file link (lib/markdown.ts
// fileLinks) asks the server which project file it names, then opens it (open-file).
import { computed, nextTick, ref, watch } from "vue"
import { ChevronDown, ChevronRight, Circle, CircleAlert, CircleX, Clock, FileText, KeyRound, Link2, ListEnd, SendHorizontal, Square, Terminal, Unlink, X } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Button } from "@/components/ui/button"
import AgentSignIn from "./AgentSignIn.vue"
import AnswerList from "./AnswerList.vue"
import BusyButton from "./BusyButton.vue"
import IconTip from "./IconTip.vue"
import HarnessMark from "./HarnessMark.vue"
import ImageViewer from "./ImageViewer.vue"
import WorkingRing from "./WorkingRing.vue"
import { agoDate, plural } from "@/lib/format"
import { elapsed, useSecondClock } from "@/lib/clock"
import { renderMarkdown } from "@/lib/markdown"
import { agentLabel, chatEntries, goalChat, modelLabel, signInKeys, type GoalTurn, type ModelChoice, projectPathOf, splitAttachments, turnParts, type SentFile, type SessionLog, waitingMessages, type WaitingMessage, type WorkItem } from "@/lib/chat"
import { queueInstead, unqueue } from "@/lib/dispatch"
import { answersByTurn, type Answer } from "@/lib/questions"
import { fetchModels, imageUrl, resolveSessionPath, uploadUrl, type Attachments } from "@/lib/session-api"
import FileIcon from "./files/FileIcon.vue"
import { centerPath, fileName } from "@/lib/files"
import { now } from "@/lib/store"
import type { ChatEvent, Question } from "@/lib/types"

const props = defineProps<{
  chatId: string
  /** The session's project: edited files outside it get no chip. */
  project: string
  sessions: SessionLog[]
  events: ChatEvent[]
  show: string
  /** Dispatch ids whose session row says a turn runs: the row can come before the refetched log. */
  runningIds: string[]
  /** By dispatch id, the minutes with no new log item of a stuck session (lib/queue.ts stuckMinutes): its working line turns red. */
  stuckMinutes?: Record<string, number>
  /** The harness whose open questions the message box shows: they do not show here too. */
  asking?: string | null
  /** Sends a message with that harness and model (Send again). */
  send: (b: { agent: string; model?: string; message: string } & Attachments) => Promise<void>
}>()
const emit = defineEmits<{ changed: []; error: [message: string]; "open-file": [path: string] }>()
const clock = useSecondClock()

// key: stable while the session grows (a turn's key and its part of the turn),
// so an open fold stays on its entry when a running turn above it gains items.
type Entry = { key: string } & (
  | { kind: "msg"; who: "user" | "agent"; at: string; text: string; harness: string; model: string | null; note?: string | null; images?: { n: number; name: string }[]; files?: SentFile[]; terminal?: boolean; answer?: { questions: Question[]; answers: Answer[] }; waiting?: WaitingMessage }
  | { kind: "question"; questions: Question[]; harness: string; underReply: boolean }
  | { kind: "event"; event: ChatEvent }
  | { kind: "work"; items: WorkItem[]; running: boolean }
  | { kind: "files"; paths: string[] }
  | { kind: "failed"; error: string | null; harness: string }
  // signIn: the newest turn of its harness, so it offers sign-in and Send again.
  | { kind: "auth"; error: string | null; turn: GoalTurn; signIn: boolean }
  | { kind: "stopped" })
const entries = computed<Entry[]>(() => {
  const out: Entry[] = []
  const offers = signInKeys(goalChat(props.sessions))
  const all = chatEntries(props.sessions, props.events)
  const turns = all.flatMap((e) => (e.kind === "turn" ? [e.turn] : []))
  const answers = answersByTurn(turns.map((t) => ({ ...t, text: splitAttachments(t.user).text })))
  // The questions in the message box are in the harness's newest turn.
  const inBox = props.asking ? turns.filter((t) => t.harness === props.asking).at(-1) : null
  for (const e of all) {
    if (e.kind === "event") {
      // Events are only appended, so the index is a stable key.
      out.push({ key: `ev:${props.events.indexOf(e.event)}`, kind: "event", event: e.event })
      continue
    }
    const t = e.turn
    if (props.show !== "all" && t.harness !== props.show) continue
    if (t.user) {
      // Attachments show as thumbnails and file chips, not as the file lines the agent got.
      const u = splitAttachments(t.user)
      out.push({ key: `${t.key}:user`, kind: "msg", who: "user", at: t.at, text: u.text, harness: t.harness, model: t.model, note: t.note, images: u.images, files: u.files, terminal: t.terminal, answer: answers.get(t.key) })
    }
    // The reply (the last text) stays open; the texts and tools before it fold.
    // A message you sent during the turn shows where the agent got it.
    const parts = turnParts(t.work)
    const { reply } = parts[parts.length - 1]
    for (const [n, part] of parts.entries()) {
      const k = n ? `-${n}` : ""
      if (part.work.length) out.push({ key: `${t.key}:steps${k}`, kind: "work", items: part.work, running: t.end === null && !part.next })
      if (part.reply !== null) out.push({ key: `${t.key}:agent${k}`, kind: "msg", who: "agent", at: part.next?.at ?? t.until, text: part.reply, harness: t.harness, model: t.model })
      if (part.next) {
        const u = splitAttachments(part.next.text)
        out.push({ key: `${t.key}:during${k}`, kind: "msg", who: "user", at: part.next.at, text: u.text, harness: t.harness, model: t.model, images: u.images, files: u.files })
      }
    }
    if (t.questions.length && t !== inBox) out.push({ key: `${t.key}:question`, kind: "question", questions: t.questions, harness: t.harness, underReply: reply !== null })
    const paths = [...new Set(t.edits.flatMap((p) => centerPath(p, t.cwd, props.project) ?? []))]
    if (paths.length) out.push({ key: `${t.key}:files`, kind: "files", paths })
    if (t.end === "stopped") out.push({ key: `${t.key}:end`, kind: "stopped" })
    else if (t.end?.error_kind === "auth") out.push({ key: `${t.key}:end`, kind: "auth", error: t.end.error, turn: t, signIn: offers.has(t.key) })
    else if (t.end && !t.end.ok) out.push({ key: `${t.key}:end`, kind: "failed", error: t.end.error, harness: t.harness })
  }
  for (const q of waitingMessages(props.sessions)) {
    if (props.show !== "all" && q.harness !== props.show) continue
    const u = splitAttachments(q.message)
    out.push({ key: `waiting:${q.qid}`, kind: "msg", who: "user", at: q.at, text: u.text, harness: q.harness, model: q.model, images: u.images, files: u.files, waiting: q })
  }
  return out
})
const who = (by: string) => (by === "user" ? "You" : agentLabel(by))
const fullDate = (at: string) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
const goalSlug = (goal: string) => goal.split("/").slice(1).join("/") || goal

const open = ref(new Set<string>())
const notesOpen = ref(new Set<string>())
watch(() => props.chatId, () => { open.value = new Set(); notesOpen.value = new Set() })
const flipped = (set: Set<string>, k: string) => { const n = new Set(set); if (n.has(k)) n.delete(k); else n.add(k); return n }
// The image the viewer shows, or null.
const viewed = ref<{ src: string; name: string } | null>(null)
const viewerOpen = computed({ get: () => !!viewed.value, set: (v: boolean) => { if (!v) viewed.value = null } })

// A turn's entries have keys that start with the turn's key; the other entries are events.
const turnOf = (key: string) => key.slice(0, key.lastIndexOf(":"))
const root = ref<HTMLElement | null>(null)
/** Scrolls to a turn (its key, lib/chat.ts GoalTurn). False: it does not show. */
async function scrollToTurn(id: string): Promise<boolean> {
  await nextTick()
  const el = root.value?.querySelector(`[data-turn="${CSS.escape(id)}"]`)
  el?.scrollIntoView({ block: "start" })
  return !!el
}
defineExpose({ scrollToTurn })

const html = (t: string) => renderMarkdown(t, { fileLinks: true }).html

// The model's name from the harness catalogs, else its id.
const catalogs = ref<Record<string, ModelChoice[]>>({})
void fetchModels().then((m) => { catalogs.value = m })
const modelName = (harness: string, model: string | null) => (model ? modelLabel(catalogs.value[harness] ?? [], model) : null)

// File links in rendered text (data-file): resolve the path, then open the file.
async function onLinkActivate(e: Event) {
  const a = (e.target as HTMLElement).closest<HTMLElement>("[data-file]")
  if (!a) return
  if (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ") return
  e.preventDefault()
  const p = a.dataset.file ?? ""
  try {
    const found = await resolveSessionPath(props.chatId, p)
    if (found) emit("open-file", found)
    else emit("error", `No file ${p} in this project`)
  } catch (err) {
    emit("error", (err as Error).message)
  }
}
// Send again: the message of the failed turn as the agent got it. Its attachment
// lines are part of the text, so no attachments go with it.
const resending = ref(false)
async function sendAgain(t: GoalTurn) {
  resending.value = true
  try {
    await props.send({ agent: t.harness, message: t.user, ...(t.picked ? { model: t.picked } : {}), images: [], files: [] })
  } catch (e) {
    emit("error", (e as Error).message)
  } finally {
    resending.value = false
  }
}

/** Removes a waiting message, or makes it wait for the turn to end. */
async function changeWaiting(change: typeof unqueue, q: WaitingMessage) {
  try {
    await change(q.dispatchId, q.qid)
  } catch (e) {
    emit("error", (e as Error).message)
  }
  emit("changed")
}

// The fold's label: what the agent did before its reply.
function workLabel(items: WorkItem[]): string {
  const tools = items.filter((w) => w.kind === "tool").length
  const notes = items.length - tools
  if (!tools) return plural(notes, "update")
  return notes ? `${plural(tools, "step")} and ${plural(notes, "update")}` : plural(tools, "step")
}
const lastTool = (items: WorkItem[]) => [...items].reverse().find((w): w is Extract<WorkItem, { kind: "tool" }> => w.kind === "tool")

// The sessions that run a turn now, each with when its turn started.
const running = computed(() => props.sessions
  .filter((x) => x.running || props.runningIds.includes(x.meta.dispatch_id))
  .map((x) => ({
    id: x.meta.dispatch_id,
    harness: x.meta.agent,
    since: [...x.items].reverse().find((i) => i.type === "user" && !i.during)?.at ?? null,
    stuck: props.stuckMinutes?.[x.meta.dispatch_id] ?? null,
  })))
</script>

<template>
  <div ref="root" class="flex flex-col gap-3" @click="onLinkActivate" @keydown="onLinkActivate">
    <ol class="flex flex-col gap-3">
      <template v-for="m in entries" :key="m.key">
        <li :data-turn="turnOf(m.key)" v-if="m.kind === 'event'" class="flex items-center justify-center gap-1.5 py-1 text-xs text-muted-foreground">
          <component :is="m.event.type === 'attach' ? Link2 : Unlink" class="size-3.5 shrink-0" aria-hidden="true" />
          <span class="min-w-0 truncate">{{ who(m.event.by) }} {{ m.event.type === "attach" ? "attached" : "detached" }} <span class="font-mono">{{ goalSlug(m.event.goal) }}</span></span>
        </li>
        <li :data-turn="turnOf(m.key)" v-else-if="m.kind === 'work'">
          <button type="button" :aria-expanded="open.has(m.key)"
            class="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            @click="open = flipped(open, m.key)">
            <component :is="open.has(m.key) ? ChevronDown : ChevronRight" class="size-3.5" aria-hidden="true" />{{ workLabel(m.items) }}
          </button>
          <p v-if="m.running && !open.has(m.key) && lastTool(m.items)" class="mt-1 truncate border-l pl-3 font-mono text-xs text-muted-foreground">
            <span class="text-foreground">{{ lastTool(m.items)!.name }}</span> {{ lastTool(m.items)!.summary }}
          </p>
          <ol v-if="open.has(m.key)" class="mt-1.5 flex flex-col gap-1.5 border-l pl-3 text-xs text-muted-foreground">
            <li v-for="(w, k) in m.items" :key="k" class="[overflow-wrap:anywhere]">
              <div v-if="w.kind === 'text'" class="prose-goal py-0.5 text-[15px] text-muted-foreground" v-html="html(w.text)" />
              <p v-else-if="w.kind === 'tool'" class="font-mono"><span class="text-foreground">{{ w.name }}</span> {{ w.summary }}</p>
            </li>
          </ol>
        </li>
        <li :data-turn="turnOf(m.key)" v-else-if="m.kind === 'files'">
          <ul aria-label="Edited files" class="flex flex-wrap gap-1.5">
            <li v-for="p in m.paths" :key="p">
              <Tooltip>
                <TooltipTrigger as-child>
                  <button type="button" class="inline-flex max-w-60 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[13px] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    @click="emit('open-file', p)"><FileText class="size-3 shrink-0" aria-hidden="true" /><span class="truncate">{{ fileName(p) }}</span></button>
                </TooltipTrigger>
                <TooltipContent>{{ p }}</TooltipContent>
              </Tooltip>
            </li>
          </ul>
        </li>
        <li :data-turn="turnOf(m.key)" v-else-if="m.kind === 'question'" class="flex gap-2.5">
          <!-- The reply above has the logo already; the space stays. -->
          <HarnessMark :agent="m.harness" class="mt-0.5 self-start" :class="m.underReply && 'invisible'" />
          <div class="flex min-w-0 flex-1 flex-col gap-3 text-sm">
            <div v-for="(q, k) in m.questions" :key="k" class="flex flex-col gap-1">
              <p class="font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">{{ q.question }}</p>
              <ul v-if="q.choices.length" class="flex flex-col gap-0.5 text-muted-foreground">
                <li v-for="c in q.choices" :key="c.label" class="flex items-start gap-2">
                  <component :is="q.multi ? Square : Circle" class="mt-1 size-3 shrink-0" aria-hidden="true" /><span class="min-w-0 [overflow-wrap:anywhere]">{{ c.label }}</span>
                </li>
              </ul>
            </div>
          </div>
        </li>
        <li :data-turn="turnOf(m.key)" v-else-if="m.kind === 'failed'" class="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3.5 text-sm">
          <p class="flex items-center gap-2 font-medium text-destructive"><CircleX class="size-4 shrink-0" aria-hidden="true" />The turn failed
            <span class="ml-auto text-xs font-medium text-muted-foreground">{{ agentLabel(m.harness) }}</span></p>
          <pre v-if="m.error" class="max-h-60 overflow-y-auto font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{{ m.error }}</pre>
        </li>
        <li :data-turn="turnOf(m.key)" v-else-if="m.kind === 'auth'" class="flex flex-col gap-3 rounded-lg border p-3.5 text-sm" :class="m.signIn ? 'bg-muted/40' : 'text-muted-foreground'">
          <p class="flex items-center gap-2 font-medium"><KeyRound class="size-4 shrink-0" aria-hidden="true" />{{ agentLabel(m.turn.harness) }} was not signed in
          </p>
          <p v-if="!m.signIn">The message was not answered.</p>
          <AgentSignIn v-if="m.signIn" :agent="m.turn.harness" :since="m.turn.at" v-slot="{ done }">
            <BusyButton :variant="done ? 'default' : 'outline'" size="sm" :busy="resending" @click="sendAgain(m.turn)">Send again</BusyButton>
          </AgentSignIn>
          <details v-if="m.error">
            <summary class="cursor-pointer text-xs text-muted-foreground">Show the error</summary>
            <pre class="mt-1 max-h-60 overflow-y-auto font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{{ m.error }}</pre>
          </details>
        </li>
        <li :data-turn="turnOf(m.key)" v-else-if="m.kind === 'stopped'" class="flex items-center gap-2 text-xs text-muted-foreground">
          <Square class="size-3.5" aria-hidden="true" />You stopped this turn
        </li>
        <li :data-turn="turnOf(m.key)" v-else class="group/msg flex gap-2.5" :class="m.who === 'user' && 'justify-end'">
          <HarnessMark v-if="m.who === 'agent'" :agent="m.harness" class="mt-0.5 self-start" />
          <div class="min-w-0" :class="m.who === 'user' ? ['max-w-[85%] rounded-2xl rounded-br-md px-3.5 py-2.5', m.waiting ? 'border border-dashed border-muted-foreground/50' : 'bg-muted'] : 'flex-1'">
            <p class="mb-1 flex items-center gap-1.5 text-[13px] text-muted-foreground">
              <template v-if="m.who === 'user'">
                <IconTip v-if="m.waiting" :icon="m.waiting.now ? Clock : ListEnd" icon-class="size-3" class="opacity-70"
                  :label="m.waiting.now ? `${agentLabel(m.harness)} gets this at its next step` : `Queued for ${agentLabel(m.harness)}`" />
                <IconTip v-else-if="m.terminal" :icon="Terminal" label="Sent in the terminal" icon-class="size-3" />
                <IconTip v-else :icon="SendHorizontal" :label="`Sent to ${agentLabel(m.harness)}`" icon-class="size-3" class="opacity-70" />
                <HarnessMark :agent="m.harness" icon-class="size-3" class="opacity-80" />
              </template>
              <span class="truncate">{{ m.waiting ? (m.waiting.now ? "Waiting" : "Queued") : modelName(m.harness, m.model) ?? agentLabel(m.harness) }}</span>
              <!-- It keeps its space while hidden, so nothing moves when it shows. -->
              <span v-if="m.at" class="flex shrink-0 items-center gap-1.5 opacity-0 transition-opacity duration-150 group-focus-within/msg:opacity-100 group-hover/msg:opacity-100">
                <span aria-hidden="true">·</span><time :datetime="m.at" :title="fullDate(m.at)">{{ agoDate(m.at, now) }}</time>
              </span>
              <span v-if="m.waiting" class="-my-1 -mr-2 ml-auto flex shrink-0 items-center">
                <Tooltip v-if="m.waiting.now">
                  <TooltipTrigger as-child>
                    <Button variant="ghost" size="icon-xs" aria-label="Queue instead" @click="changeWaiting(queueInstead, m.waiting)"><ListEnd /></Button>
                  </TooltipTrigger>
                  <TooltipContent>Queue instead: {{ agentLabel(m.harness) }} gets the message after this turn ends</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger as-child>
                    <Button variant="ghost" size="icon-xs" aria-label="Remove message" @click="changeWaiting(unqueue, m.waiting)"><X /></Button>
                  </TooltipTrigger>
                  <TooltipContent>Remove message</TooltipContent>
                </Tooltip>
              </span>
            </p>
            <div v-if="m.who === 'agent'" class="prose-goal text-sm [overflow-wrap:anywhere]" v-html="html(m.text)" />
            <AnswerList v-else-if="m.answer" v-bind="m.answer" />
            <p v-else class="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{{ m.text }}</p>
            <ul v-if="m.images?.length" class="mt-2 flex flex-wrap gap-2" aria-label="Pasted images">
              <li v-for="(i, k) in m.images" :key="k" class="relative">
                <button type="button" :aria-label="`View Image #${i.n}`" class="block size-16 cursor-zoom-in overflow-hidden rounded-md border bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  @click="viewed = { src: imageUrl(i.name), name: `Image #${i.n}` }">
                  <img :src="imageUrl(i.name)" :alt="`Image #${i.n}`" class="size-full object-cover" loading="lazy" />
                </button>
                <span class="pointer-events-none absolute bottom-0.5 left-0.5 rounded bg-background/85 px-1 font-mono text-[12px] leading-4">#{{ i.n }}</span>
              </li>
            </ul>
            <ul v-if="m.files?.length" class="mt-2 flex flex-wrap gap-2" aria-label="Attached files">
              <li v-for="(f, k) in m.files" :key="k">
                <component :is="f.upload ? 'a' : 'button'" v-bind="f.upload ? { href: uploadUrl(f.upload), download: fileName(f.path) } : { type: 'button' }"
                  :title="f.path" :disabled="!f.upload && !projectPathOf(f.path, project)"
                  class="flex h-9 max-w-60 items-center gap-2 rounded-md border bg-background px-2 text-left text-xs outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
                  @click="!f.upload && projectPathOf(f.path, project) && emit('open-file', projectPathOf(f.path, project)!)">
                  <FileIcon :path="f.path" class="size-3.5 shrink-0 text-muted-foreground" />
                  <span class="truncate font-medium">{{ fileName(f.path) }}</span>
                  <span class="shrink-0 font-mono text-[12px] text-muted-foreground">#{{ f.n }}</span>
                </component>
              </li>
            </ul>
            <template v-if="m.note">
              <button type="button" :aria-expanded="notesOpen.has(m.key)"
                class="mt-1.5 flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                @click="notesOpen = flipped(notesOpen, m.key)">
                <component :is="notesOpen.has(m.key) ? ChevronDown : ChevronRight" class="size-3.5" aria-hidden="true" />Notes about other sessions
              </button>
              <pre v-if="notesOpen.has(m.key)" class="mt-1.5 border-l pl-3 font-mono text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{{ m.note }}</pre>
            </template>
          </div>
        </li>
      </template>
    </ol>
    <ImageViewer v-if="viewed" v-model:open="viewerOpen" :src="viewed.src" :name="viewed.name" />
    <!-- A working line for each session that runs a turn. -->
    <!-- Stuck (no new log item for 10 min or more): the line turns red with the alert icon. -->
    <div v-for="r in running" :key="r.id" class="flex items-center gap-3 rounded-lg border px-3.5 py-2.5 text-sm"
      :class="r.stuck != null ? 'border-destructive/40' : 'border-state-active-foreground/30'">
      <IconTip v-if="r.stuck != null" :icon="CircleAlert" :label="`No update for ${r.stuck} min`" icon-class="size-4" class="text-destructive" />
      <WorkingRing v-else class="size-4" />
      <!-- The live region holds only the labels: the timer changes every second. -->
      <span aria-live="polite" class="flex items-center gap-3">
        <span class="sr-only">{{ agentLabel(r.harness) }}: Working</span>
        <span class="font-medium" :class="r.stuck != null ? 'text-destructive' : 'text-state-active-foreground'" aria-hidden="true">Working</span>
      </span>
      <HarnessMark :agent="r.harness" icon-class="size-3.5" />
      <span v-if="r.since" class="tabular-nums" :class="r.stuck != null ? 'text-destructive' : 'text-muted-foreground'" aria-hidden="true">{{ elapsed(r.since, clock) }}</span>
    </div>
  </div>
</template>
