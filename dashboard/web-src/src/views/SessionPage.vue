<script setup lang="ts">
// One session (/sessions/<id>): the tab bar (TabBar), the header (SessionHeader:
// the project and goal links; the glyph, the title, and the summary; a pencil
// after a rename, whose tooltip shows the automatic title; the Show filter by
// harness; Archive; More actions with the tab menu's items; the panel toggle), the conversation
// in a centered column, the message box under it, and the panel on the
// right. The page fills the window: the conversation scrolls, the box stays.
// The session is fetched from /api/session and fetched again when the snapshot
// shows new activity in it (its row in the session list, or one of its session
// rows). A first message that failed on the New session screen arrives in the
// history state (sendError) and shows under the box. Messages queued for a
// running turn show above the box. While the session's session runs in a
// terminal, a banner with the resume command and Take over here stands in for
// the box; otherwise the header can copy the resume command. Below 1024px the panel
// is a sheet over the page instead of a column, and starts closed.
import { computed, nextTick, ref, watch } from "vue"
import { useMediaQuery } from "@vueuse/core"
import { Ellipsis, ListEnd, Loader2, PanelRight, Paperclip, SendHorizontal, Terminal, X } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import ArchiveButton from "@/components/app/ArchiveButton.vue"
import ChatComposer from "@/components/app/ChatComposer.vue"
import SessionMenu, { type MenuSession } from "@/components/app/SessionMenu.vue"
import SessionPanel from "@/components/app/SessionPanel.vue"
import ChatThread from "@/components/app/ChatThread.vue"
import IconTip from "@/components/app/IconTip.vue"
import SessionHeader from "@/components/app/SessionHeader.vue"
import TabBar from "@/components/app/TabBar.vue"
import { AGENTS, agentLabel, sessionLogTitle, logLoader, splitAttachments, withRecordItems } from "@/lib/chat"
import { gotDuring, queueInstead, stopTurn, unqueue } from "@/lib/dispatch"
import { focusRename, renamingTab } from "@/lib/session-tabs"
import { fetchSession, sendToSession, takeOverSession, type Attachments } from "@/lib/session-api"
import { copy } from "@/lib/actions"
import { ACTION_ICON } from "@/lib/icons"
import { seeWhileOpen } from "@/lib/last-seen"
import { openFile, showTab } from "@/lib/open-files"
import { newestSummary } from "@/lib/queue"
import { sessions, fetchState, harnessSessions } from "@/lib/store"
import { pageSessionId, panelGoalId, router, sessionTo, withQuery } from "@/lib/ui"
import type { SessionLogs } from "@/lib/types"

const id = computed(() => pageSessionId.value ?? "")
const log = ref<SessionLogs | null>(null)
const loadError = ref<string | null>(null)
const loader = logLoader(async (cid: string) => {
  try {
    const l = await fetchSession(cid)
    if (cid === id.value) loadError.value = null
    return l
  } catch (e) {
    if (cid === id.value) loadError.value = (e as Error).message
    throw e
  }
}, (l) => { log.value = l })
const reload = () => loader.load(id.value || null)

const summary = computed(() => sessions.value.find((c) => c.id === id.value))
seeWhileOpen(id, computed(() => summary.value?.last_at))
const rows = computed(() => harnessSessions.value.filter((s) => s.chat_id === id.value))
const activity = computed(() => [
  summary.value ? `${summary.value.last_at}:${summary.value.state}:${summary.value.goals.join(",")}:${summary.value.title}` : "",
  ...rows.value.map((r) => `${r.id}:${r.last_activity}:${r.dispatch?.running}`),
].join("|"))
watch(id, () => { loadError.value = null })
// A link with a harness session's id (?session= in old links) goes to its session.
watch(() => (summary.value ? null : harnessSessions.value.find((r) => r.id === id.value)?.chat_id), (owner) => {
  if (owner && owner !== id.value) void router.replace(sessionTo(owner))
}, { immediate: true })
watch([id, activity], () => { void reload() }, { immediate: true })

const title = computed(() => (log.value ? sessionLogTitle(log.value.chat) : summary.value?.title ?? "Session"))
// A rename stops automatic titles. The pencil marks it; Use automatic title shows only when there is one to go back to.
const renamed = computed(() => (log.value?.chat.title_source ?? summary.value?.title_source) === "user")
const autoTitle = computed(() => (log.value ? log.value.chat.auto_title : summary.value?.auto_title) ?? null)
const renamedLabel = computed(() => (autoTitle.value ? `Renamed. Automatic title: ${autoTitle.value}` : "Renamed. No automatic title yet"))
// The header's session: the snapshot row, with the loaded session where there is
// no row. A row's goals win, so a detached goal leaves the header at once.
const headerSession = computed(() => ({
  id: id.value,
  project: log.value?.chat.project ?? summary.value?.project ?? null,
  title: title.value,
  goals: summary.value?.goals ?? log.value?.goals.map((a) => a.goal) ?? [],
  worktrees: summary.value?.worktrees ?? [],
  last_at: summary.value?.last_at ?? "",
  terminal: summary.value?.terminal ?? null,
  state: summary.value?.state,
}))
const headerSummary = computed(() => {
  const s = newestSummary(rows.value)
  return s?.needs_you ?? s?.doing ?? null
})
// The menu's session: the snapshot row, else (a session just made) the loaded session.
const menuSession = computed<MenuSession | null>(() => summary.value ?? (log.value
  ? { id: id.value, project: log.value.chat.project, goals: log.value.goals.map((a) => a.goal), title_source: renamed.value ? "user" : "auto", auto_title: autoTitle.value, archived: false }
  : null))
// Rename from More actions edits the title in the tab; the menu holds the focus until it closes.
function onMenuClosed(e: Event) {
  if (!renamingTab.value) return
  e.preventDefault()
  focusRename()
}
const logs = computed(() => withRecordItems(log.value?.sessions ?? [], rows.value))
const runningIds = computed(() => rows.value.filter((r) => r.dispatch?.running).map((r) => r.dispatch!.id))
const runningAgents = computed(() => logs.value
  .filter((x) => x.running || runningIds.value.includes(x.meta.dispatch_id))
  .map((x) => x.meta.agent))

// The Show filter: "all", or one harness present in the session.
const show = ref("all")
const harnesses = computed(() => {
  const present = new Set(logs.value.map((x) => x.meta.agent))
  return [...AGENTS.filter((a) => present.has(a)), ...[...present].filter((a) => !AGENTS.includes(a))]
})
watch(id, () => { show.value = "all" })
watch(harnesses, (h) => { if (show.value !== "all" && !h.includes(show.value)) show.value = "all" })

// The panel. At 1024px and up it is a column, open or closed as you left it
// (kept across visits). Below, it is a sheet over the page: it starts closed
// on every load and does not change the kept choice.
const PANEL_KEY = "acc.chatPanelOpen"
const wide = useMediaQuery("(min-width: 1024px)")
const columnOpen = ref(localStorage.getItem(PANEL_KEY) !== "0")
watch(columnOpen, (v) => localStorage.setItem(PANEL_KEY, v ? "1" : "0"))
const sheetOpen = ref(false)
watch(wide, () => { sheetOpen.value = false })
const panelOpen = computed({
  get: () => (wide.value ? columnOpen.value : sheetOpen.value),
  set: (v: boolean) => { if (wide.value) columnOpen.value = v; else sheetOpen.value = v },
})
// ?goal= (such as Open goal in the panel) opens the panel on its Goal
// tab. Hiding the panel drops ?goal=, so the same row opens it again.
watch([panelGoalId, id], ([g]) => {
  if (!g) return
  showTab(id.value, "goal")
  panelOpen.value = true
}, { immediate: true })
watch(panelOpen, (v) => { if (!v && panelGoalId.value) void router.replace(withQuery({ goal: null })) })

// The session's session runs in a terminal (T10c): the banner with the resume
// command and Take over here stands in for the message box, so the session does
// not send while the terminal holds the session. Take over stops the terminal's
// process (POST /api/session/takeover waits up to 10 s for it to exit); the button
// spins meanwhile (T10d). Once it exits, the banner stays hidden for that
// process even before the next snapshot says so.
const takenPid = ref<number | null>(null)
const terminal = computed(() => {
  const t = summary.value?.terminal
  return t && t.pid !== takenPid.value ? t : null
})
// A session that ran outside every project continues only in a terminal: the
// page has no folder of this center to run it in.
const outside = computed(() => !!log.value && !log.value.chat.project)
const terminalCommand = computed(() => terminal.value?.resume ?? summary.value?.resume ?? null)
const takeOverLabel = computed(() => (terminal.value
  ? `Stops ${terminal.value.agent} in the terminal (pid ${terminal.value.pid}), then continues the session here`
  : ""))
const takingOver = ref(false)
async function takeOver() {
  const t = terminal.value
  if (!t || takingOver.value) return
  takingOver.value = true
  error.value = null
  try {
    await takeOverSession(id.value)
    takenPid.value = t.pid
    await fetchState()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    takingOver.value = false
  }
}
watch(id, () => { takenPid.value = null })
// Back in the session (T10b): the header copies the command that continues the session in a terminal.
const resumeCommand = computed(() => (terminal.value || outside.value ? null : summary.value?.resume ?? null))

// The error under the message box: a failed send, Stop, notes switch, or attach.
const error = ref<string | null>(null)
watch(id, () => {
  const e = (window.history.state as { sendError?: unknown } | null)?.sendError
  error.value = typeof e === "string" ? e : null
  // Shown once: the state survives a reload, which would show the error again.
  if (e !== undefined) window.history.replaceState({ ...window.history.state, sendError: undefined }, "")
}, { immediate: true })

async function send(b: { agent: string; model?: string; message: string } & Attachments) {
  const cid = id.value
  await sendToSession(cid, b.agent, b.message, b.model, { images: b.images, files: b.files })
  if (cid === id.value) await reload()
}
// Stop (the message box's button, with an empty box): stops the harness's
// running turn. Stop drops the queued messages; their text goes back to the box.
async function stop(agent: string) {
  const s = logs.value.find((x) => x.meta.agent === agent && (x.running || runningIds.value.includes(x.meta.dispatch_id)))
  if (!s) return
  const queued = s.queue ?? []
  await stopTurn(s.meta.dispatch_id)
  await reload()
  // Not the ones that the agent got just before the stop.
  const items = logs.value.find((x) => x.meta.dispatch_id === s.meta.dispatch_id)?.items ?? []
  const dropped = queued.filter((q) => !gotDuring(items, q.message, Date.parse(q.at)))
  if (dropped.length) composer.value?.restore(dropped.map((q) => q.message))
}

// Files dropped anywhere on the session column go to the message box.
const dropping = ref(false)
let dragDepth = 0
function onDragEnter(e: DragEvent) {
  if (!composer.value?.canTake(e.dataTransfer)) return
  dragDepth++
  dropping.value = true
}
function onDragLeave() {
  dragDepth = Math.max(0, dragDepth - 1)
  if (!dragDepth) dropping.value = false
}
function onDragOver(e: DragEvent) {
  if (composer.value?.canTake(e.dataTransfer)) e.preventDefault()
}
function onDrop(e: DragEvent) {
  dragDepth = 0
  dropping.value = false
  if ((e as DragEvent & { accTaken?: boolean }).accTaken) return
  if (!e.dataTransfer || !composer.value?.canTake(e.dataTransfer)) return
  e.preventDefault()
  composer.value.attach(e.dataTransfer)
}
const onError = (m: string) => { error.value = m }

// A turn picked in the panel: scroll the conversation to it. The sheet closes
// first, and a harness filter that hides the turn goes back to All.
const thread = ref<InstanceType<typeof ChatThread> | null>(null)
async function onScrollTurn(turn: string) {
  sheetOpen.value = false
  atBottom = false
  if (await thread.value?.scrollToTurn(turn)) return
  show.value = "all"
  await nextTick()
  await thread.value?.scrollToTurn(turn)
}

// Messages that the agent does not have yet, oldest first. Claude gets one at
// its next step (now), unless you queue it instead; the others wait for the turn
// to end. Remove takes one out. Stop drops them all and hands their text back to
// the message box (restore).
const composer = ref<InstanceType<typeof ChatComposer> | null>(null)
/** The harness whose questions the message box shows. */
const asking = ref<string | null>(null)
const queued = computed(() => logs.value
  .flatMap((x) => (x.queue ?? []).map((q) => ({ ...q, harness: x.meta.agent, dispatchId: x.meta.dispatch_id,
    text: splitAttachments(q.message).text })))
  .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)))
const removeQueued = (q: { qid: string; dispatchId: string }) => changeQueued(unqueue, q)
const queueForNext = (q: { qid: string; dispatchId: string }) => changeQueued(queueInstead, q)
async function changeQueued(change: typeof unqueue, q: { qid: string; dispatchId: string }) {
  try {
    await change(q.dispatchId, q.qid)
  } catch (e) {
    error.value = (e as Error).message
  }
  await reload()
}
// A file chip: open the file in the panel, and the panel if it is hidden.
function onOpenFile(path: string) {
  openFile(id.value, path)
  panelOpen.value = true
}

// Keep the newest message in view when the conversation grows and you are at the bottom.
const scroller = ref<HTMLElement | null>(null)
let atBottom = true
const onScroll = () => {
  const el = scroller.value
  if (el) atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
}
watch(log, async (l, old) => {
  const first = !old || old.chat.chat_id !== l?.chat.chat_id
  if (!first && !atBottom) return
  await nextTick()
  const el = scroller.value
  if (el) el.scrollTop = el.scrollHeight
  atBottom = true
}, { flush: "post" })
</script>

<template>
  <div class="chat-page flex h-svh min-h-0 flex-col">
    <TabBar />
    <SessionHeader :session="headerSession" :summary="headerSummary" heading="h1">
      <template #mark>
        <IconTip v-if="renamed" :icon="ACTION_ICON.rename" :label="renamedLabel" class="shrink-0 text-muted-foreground" />
      </template>
      <template #actions>
        <Tooltip v-if="resumeCommand">
          <TooltipTrigger as-child>
            <Button variant="outline" size="icon-sm" aria-label="Copy resume command" @click="copy(resumeCommand)"><Terminal /></Button>
          </TooltipTrigger>
          <TooltipContent>Copy resume command</TooltipContent>
        </Tooltip>
        <span class="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <label for="session-show" class="max-sm:sr-only">Show</label>
          <Select v-model="show">
            <SelectTrigger id="session-show" variant="ghost" size="sm" class="min-w-20 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent position="popper" align="end">
              <SelectItem value="all">All</SelectItem>
              <SelectItem v-for="a in harnesses" :key="a" :value="a">{{ agentLabel(a) }}</SelectItem>
            </SelectContent>
          </Select>
        </span>
        <ArchiveButton v-if="summary" :id="id" :title="title" :archived="summary.archived" />
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger as-child>
              <DropdownMenuTrigger as-child>
                <Button variant="ghost" size="icon-sm" aria-label="More actions"><Ellipsis /></Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>More actions</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" class="min-w-52 p-1.5" @close-auto-focus="onMenuClosed">
            <SessionMenu v-if="menuSession" :session="menuSession" />
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip>
          <TooltipTrigger as-child>
            <Button variant="ghost" size="icon-sm" :aria-label="panelOpen ? 'Hide panel' : 'Show panel'" @click="panelOpen = !panelOpen"><PanelRight /></Button>
          </TooltipTrigger>
          <TooltipContent>{{ panelOpen ? "Hide panel" : "Show panel" }}</TooltipContent>
        </Tooltip>
      </template>
    </SessionHeader>
    <div class="flex min-h-0 flex-1">
      <div class="relative flex min-w-0 flex-1 flex-col" @dragenter="onDragEnter" @dragleave="onDragLeave" @dragover="onDragOver" @drop="onDrop">
        <div v-if="dropping" class="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-ring bg-background/80">
          <span class="flex items-center gap-2 text-sm font-medium"><Paperclip class="size-4" aria-hidden="true" />Attach files</span>
        </div>
        <!-- relative: absolute children (sr-only labels) then scroll with the conversation, instead of making the page taller. -->
        <div ref="scroller" class="relative min-h-0 flex-1 overflow-y-auto" @scroll.passive="onScroll">
          <div class="mx-auto w-full max-w-[780px] px-5 py-6">
            <p v-if="loadError && !log" class="text-sm text-destructive" role="alert">Could not load this session: {{ loadError }}</p>
            <p v-else-if="!log" class="text-sm text-muted-foreground">Loading…</p>
            <ChatThread v-else ref="thread" :chat-id="id" :project="log.chat.project ?? ''" :sessions="logs" :events="log.chat.events" :show="show" :running-ids="runningIds" :asking="asking" :send="send"
              @changed="reload" @error="onError" @open-file="onOpenFile" />
          </div>
        </div>
        <div class="mx-auto w-full max-w-[780px] shrink-0 px-5 pb-5">
          <ul v-if="queued.length" class="mb-2 flex flex-col gap-1.5" aria-label="Waiting messages">
            <li v-for="q in queued" :key="q.qid" class="flex items-start gap-2 rounded-lg border border-dashed bg-muted/40 py-1.5 pr-1.5 pl-3 text-sm">
              <component :is="q.now ? SendHorizontal : ListEnd" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <p class="text-xs font-medium text-muted-foreground">{{ q.now ? `${agentLabel(q.harness)} gets this at its next step` : `Queued for ${agentLabel(q.harness)}` }}</p>
                <p class="line-clamp-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{{ q.text }}</p>
              </div>
              <Tooltip v-if="q.now">
                <TooltipTrigger as-child>
                  <Button variant="outline" size="xs" @click="queueForNext(q)">Queue instead</Button>
                </TooltipTrigger>
                <TooltipContent>{{ agentLabel(q.harness) }} gets the message after this turn ends</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button variant="ghost" size="icon-xs" aria-label="Remove message" @click="removeQueued(q)"><X /></Button>
                </TooltipTrigger>
                <TooltipContent>Remove message</TooltipContent>
              </Tooltip>
            </li>
          </ul>
          <template v-if="terminal || (outside && terminalCommand)">
            <section :aria-label="terminal ? 'Running in a terminal' : 'Continue in a terminal'" class="flex items-center gap-2.5 rounded-[14px] border bg-muted/40 py-3 pr-3 pl-3.5 text-[13px]">
              <IconTip :icon="Terminal" :label="terminal ? 'Running in a terminal' : 'Continue in a terminal'" icon-class="size-4" class="shrink-0" />
              <Tooltip v-if="terminalCommand">
                <TooltipTrigger as-child>
                  <code tabindex="0" class="min-w-0 flex-1 truncate rounded-sm font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">{{ terminalCommand }}</code>
                </TooltipTrigger>
                <TooltipContent class="max-w-[min(42rem,90vw)] font-mono [overflow-wrap:anywhere]">{{ terminalCommand }}</TooltipContent>
              </Tooltip>
              <span v-else class="min-w-0 flex-1 truncate text-muted-foreground">This session runs in a terminal.</span>
              <Button v-if="terminalCommand" variant="outline" size="sm" class="shrink-0" @click="copy(terminalCommand)">Copy resume command</Button>
              <Tooltip v-if="terminal && !outside">
                <TooltipTrigger as-child>
                  <Button size="sm" class="shrink-0" :aria-busy="takingOver || undefined" @click="takeOver">
                    <Loader2 v-if="takingOver" class="animate-spin" aria-hidden="true" />Take over here
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{{ takeOverLabel }}</TooltipContent>
              </Tooltip>
            </section>
            <p v-if="error" class="mt-2 text-sm text-destructive" role="alert">{{ error }}</p>
          </template>
          <ChatComposer v-if="!outside" v-show="!terminal" ref="composer" v-model:error="error" v-model:asking="asking" :draft-key="id" :chat="id" :project="log?.chat.project ?? undefined" :sessions="logs" :running-agents="runningAgents"
            :send="send" :stop="stop" :disabled="!log || !!terminal" />
        </div>
      </div>
      <SessionPanel v-if="wide && columnOpen && log" :log="log" @changed="reload" @error="onError" @scroll-turn="onScrollTurn" />
    </div>
    <Sheet v-if="!wide" v-model:open="sheetOpen">
      <SheetContent side="right" class="gap-0 p-0 data-[side=right]:w-[min(480px,calc(100vw-3rem))] data-[side=right]:sm:max-w-none">
        <SheetTitle class="sr-only">Session details</SheetTitle>
        <SheetDescription class="sr-only">The session's goals, harnesses, and files</SheetDescription>
        <SessionPanel v-if="log" overlay :log="log" @changed="reload" @error="onError" @scroll-turn="onScrollTurn" />
      </SheetContent>
    </Sheet>
  </div>
</template>
