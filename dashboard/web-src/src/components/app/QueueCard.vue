<script setup lang="ts">
// One session as the Queue's large card: the project and goal line, the title
// with the summary, the whole conversation, and the reply box.
// The card does not send: it emits `sent`, so the page can hold the reply.
import { computed, ref, watch } from "vue"
import { RouterLink } from "vue-router"
import { ExternalLink, LoaderCircle, Terminal } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import AnswerList from "./AnswerList.vue"
import ChatComposer from "./ChatComposer.vue"
import ChatThread from "./ChatThread.vue"
import IconTip from "./IconTip.vue"
import SessionHeader from "./SessionHeader.vue"
import { findSession, logLoader, recordItems, splitAttachments } from "@/lib/chat"
import { stopTurn } from "@/lib/dispatch"
import { openFile } from "@/lib/open-files"
import { newestSummary, stuckMinutes } from "@/lib/queue"
import { draftRevs, held, type ReplyPayload } from "@/lib/queue-actions"
import { openQuestions, readAnswers } from "@/lib/questions"
import { useStickToBottom } from "@/lib/stick-to-bottom"
import { fetchSession } from "@/lib/session-api"
import { harnessSessions, now } from "@/lib/store"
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
// The store's clock ticks every 30 s, so the alert comes on without a new snapshot.
// By dispatch id: only a session that works now and is stuck.
const stuck = computed(() => Object.fromEntries(Object.entries(props.session.working_item_at ?? {}).flatMap(([id, at]) => {
  const minutes = stuckMinutes({ state: props.session.state, last_item_at: at }, now.value)
  return minutes === null ? [] : [[id, minutes]]
})))

const logs = computed(() => (log.value?.sessions ?? []).map((x) => {
  const r = x.items.length || x.running ? undefined : findSession(rows.value, x.meta.dispatch_id)
  return r ? { ...x, items: recordItems(r) } : x
}))
const runningIds = computed(() => rows.value.filter((r) => r.dispatch?.running).map((r) => r.dispatch!.id))
const runningAgents = computed(() => logs.value
  .filter((x) => x.running || runningIds.value.includes(x.meta.dispatch_id))
  .map((x) => x.meta.agent))

// A session that ran outside every project continues only in a terminal, as on the session page.
const outside = computed(() => !!log.value && !log.value.chat.project)

// A sent reply shows here until the log has it. The log is loaded again then,
// and after an undo, because a waiting message is no activity of the session.
const heldText = computed(() => held.value.get(id) ?? null)
const sending = ref(heldText.value)
watch([heldText, () => draftRevs.value[id]], async ([text]) => {
  if (text === null) await reload()
  sending.value = heldText.value
})
const sendingText = computed(() => (sending.value === null ? "" : splitAttachments(sending.value).text))
/** The held reply as answers, when it answers the session's questions. */
const sendingAnswer = computed(() => {
  for (const x of logs.value) {
    const questions = openQuestions(x.items)
    const answers = readAnswers(sendingText.value, questions)
    if (answers) return { questions, answers }
  }
  return null
})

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

// The card opens on the newest message. It stays in view unless you scroll up to read; your own reply goes to it.
const scroller = ref<HTMLElement | null>(null)
const { onScroll, follow } = useStickToBottom(scroller)
watch([log, sending], ([, text], [old, before]) => void follow(!old || (text !== null && before === null)))

const root = ref<HTMLElement | null>(null)
const composer = ref<InstanceType<typeof ChatComposer> | null>(null)
/** The harness whose questions the reply box shows. */
const asking = ref<string | null>(null)
defineExpose({
  focusReply: () => root.value?.querySelector("textarea")?.focus(),
  /** Picks choice n (from 1) of the question in the reply box. False: there is none. */
  choose: (n: number): boolean => composer.value?.choose(n) ?? false,
  /** Goes to the next question, or sends the answer. False: the reply box shows no question. */
  submitAnswer: (): boolean => composer.value?.submitAnswer() ?? false,
})
</script>

<template>
  <section ref="root" :aria-label="session.title" class="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border bg-background shadow-md">
    <SessionHeader :session="session" :summary="summary" drawer @open-goal="(g) => emit('open-goal', g)">
      <template #actions>
        <Button as-child variant="outline" size="sm" class="shrink-0">
          <RouterLink :to="sessionTo(session.id)"><ExternalLink aria-hidden="true" />Open in Focus</RouterLink>
        </Button>
      </template>
    </SessionHeader>
    <div ref="scroller" class="relative flex min-h-0 flex-1 flex-col overflow-y-auto" @scroll.passive="onScroll">
      <div class="mt-auto flex flex-col gap-3 px-5 py-4">
        <p v-if="loadError && !log" class="text-sm text-destructive" role="alert">Could not load this session: {{ loadError }}</p>
        <p v-else-if="!log" class="text-sm text-muted-foreground">Loading…</p>
        <ChatThread v-else :chat-id="session.id" :project="log.chat.project ?? ''" :sessions="logs" :events="log.chat.events" show="all"
          :running-ids="runningIds" :stuck-minutes="stuck" :asking="asking" :send="send" @changed="reload" @error="(m) => (error = m)" @open-file="onOpenFile" />
        <div v-if="sending !== null" class="flex items-end justify-end gap-2">
          <IconTip :icon="LoaderCircle" label="Sending" icon-class="size-4 animate-spin" class="text-muted-foreground" />
          <AnswerList v-if="sendingAnswer" v-bind="sendingAnswer" class="max-w-[85%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2.5" />
          <p v-else class="max-w-[85%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{{ sendingText }}</p>
        </div>
      </div>
    </div>
    <div class="shrink-0 px-5 pb-4">
      <p v-if="session.terminal || outside" class="flex items-center gap-2 py-2 text-sm text-muted-foreground">
        <IconTip :icon="Terminal" :label="session.terminal ? 'Running in a terminal' : 'Continue in a terminal'" icon-class="size-4" />
      </p>
      <ChatComposer v-else ref="composer" :key="draftRevs[session.id] ?? 0" v-model:error="error" v-model:asking="asking" number-keys :draft-key="session.id" :chat="session.id"
        :project="log?.chat.project ?? undefined" :sessions="logs" :running-agents="runningAgents" :send="send" :stop="stop"
        :disabled="!log || sending !== null" />
    </div>
  </section>
</template>
