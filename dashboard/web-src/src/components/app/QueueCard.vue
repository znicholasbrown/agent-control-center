<script setup lang="ts">
// One session as the Queue's large card: the project and goal line, the title
// with the summary, the conversation (earlier turns folded), and the reply box.
// The card does not send: it emits `sent`, so the page can hold the reply.
import { computed, nextTick, ref, watch } from "vue"
import { RouterLink } from "vue-router"
import { ExternalLink, LoaderCircle, PanelRight, Terminal } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import ChatComposer from "./ChatComposer.vue"
import ChatThread from "./ChatThread.vue"
import IconTip from "./IconTip.vue"
import ProjectIcon from "./ProjectIcon.vue"
import StateGlyph from "./StateGlyph.vue"
import WorktreeShapes from "./WorktreeShapes.vue"
import { findSession, logLoader, recordItems, splitAttachments } from "@/lib/chat"
import { stopTurn } from "@/lib/dispatch"
import { glyphOf } from "@/lib/last-seen"
import { openFile } from "@/lib/open-files"
import { newestSummary, stuckMinutes } from "@/lib/queue"
import { draftRevs, held, type ReplyPayload } from "@/lib/queue-actions"
import { fetchSession } from "@/lib/session-api"
import { goalById, harnessSessions, now, projectName, projects } from "@/lib/store"
import { router, sessionTo } from "@/lib/ui"
import type { Session, SessionLogs } from "@/lib/types"

const props = defineProps<{ session: Session }>()
const emit = defineEmits<{ "open-goal": [goal: string]; sent: [text: string, reply: ReplyPayload] }>()

const id = props.session.id   // the page keys the card by the session
const log = ref<SessionLogs | null>(null)
const loadError = ref<string | null>(null)
const loader = logLoader(async (cid: string) => {
  try {
    const l = await fetchSession(cid)
    loadError.value = null
    return l
  } catch (e) {
    loadError.value = (e as Error).message
    throw e
  }
}, (l) => { log.value = l })
const reload = () => loader.load(id)

const rows = computed(() => harnessSessions.value.filter((s) => s.chat_id === id))
watch(() => [props.session.last_at, props.session.state, props.session.goals.join(","),
  ...rows.value.map((r) => `${r.id}:${r.last_activity}:${r.dispatch?.running}`)].join("|"), () => void reload(), { immediate: true })

// The newest summary of the session's harness sessions.
const summary = computed(() => {
  const s = newestSummary(rows.value)
  return s?.needs_you ?? s?.doing ?? null
})
const project = computed(() => {
  const slug = props.session.project
  return slug ? projects.value.find((p) => p.slug === slug) ?? { slug, name: slug, icon: null, color: null } : null
})
const goal = computed(() => props.session.goals[0] ?? null)
// The store's clock ticks every 30 s, so the alert comes on without a new snapshot.
// By dispatch id: only a session that works now and is stuck.
const stuck = computed(() => Object.fromEntries(Object.entries(props.session.working_item_at ?? {}).flatMap(([id, at]) => {
  const minutes = stuckMinutes({ state: props.session.state, last_item_at: at }, now.value)
  return minutes === null ? [] : [[id, minutes]]
})))
const goalTitle = computed(() => (goal.value ? goalById.value.get(goal.value)?.title || goal.value.split("/").slice(1).join("/") : null))

const logs = computed(() => (log.value?.sessions ?? []).map((x) => {
  const r = x.items.length || x.running ? undefined : findSession(rows.value, x.meta.dispatch_id)
  return r ? { ...x, items: recordItems(r) } : x
}))
const runningIds = computed(() => rows.value.filter((r) => r.dispatch?.running).map((r) => r.dispatch!.id))
const runningAgents = computed(() => logs.value
  .filter((x) => x.running || runningIds.value.includes(x.meta.dispatch_id))
  .map((x) => x.meta.agent))

const sending = computed(() => held.value.get(id) ?? null)
const sendingText = computed(() => (sending.value === null ? "" : splitAttachments(sending.value).text))

const error = ref<string | null>(null)
async function send(reply: ReplyPayload) {
  emit("sent", reply.message, reply)
}
async function stop(agent: string) {
  const s = logs.value.find((x) => x.meta.agent === agent && (x.running || runningIds.value.includes(x.meta.dispatch_id)))
  if (!s) return
  await stopTurn(s.meta.dispatch_id)
  await reload()
}
// The card has no file panel: a file opens in Focus.
function onOpenFile(path: string) {
  openFile(id, path)
  void router.push(sessionTo(id))
}

// The newest message stays in view.
const scroller = ref<HTMLElement | null>(null)
watch([log, sending], async () => {
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
})

const root = ref<HTMLElement | null>(null)
defineExpose({ focusReply: () => root.value?.querySelector("textarea")?.focus() })
</script>

<template>
  <section ref="root" :aria-label="session.title" class="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border bg-background shadow-md">
    <header class="flex h-12 shrink-0 items-center gap-3 border-b px-5 text-[13px]">
      <Tooltip v-if="project && goal">
        <TooltipTrigger as-child>
          <button type="button" class="flex min-w-0 items-center gap-2 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            @click="emit('open-goal', goal)">
            <ProjectIcon :project="project" />
            <span class="shrink-0 text-muted-foreground">{{ projectName(project.slug) }}</span>
            <span class="text-muted-foreground" aria-hidden="true">/</span>
            <span class="truncate">{{ goalTitle }}</span>
            <PanelRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent>Goal details</TooltipContent>
      </Tooltip>
      <span v-else-if="project" class="flex min-w-0 items-center gap-2">
        <ProjectIcon :project="project" />
        <span class="truncate text-muted-foreground">{{ projectName(project.slug) }}</span>
      </span>
      <Button as-child variant="outline" size="sm" class="ml-auto shrink-0">
        <RouterLink :to="sessionTo(session.id)"><ExternalLink aria-hidden="true" />Open in Focus</RouterLink>
      </Button>
    </header>
    <div class="shrink-0 border-b px-5 py-3">
      <div class="flex items-center gap-2.5">
        <StateGlyph :glyph="glyphOf(session)" />
        <h2 class="min-w-0 truncate text-[19px] font-semibold tracking-tight">{{ session.title }}</h2>
        <WorktreeShapes class="ml-auto" :ids="session.worktrees ?? []" :max="8" />
      </div>
      <p v-if="summary" class="mt-0.5 truncate pl-6 text-sm text-muted-foreground">{{ summary }}</p>
    </div>
    <div ref="scroller" class="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div class="mt-auto flex flex-col gap-3 px-5 py-4">
        <p v-if="loadError && !log" class="text-sm text-destructive" role="alert">Could not load this session: {{ loadError }}</p>
        <p v-else-if="!log" class="text-sm text-muted-foreground">Loading…</p>
        <ChatThread v-else fold-earlier :chat-id="session.id" :project="log.chat.project ?? ''" :sessions="logs" :events="log.chat.events" show="all"
          :running-ids="runningIds" :stuck-minutes="stuck" @changed="reload" @error="(m) => (error = m)" @open-file="onOpenFile" />
        <div v-if="sending !== null" class="flex items-end justify-end gap-2">
          <IconTip :icon="LoaderCircle" label="Sending" icon-class="size-4 animate-spin" class="text-muted-foreground" />
          <p class="max-w-[85%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{{ sendingText }}</p>
        </div>
      </div>
    </div>
    <div class="shrink-0 px-5 pb-4">
      <p v-if="session.terminal" class="flex items-center gap-2 py-2 text-sm text-muted-foreground">
        <IconTip :icon="Terminal" label="Running in a terminal" icon-class="size-4" />
      </p>
      <ChatComposer v-else :key="draftRevs[session.id] ?? 0" v-model:error="error" :draft-key="session.id" :chat="session.id"
        :project="log?.chat.project ?? undefined" :sessions="logs" :running-agents="runningAgents" :send="send" :stop="stop"
        :disabled="!log || sending !== null" />
    </div>
  </section>
</template>
