<script setup lang="ts">
// The session panel's body. The main column leads with what the session needs
// (the ask, or how long the current turn has run), then the recent messages
// as a conversation: yours on the right, the agent's on the left, rendered as
// Markdown and folded when long. The side column holds the facts, grouped:
// where it runs, when, how much, and how to resume it.
// The messages come from the context file the session hook saves for
// summaries (/api/session/context); without one, the prompts and the agent's
// last reply stand in.
// A dispatched session (one the page started without a terminal) shows the
// chat of its whole task instead (/api/dispatch/log?task=): every dispatch of
// the task, one per harness, merged in time order. A note on how it runs, then
// each turn (your message with its notes about other sessions folded, the tool
// steps folded, the reply with its harness, and an error line for a failed
// turn), a Show filter by harness, a working line with Stop for each session
// that runs a turn, and a reply box with a harness and model picker. A message
// to a harness without a session on the task starts one. The side column adds
// each session's tokens and its notes switch.
import { computed, ref, watch } from "vue"
import { Bell, Bot, ChevronDown, ChevronRight, ChevronUp, CircleX, Copy, FolderGit2, Hourglass, Info, MessageSquare, Play, Send, Square, Trash2 } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import IconTip from "./IconTip.vue"
import ProjectLink from "./ProjectLink.vue"
import RefBadge from "./RefBadge.vue"
import WorkTrack from "./WorkTrack.vue"
import WorkingRing from "./WorkingRing.vue"
import { END_REASON, SESSION, ago, plural, since, typed } from "@/lib/format"
import { elapsed, useSecondClock } from "@/lib/clock"
import { isWaiting, sessionNeeds, sessionTitle } from "@/lib/sessions"
import { SESSION_ICON } from "@/lib/icons"
import { renderMarkdown } from "@/lib/markdown"
import { getJSON, sessions, taskById, worktreeById } from "@/lib/store"
import { copy, removeSessions } from "@/lib/actions"
import { itemTo } from "@/lib/ui"
import {
  AGENTS, agentLabel, defaultAgent, fetchLog, fetchTaskLog, logLoader, modelSuggestions, sendMessage, sessionTokens, setIsolated,
  sendPlan, showTurns, startDispatch, stopTurn, taskChat,
} from "@/lib/dispatch"
import type { Session, TaskLog } from "@/lib/types"

const props = defineProps<{ session: Session }>()
const s = computed(() => props.session)
const waiting = computed(() => isWaiting(s.value))
const working = computed(() => s.value.state === "working")
const needs = computed(() => sessionNeeds(s.value))
const task = computed(() => [...taskById.value.values()].find((t) => t.task && t.sessions.includes(s.value.id)))
const wt = computed(() => (s.value.worktree_id ? worktreeById.value.get(s.value.worktree_id) : undefined))
const clock = useSecondClock()
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString() : "")

interface Msg { who: "user" | "agent"; text: string }
const messages = ref<Msg[] | null>(null)
const savedAt = ref<string | null>(null)
const open = ref(new Set<string>())
const LONG = 600

const dispatch = computed(() => s.value.dispatch ?? null)
// The chat a dispatched session shows: its task's ("task:p/t"), or, for a
// row without a task, its own dispatch's ("id:<dispatch id>").
const chatKey = computed(() => (!dispatch.value ? null : s.value.task ? `task:${s.value.task}` : `id:${dispatch.value.id}`))
const chat = ref<TaskLog | null>(null)
const fetchChat = async (key: string): Promise<TaskLog> =>
  key.startsWith("task:") ? fetchTaskLog(key.slice(5)) : { sessions: [await fetchLog(key.slice(3))] }
const logs = logLoader(fetchChat, (l) => { chat.value = l })
const chatSessions = computed(() => chat.value?.sessions ?? [])
// The task's other dispatched rows: a turn in any of them refetches the chat.
const taskActivity = computed(() => (dispatch.value && s.value.task
  ? sessions.value.filter((r) => r.task === s.value.task && r.dispatch).map((r) => `${r.dispatch?.id}:${r.last_activity}:${r.dispatch?.running}`).join(",")
  : ""))

// Refetch when the session changes, or when it (or its task) records something new.
watch(() => [s.value.id, s.value.last_activity, chatKey.value, dispatch.value?.running, taskActivity.value], async ([id, , key]) => {
  // A session without a dispatch passes null, which clears the chat log.
  const load = logs.load((key as string | null) ?? null)
  if (key) {
    messages.value = null
    savedAt.value = null
    await load
    return
  }
  try {
    const r = await getJSON<{ messages: Msg[]; at: string }>(`/api/session/context?id=${encodeURIComponent(id as string)}`)
    messages.value = r.messages
    savedAt.value = r.at
  } catch {
    messages.value = null
    savedAt.value = null
  }
}, { immediate: true })
watch(() => s.value.id, () => { open.value = new Set() })

// Text the agent CLI adds to a user turn is not what you typed: drop a
// skill's instructions, and strip pasted-content tags and image file paths.
function clean(m: Msg): Msg | null {
  if (m.who === "agent") return m
  if (/^Base directory for this skill:/.test(m.text)) return null
  const text = m.text.replace(/<\/?pasted_content[^>]*>/g, "").replace(/^\[Image: source: [^\]]*\]$/gm, "").replace(/\n{3,}/g, "\n\n").trim()
  return text ? { ...m, text } : null
}

// Without saved messages: the prompts and the last reply, in order.
const all = computed<Msg[]>(() => {
  if (messages.value?.length) return messages.value.map(clean).filter((m): m is Msg => !!m)
  const out: Msg[] = []
  const first = typed(s.value.first_prompt), last = typed(s.value.last_prompt)
  if (first) out.push({ who: "user", text: first })
  if (last && last !== first) out.push({ who: "user", text: last })
  if (s.value.last_message) out.push({ who: "agent", text: s.value.last_message })
  return out
})
// What the conversation lists: messages, and for a dispatched chat also its
// note, the folded tool steps, and how each turn ended.
// harness: the harness of a dispatched message, reply, or failed turn; note: the notes
// about other sessions that went with a dispatched message. key: stable while
// the chat grows (a dispatched entry's turn key and its part of the turn), so
// an open fold stays on its entry when a running turn above it gains items.
type Entry = { key: string } & (
  | { kind: "msg"; who: "user" | "agent"; text: string; harness?: string; note?: string | null }
  | { kind: "note" }
  | { kind: "steps"; tools: { name: string; summary: string }[] }
  | { kind: "failed"; error: string | null; harness: string }
  | { kind: "stopped" })
const NOTE = "This session runs without a terminal. Each message you send starts one turn."
const NOTE_TIP = "The agent runs in auto mode. If auto mode refuses an action, the agent ends its turn and asks you here. Your reply continues the session."
const turns = computed(() => taskChat(chatSessions.value))
// The Show filter: "all", or one harness present in the chat.
const show = ref("all")
const harnesses = computed(() => {
  const present = new Set(chatSessions.value.map((x) => x.meta.agent))
  return [...AGENTS.filter((a) => present.has(a)), ...[...present].filter((a) => !AGENTS.includes(a))]
})
watch(chatKey, () => { show.value = "all" })
watch(harnesses, (h) => { if (show.value !== "all" && !h.includes(show.value)) show.value = "all" })
const entries = computed<Entry[]>(() => {
  if (!dispatch.value) return all.value.map((m, i) => ({ key: `m:${i}`, kind: "msg" as const, ...m }))
  const out: Entry[] = [{ key: "note", kind: "note" }]
  for (const t of showTurns(turns.value, show.value)) {
    if (t.user) out.push({ key: `${t.key}:user`, kind: "msg", who: "user", text: t.user, harness: t.harness, note: t.note })
    if (t.tools.length) out.push({ key: `${t.key}:steps`, kind: "steps", tools: t.tools })
    if (t.agent.length) out.push({ key: `${t.key}:agent`, kind: "msg", who: "agent", text: t.agent.join("\n\n"), harness: t.harness })
    if (t.end === "stopped") out.push({ key: `${t.key}:end`, kind: "stopped" })
    else if (t.end && !t.end.ok) out.push({ key: `${t.key}:end`, kind: "failed", error: t.end.error, harness: t.harness })
  }
  return out
})

// The latest exchange first in view: the last few messages, the rest folded above.
// A dispatched chat shows every turn.
const RECENT = 4
const earlier = ref(false)
watch(() => s.value.id, () => { earlier.value = false })
const notesOpen = ref(new Set<string>())
watch(() => s.value.id, () => { notesOpen.value = new Set() })
// Entry indexes change with the filter, so it closes what was open.
watch(show, () => { open.value = new Set(); notesOpen.value = new Set() })
const toggleNotes = (i: string) => { const n = new Set(notesOpen.value); if (n.has(i)) n.delete(i); else n.add(i); notesOpen.value = n }
const hidden = computed(() => (dispatch.value ? 0 : Math.max(0, entries.value.length - RECENT)))
const shown = computed(() => (earlier.value ? entries.value : entries.value.slice(hidden.value)))
const toggle = (i: string) => { const n = new Set(open.value); if (n.has(i)) n.delete(i); else n.add(i); open.value = n }
const html = (t: string) => renderMarkdown(t).html

// The sessions that run a turn now, each with when its turn started. The row's
// own flag counts too: it can come before the refetched log.
const runningSessions = computed(() => chatSessions.value
  .filter((x) => x.running || (x.meta.dispatch_id === dispatch.value?.id && dispatch.value?.running))
  .map((x) => ({
    id: x.meta.dispatch_id,
    harness: x.meta.agent,
    since: [...x.items].reverse().find((i) => i.type === "user")?.at ?? null,
  })))
const running = computed(() => runningSessions.value.length > 0 || !!dispatch.value?.running)

// The picker: the harness (by default the one of the last turn) and the model
// of the next message. A message goes to the task's newest session of that
// harness; with none, it starts one.
const picked = ref<string | null>(null)
const model = ref("")
const agent = computed({
  get: () => picked.value ?? defaultAgent(turns.value),
  set: (a: string) => {
    // A model name belongs to one harness.
    if (a !== agent.value) model.value = ""
    picked.value = a
  },
})
const suggestions = computed(() => modelSuggestions(chatSessions.value, agent.value))
// logLoader sets the chat to null when the key changes and after a failed
// fetch, so a non-null chat is the current key's, loaded without an error.
const loaded = computed(() => chat.value !== null)
const plan = computed(() => sendPlan(chatSessions.value, agent.value, loaded.value))
const targetRunning = computed(() => plan.value.kind === "send" && runningSessions.value.some((x) => x.id === (plan.value as { id: string }).id))
// Send waits for the chat; a start needs the task.
const canSend = computed(() => plan.value.kind === "send" || (plan.value.kind === "start" && !!s.value.task))
const listId = computed(() => `models-${s.value.id}`)

const reply = ref("")
const sending = ref(false)
const chatError = ref<string | null>(null)
watch(() => s.value.id, () => { reply.value = ""; chatError.value = null })
watch(chatKey, () => { picked.value = null; model.value = "" })
async function send() {
  const text = reply.value
  const p = plan.value
  const task = s.value.task
  if (!dispatch.value || !text.trim() || targetRunning.value || sending.value || !canSend.value) return
  const m = model.value.trim() || undefined
  sending.value = true
  chatError.value = null
  try {
    if (p.kind === "send") await sendMessage(p.id, text, m)
    else if (p.kind === "start" && task) await startDispatch({ task, agent: agent.value, model: m, message: text })
    reply.value = ""
    // Reload the chat shown now: the panel can change during the send.
    await logs.load(chatKey.value)
  } catch (e) {
    chatError.value = (e as Error).message
  } finally {
    sending.value = false
  }
}
// Enter sends; Shift+Enter (or Enter while an input method composes) adds a line.
function onEnter(e: KeyboardEvent) {
  if (e.shiftKey || e.isComposing) return
  e.preventDefault()
  void send()
}
const stopping = ref(new Set<string>())
async function stop(did: string) {
  stopping.value = new Set(stopping.value).add(did)
  chatError.value = null
  try {
    await stopTurn(did)
    await logs.load(chatKey.value)
  } catch (e) {
    chatError.value = (e as Error).message
  } finally {
    const n = new Set(stopping.value)
    n.delete(did)
    stopping.value = n
  }
}

// Each session's notes switch: on means the session gets notes about the others.
const NOTES_TIP = "Each message to this session lists the turns that other sessions on this task ran or ended since its last message."
const isolating = ref(new Set<string>())
async function setNotes(did: string, on: boolean) {
  isolating.value = new Set(isolating.value).add(did)
  chatError.value = null
  try {
    await setIsolated(did, !on)
    await logs.load(chatKey.value)
  } catch (e) {
    chatError.value = (e as Error).message
  } finally {
    const n = new Set(isolating.value)
    n.delete(did)
    isolating.value = n
  }
}
const count = (n: number) => n.toLocaleString()
</script>

<template>
  <div class="@container px-6 pt-5 pb-10">
    <div class="grid gap-8 @3xl:grid-cols-[minmax(0,1fr)_17rem]">
      <div class="flex min-w-0 flex-col gap-6">
        <!-- What the session needs, or what it is doing now. A dispatched
             chat shows its running turn under the conversation instead. -->
        <template v-if="!(dispatch && running)">
        <section v-if="waiting" class="flex flex-col gap-3 rounded-lg border border-state-cleanup-foreground/30 bg-state-cleanup/5 p-5">
          <div class="flex items-start gap-3">
            <Bell class="mt-1 size-5 shrink-0 text-state-cleanup-foreground" aria-hidden="true" />
            <p class="text-lg leading-snug font-semibold">{{ needs ?? sessionTitle(s) }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-3 pl-8 text-xs text-muted-foreground">
            <IconTip :icon="Hourglass" :label="`Waiting for ${since(s.last_activity)}`" icon-class="size-3.5 text-state-cleanup-foreground">{{ ago(s.last_activity) }}</IconTip>
            <Button v-if="s.resume" size="sm" variant="outline" class="ml-auto" @click="copy(s.resume)"><Copy />Copy resume command</Button>
          </div>
        </section>
        <section v-else-if="working" class="relative flex flex-col gap-3 overflow-hidden rounded-lg border border-state-active-foreground/30 p-5">
          <span class="working-edge" aria-hidden="true" />
          <div class="flex items-center gap-3">
            <IconTip v-if="s.turn_started" :icon="WorkingRing" :label="`This turn has run for ${since(s.turn_started)}`" icon-class="size-5 mr-1.5"
              class="text-2xl font-semibold tabular-nums text-state-active-foreground">{{ elapsed(s.turn_started, clock) }}</IconTip>
            <IconTip v-else :icon="WorkingRing" :label="`Working, last update ${ago(s.last_activity)}`" icon-class="size-5 mr-1.5"
              class="text-sm font-semibold text-state-active-foreground">{{ ago(s.last_activity) }}</IconTip>
          </div>
          <p v-if="typed(s.last_prompt)" class="flex items-start gap-2 pl-8 leading-relaxed text-muted-foreground">
            <IconTip :icon="MessageSquare" label="Your last message" icon-class="size-3.5" class="mt-1 shrink-0" />
            <span class="line-clamp-3">{{ s.last_prompt }}</span>
          </p>
        </section>
        <section v-else class="flex items-center gap-3 rounded-lg border p-4 text-sm">
          <component :is="SESSION_ICON[s.state]" class="size-4 text-muted-foreground" aria-hidden="true" />
          <span class="font-medium">{{ SESSION[s.state].label }}</span>
          <span v-if="s.ended_at" class="text-muted-foreground">{{ ago(s.ended_at) }}<template v-if="END_REASON[s.end_reason ?? '']">, {{ END_REASON[s.end_reason ?? ''] }}</template></span>
          <span v-else class="text-muted-foreground">{{ ago(s.last_activity) }}</span>
        </section>
        </template>

        <!-- The recent conversation, or the dispatched chat. -->
        <section v-if="entries.length" aria-labelledby="session-messages-h" class="flex flex-col gap-3">
          <div class="flex items-center gap-2">
          <h3 id="session-messages-h" class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            {{ dispatch ? "Chat" : "Recent messages" }}
            <span v-if="savedAt" class="font-normal" :title="when(savedAt)">{{ ago(savedAt) }}</span>
          </h3>
            <span v-if="dispatch" class="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
              <label for="chat-show">Show</label>
              <Select v-model="show">
                <SelectTrigger id="chat-show" size="sm" class="h-7 min-w-24 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem v-for="a in harnesses" :key="a" :value="a">{{ agentLabel(a) }}</SelectItem>
                </SelectContent>
              </Select>
            </span>
          </div>
          <ol class="flex flex-col gap-3">
            <li v-if="hidden && !earlier">
              <button type="button" class="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                @click="earlier = true"><ChevronUp class="size-3.5" aria-hidden="true" />Show {{ plural(hidden, "earlier message") }}</button>
            </li>
            <template v-for="m in shown" :key="m.key">
            <li v-if="m.kind === 'note'" class="flex items-start gap-2 rounded-lg border border-dashed px-3.5 py-2.5 text-sm text-muted-foreground">
              <IconTip :icon="Info" :label="NOTE_TIP" icon-class="size-4" class="mt-0.5 shrink-0" />
              <span>{{ NOTE }}</span>
            </li>
            <li v-else-if="m.kind === 'steps'" class="pl-6.5">
              <button type="button" :aria-expanded="open.has(m.key)"
                class="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                @click="toggle(m.key)">
                <component :is="open.has(m.key) ? ChevronDown : ChevronRight" class="size-3.5" aria-hidden="true" />{{ plural(m.tools.length, "step") }}
              </button>
              <ul v-if="open.has(m.key)" class="mt-1.5 flex flex-col gap-0.5 border-l pl-3 font-mono text-xs text-muted-foreground">
                <li v-for="(t, k) in m.tools" :key="k" class="[overflow-wrap:anywhere]"><span class="text-foreground">{{ t.name }}</span> {{ t.summary }}</li>
              </ul>
            </li>
            <li v-else-if="m.kind === 'failed'" class="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3.5 text-sm">
              <p class="flex items-center gap-2 font-medium text-destructive"><CircleX class="size-4 shrink-0" aria-hidden="true" />The turn failed
                <span class="ml-auto text-xs font-medium text-muted-foreground">{{ agentLabel(m.harness) }}</span></p>
              <pre v-if="m.error" class="max-h-60 overflow-y-auto font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{{ m.error }}</pre>
            </li>
            <li v-else-if="m.kind === 'stopped'" class="flex items-center gap-2 pl-6.5 text-xs text-muted-foreground">
              <Square class="size-3.5" aria-hidden="true" />You stopped this turn
            </li>
            <li v-else class="flex gap-2.5" :class="m.who === 'user' && 'justify-end'">
              <IconTip v-if="m.who === 'agent'" :icon="Bot" label="Agent" icon-class="size-4" class="mt-2 shrink-0 self-start text-muted-foreground" />
              <div class="min-w-0" :class="m.who === 'user' ? 'max-w-[85%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2.5' : 'flex-1'">
                <p v-if="m.harness" class="mb-1 text-xs font-medium text-muted-foreground" :class="m.who === 'agent' && 'mt-1.5'">{{ agentLabel(m.harness) }}</p>
                <div v-if="m.who === 'agent'" class="prose-handoff text-sm [overflow-wrap:anywhere]" :class="m.text.length > LONG && !open.has(m.key) && 'line-clamp-[10]'" v-html="html(m.text)" />
                <p v-else class="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" :class="m.text.length > LONG && !open.has(m.key) && 'line-clamp-6'">{{ m.text }}</p>
                <button v-if="m.text.length > LONG" type="button" :aria-expanded="open.has(m.key)"
                  class="mt-1 inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  @click="toggle(m.key)">
                  <component :is="open.has(m.key) ? ChevronUp : ChevronDown" class="size-3.5" aria-hidden="true" />{{ open.has(m.key) ? "Show less" : "Show more" }}
                </button>
                <template v-if="m.note">
                  <button type="button" :aria-expanded="notesOpen.has(m.key)"
                    class="mt-1.5 flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    @click="toggleNotes(m.key)">
                    <component :is="notesOpen.has(m.key) ? ChevronDown : ChevronRight" class="size-3.5" aria-hidden="true" />Notes about other sessions
                  </button>
                  <pre v-if="notesOpen.has(m.key)" class="mt-1.5 border-l pl-3 font-mono text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{{ m.note }}</pre>
                </template>
              </div>
            </li>
            </template>
          </ol>
          <!-- A working line for each session that runs a turn, and the reply box. -->
          <template v-if="dispatch">
            <div v-for="r in runningSessions" :key="r.id" class="flex items-center gap-3 rounded-lg border border-state-active-foreground/30 px-3.5 py-2.5 text-sm">
              <WorkingRing class="size-4" />
              <!-- The live region holds only the labels: the timer changes every second. -->
              <span aria-live="polite" class="flex items-center gap-3">
                <span class="sr-only">{{ agentLabel(r.harness) }}: Working</span>
                <span class="font-medium text-state-active-foreground" aria-hidden="true">Working</span>
                <span class="text-xs font-medium text-muted-foreground" aria-hidden="true">{{ agentLabel(r.harness) }}</span>
              </span>
              <span v-if="r.since" class="tabular-nums text-muted-foreground" aria-hidden="true">{{ elapsed(r.since, clock) }}</span>
              <Button size="sm" variant="outline" class="ml-auto" :aria-label="`Stop the ${agentLabel(r.harness)} turn`" :disabled="stopping.has(r.id)" @click="stop(r.id)"><Square />Stop</Button>
            </div>
          </template>
          <form v-if="dispatch" class="flex flex-col gap-2" @submit.prevent="send">
            <Textarea v-model="reply" rows="2" aria-label="Your message" :disabled="sending" @keydown.enter="onEnter" />
            <div class="flex flex-wrap items-start gap-2">
              <p v-if="chatError" class="min-w-0 flex-1 text-sm text-destructive [overflow-wrap:anywhere]" role="alert">{{ chatError }}</p>
              <div class="ml-auto flex shrink-0 items-center gap-2">
                <Select v-model="agent" :disabled="sending">
                  <SelectTrigger size="sm" class="h-8 w-24" aria-label="Harness"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem v-for="a in AGENTS" :key="a" :value="a">{{ agentLabel(a) }}</SelectItem>
                  </SelectContent>
                </Select>
                <Input v-model="model" class="w-36" aria-label="Model" placeholder="Default model" spellcheck="false" autocomplete="off" :list="listId" :disabled="sending" />
                <datalist :id="listId">
                  <option v-for="m in suggestions" :key="m" :value="m" />
                </datalist>
                <Button type="submit" size="sm" :disabled="targetRunning || sending || !reply.trim() || !canSend"><Send />Send</Button>
              </div>
            </div>
          </form>
        </section>
      </div>

      <!-- The facts. -->
      <aside class="flex min-w-0 flex-col gap-5 text-sm">
        <dl class="flex flex-col gap-4">
          <div v-if="s.project || task || wt" class="flex flex-col gap-2">
            <dt class="text-xs font-medium text-muted-foreground">Where</dt>
            <dd v-if="s.project"><ProjectLink :slug="s.project" /></dd>
            <dd v-if="task" class="flex min-w-0 flex-col gap-0.5">
              <RefBadge size="sm" class="self-start" :to="itemTo('task', task.id)">{{ task.task }}</RefBadge>
            </dd>
            <dd v-if="wt" class="flex min-w-0 items-center gap-2">
              <FolderGit2 class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <RefBadge size="sm" class="min-w-0" :to="itemTo('worktree', wt.id)">{{ wt.repo }}/{{ wt.name }}</RefBadge>
            </dd>
            <dd v-if="wt"><WorkTrack :worktree="wt" /></dd>
          </div>
          <div v-if="!wt" class="flex flex-col gap-1">
            <dt class="text-xs font-medium text-muted-foreground">Folder</dt>
            <dd class="font-mono text-xs [overflow-wrap:anywhere] text-muted-foreground">{{ s.cwd }}</dd>
          </div>
          <div class="flex flex-col gap-2">
            <dt class="text-xs font-medium text-muted-foreground">When</dt>
            <dd class="flex items-center gap-2"><Play class="size-3.5 text-muted-foreground" aria-hidden="true" /><span :title="when(s.started_at)">Started {{ ago(s.started_at) }}</span></dd>
            <dd class="flex items-center gap-2"><Hourglass class="size-3.5 text-muted-foreground" aria-hidden="true" /><span :title="when(s.last_activity)">Last activity {{ ago(s.last_activity) }}</span></dd>
          </div>
          <div class="flex flex-col gap-2">
            <dt class="text-xs font-medium text-muted-foreground">How much</dt>
            <dd>{{ plural(s.turns || 0, "turn") }}<template v-if="s.compactions">, {{ plural(s.compactions, "compaction") }}</template></dd>
          </div>
          <!-- Each dispatched session of the task: its tokens and its notes switch. -->
          <template v-if="dispatch">
            <div v-for="x in chatSessions" :key="x.meta.dispatch_id" class="flex flex-col gap-1">
              <dt class="text-xs font-medium text-muted-foreground">{{ agentLabel(x.meta.agent) }} session</dt>
              <dd class="flex min-w-0"><RefBadge size="sm" class="min-w-0 max-w-full">{{ x.meta.dispatch_id }}</RefBadge></dd>
              <dd class="text-xs font-medium text-muted-foreground">Tokens</dd>
              <dd class="tabular-nums">{{ count(sessionTokens(x.items).input) }} input</dd>
              <dd class="tabular-nums">{{ count(sessionTokens(x.items).output) }} output</dd>
              <dd class="tabular-nums">{{ count(sessionTokens(x.items).cache_read) }} cache read</dd>
              <dd class="mt-1 flex items-center gap-2">
                <Switch :id="`notes-${x.meta.dispatch_id}`" :model-value="!x.meta.isolated" :disabled="isolating.has(x.meta.dispatch_id)"
                  @update:model-value="(v: boolean) => setNotes(x.meta.dispatch_id, v)" />
                <label :for="`notes-${x.meta.dispatch_id}`" class="text-xs">Notes about other sessions</label>
                <IconTip :icon="Info" :label="NOTES_TIP" icon-class="size-3.5 text-muted-foreground" />
              </dd>
            </div>
          </template>
          <div v-if="s.resume" class="flex flex-col gap-2">
            <dt class="text-xs font-medium text-muted-foreground">Resume</dt>
            <dd class="flex items-start gap-2">
              <code class="min-w-0 flex-1 rounded-md border bg-muted px-2 py-1.5 font-mono text-xs [overflow-wrap:anywhere]">{{ s.resume }}</code>
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button variant="outline" size="icon-sm" aria-label="Copy the resume command" @click="copy(s.resume)"><Copy /></Button>
                </TooltipTrigger>
                <TooltipContent>Copy the resume command</TooltipContent>
              </Tooltip>
            </dd>
            <dd class="flex items-center gap-2 text-xs text-muted-foreground">
              Session <RefBadge size="sm" class="min-w-0">{{ s.id }}</RefBadge>
            </dd>
          </div>
        </dl>
        <Button v-if="!working" variant="ghost" size="sm" class="self-start text-destructive hover:text-destructive" @click="removeSessions([s])"><Trash2 />Remove session</Button>
      </aside>
    </div>
  </div>
</template>
