<script setup lang="ts">
// One chat (/chats/<id>): a header (the title, which you click to rename; a
// pencil after a rename, whose tooltip shows the automatic title; the
// project; the Show filter by harness; the panel toggle; More actions with
// Rename, Use automatic title, and Delete chat), the conversation
// in a centered column, the message box under it, and the panel on the
// right. The page fills the window: the conversation scrolls, the box stays.
// The chat is fetched from /api/chat and fetched again when the snapshot
// shows new activity in it (its row in the chat list, or one of its session
// rows). A first message that failed on the New chat screen arrives in the
// history state (chatError) and shows under the box. Messages queued for a
// running turn show above the box. Below 1024px the panel
// is a sheet over the page instead of a column, and starts closed.
import { computed, nextTick, ref, watch } from "vue"
import { RouterLink } from "vue-router"
import { useMediaQuery } from "@vueuse/core"
import { Ellipsis, ListEnd, PanelRight, Paperclip, X } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import ChatComposer from "@/components/app/ChatComposer.vue"
import ChatPanel from "@/components/app/ChatPanel.vue"
import ChatThread from "@/components/app/ChatThread.vue"
import IconTip from "@/components/app/IconTip.vue"
import ProjectIcon from "@/components/app/ProjectIcon.vue"
import StateGlyph from "@/components/app/StateGlyph.vue"
import { AGENTS, agentLabel, chatTitle, logLoader, splitAttachments } from "@/lib/chat"
import { stopTurn, unqueue } from "@/lib/dispatch"
import { deleteChat, fetchChat, renameChat, sendChat, revertToAutoTitle, type Attachments } from "@/lib/chats"
import { ACTION_ICON } from "@/lib/icons"
import { glyphOf, seeWhileOpen } from "@/lib/last-seen"
import { openFile } from "@/lib/open-files"
import { chats, projectName, projects, sessions } from "@/lib/store"
import { confirm, newChatTo, pageChatId, projectTo, router } from "@/lib/ui"
import type { ChatLog } from "@/lib/types"

const id = computed(() => pageChatId.value ?? "")
const log = ref<ChatLog | null>(null)
const loadError = ref<string | null>(null)
const loader = logLoader(async (cid: string) => {
  try {
    const l = await fetchChat(cid)
    if (cid === id.value) loadError.value = null
    return l
  } catch (e) {
    if (cid === id.value) loadError.value = (e as Error).message
    throw e
  }
}, (l) => { log.value = l })
// True from a delete's success until the route changes: the chat is gone,
// so a reload would fail and flash "Could not load this chat".
const deleting = ref(false)
const reload = () => (deleting.value ? Promise.resolve() : loader.load(id.value || null))

const summary = computed(() => chats.value.find((c) => c.id === id.value))
seeWhileOpen(id, computed(() => summary.value?.last_at))
const rows = computed(() => sessions.value.filter((s) => s.dispatch?.chat_id === id.value))
const activity = computed(() => [
  summary.value ? `${summary.value.last_at}:${summary.value.state}:${summary.value.goals.join(",")}:${summary.value.title}` : "",
  ...rows.value.map((r) => `${r.dispatch?.id}:${r.last_activity}:${r.dispatch?.running}`),
].join("|"))
watch(id, () => { loadError.value = null })
watch([id, activity], () => { void reload() }, { immediate: true })

const project = computed(() => {
  const slug = log.value?.chat.project ?? summary.value?.project
  return slug ? projects.value.find((p) => p.slug === slug) ?? { slug, name: slug, icon: null, color: null } : null
})
const title = computed(() => (log.value ? chatTitle(log.value.chat) : summary.value?.title ?? "Chat"))
// A rename stops automatic titles. The pencil marks it; Use automatic title shows only when there is one to go back to.
const renamed = computed(() => (log.value?.chat.title_source ?? summary.value?.title_source) === "user")
const autoTitle = computed(() => (log.value ? log.value.chat.auto_title : summary.value?.auto_title) ?? null)
const renamedLabel = computed(() => (autoTitle.value ? `Renamed. Automatic title: ${autoTitle.value}` : "Renamed. No automatic title yet"))
const chatSessions = computed(() => log.value?.sessions ?? [])
const runningIds = computed(() => rows.value.filter((r) => r.dispatch?.running).map((r) => r.dispatch!.id))
const runningAgents = computed(() => chatSessions.value
  .filter((x) => x.running || runningIds.value.includes(x.meta.dispatch_id))
  .map((x) => x.meta.agent))

// The Show filter: "all", or one harness present in the chat.
const show = ref("all")
const harnesses = computed(() => {
  const present = new Set(chatSessions.value.map((x) => x.meta.agent))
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

// The error under the message box: a failed send, Stop, notes switch, attach, or rename.
const error = ref<string | null>(null)
watch(id, () => {
  const e = (window.history.state as { chatError?: unknown } | null)?.chatError
  error.value = typeof e === "string" ? e : null
  // Shown once: the state survives a reload, which would show the error again.
  if (e !== undefined) window.history.replaceState({ ...window.history.state, chatError: undefined }, "")
}, { immediate: true })

// Rename in place: click the title, Enter saves, Escape cancels.
const editing = ref(false)
const draft = ref("")
const titleInput = ref<HTMLInputElement | null>(null)
async function startRename() {
  draft.value = title.value
  editing.value = true
  await nextTick()
  titleInput.value?.select()
}
async function saveRename() {
  if (!editing.value) return
  editing.value = false
  const t = draft.value.trim()
  if (!t || t === title.value) return
  try {
    await renameChat(id.value, t)
    await reload()
  } catch (e) {
    error.value = (e as Error).message
  }
}
watch(id, () => { editing.value = false })
async function revertTitle() {
  try {
    await revertToAutoTitle(id.value)
    await reload()
  } catch (e) {
    error.value = (e as Error).message
  }
}
// Rename from the menu: the menu holds the focus until it closes, so the
// title box takes it then, instead of the menu's button.
function onMenuClosed(e: Event) {
  if (!editing.value) return
  e.preventDefault()
  titleInput.value?.select()
}

// Delete asks first. A refusal (a turn runs in the chat) shows under the message box.
async function removeChat() {
  const r = await confirm({
    title: "Delete this chat?",
    paragraphs: ["This deletes the chat and its sessions' transcripts. Files and goals stay."],
    ok: "Delete",
    danger: true,
  })
  if (!r.ok) return
  deleting.value = true
  try {
    await deleteChat(id.value)
  } catch (e) {
    deleting.value = false
    error.value = (e as Error).message
    return
  }
  await router.push(newChatTo())
}

async function send(b: { agent: string; model?: string; message: string } & Attachments) {
  const cid = id.value
  await sendChat(cid, b.agent, b.message, b.model, { images: b.images, files: b.files })
  if (cid === id.value) await reload()
}
// Stop (the message box's button, with an empty box): stops the harness's
// running turn. Stop drops the queued messages; their text goes back to the box.
async function stop(agent: string) {
  const s = chatSessions.value.find((x) => x.meta.agent === agent && (x.running || runningIds.value.includes(x.meta.dispatch_id)))
  if (!s) return
  const queued = s.queue ?? []
  await stopTurn(s.meta.dispatch_id)
  if (queued.length) composer.value?.restore(queued.map((q) => q.message))
  await reload()
}

// Files dropped anywhere on the chat column go to the message box.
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

// Messages that wait for a running turn, oldest first. Remove takes one out
// before its turn starts; Stop drops them all and the thread hands their text
// back to the message box (restore).
const composer = ref<InstanceType<typeof ChatComposer> | null>(null)
const queued = computed(() => chatSessions.value
  .flatMap((x) => (x.queue ?? []).map((q) => ({ ...q, harness: x.meta.agent, dispatchId: x.meta.dispatch_id, text: splitAttachments(q.message).text })))
  .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)))
async function removeQueued(q: { qid: string; dispatchId: string }) {
  try {
    await unqueue(q.dispatchId, q.qid)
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
  <div class="flex h-svh min-h-0 flex-col">
    <header class="flex shrink-0 items-center gap-3 border-b px-5 py-3 md:px-6">
      <SidebarTrigger class="-ml-1" />
      <StateGlyph v-if="summary" :glyph="glyphOf(summary)" />
      <input v-if="editing" ref="titleInput" v-model="draft" aria-label="Chat title"
        class="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-lg font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring"
        @keydown.enter.prevent="saveRename" @keydown.escape.prevent="editing = false" @blur="saveRename" />
      <h1 v-else class="min-w-0 text-lg font-semibold tracking-tight">
        <Tooltip>
          <TooltipTrigger as-child>
            <button type="button" class="block max-w-full truncate rounded-md px-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              @click="startRename">{{ title }}</button>
          </TooltipTrigger>
          <TooltipContent>Rename</TooltipContent>
        </Tooltip>
      </h1>
      <IconTip v-if="renamed && !editing" :icon="ACTION_ICON.rename" :label="renamedLabel" class="shrink-0 text-muted-foreground" />
      <RouterLink v-if="project" :to="projectTo(project.slug)"
        class="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <ProjectIcon :project="project" />{{ projectName(project.slug) }}
      </RouterLink>
      <span class="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        <label for="chat-show">Show</label>
        <Select v-model="show">
          <SelectTrigger id="chat-show" variant="ghost" size="sm" class="min-w-20 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectItem value="all">All</SelectItem>
            <SelectItem v-for="a in harnesses" :key="a" :value="a">{{ agentLabel(a) }}</SelectItem>
          </SelectContent>
        </Select>
      </span>
      <Tooltip>
        <TooltipTrigger as-child>
          <Button variant="ghost" size="icon-sm" :aria-label="panelOpen ? 'Hide panel' : 'Show panel'" @click="panelOpen = !panelOpen"><PanelRight /></Button>
        </TooltipTrigger>
        <TooltipContent>{{ panelOpen ? "Hide panel" : "Show panel" }}</TooltipContent>
      </Tooltip>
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
          <DropdownMenuItem class="px-2.5 py-2" @select="startRename"><component :is="ACTION_ICON.rename" aria-hidden="true" />Rename</DropdownMenuItem>
          <DropdownMenuItem v-if="renamed && autoTitle" class="px-2.5 py-2" @select="revertTitle"><component :is="ACTION_ICON.autoTitle" aria-hidden="true" />Use automatic title</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" class="px-2.5 py-2" @select="removeChat"><component :is="ACTION_ICON.remove" aria-hidden="true" />Delete chat</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
    <div class="flex min-h-0 flex-1">
      <div class="relative flex min-w-0 flex-1 flex-col" @dragenter="onDragEnter" @dragleave="onDragLeave" @dragover="onDragOver" @drop="onDrop">
        <div v-if="dropping" class="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-ring bg-background/80">
          <span class="flex items-center gap-2 text-sm font-medium"><Paperclip class="size-4" aria-hidden="true" />Attach files</span>
        </div>
        <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto" @scroll.passive="onScroll">
          <div class="mx-auto w-full max-w-[780px] px-5 py-6">
            <p v-if="loadError && !log && !deleting" class="text-sm text-destructive" role="alert">Could not load this chat: {{ loadError }}</p>
            <p v-else-if="!log" class="text-sm text-muted-foreground">Loading…</p>
            <ChatThread v-else :chat-id="id" :project="log.chat.project" :sessions="chatSessions" :events="log.chat.events" :show="show" :running-ids="runningIds"
              @changed="reload" @error="onError" @open-file="onOpenFile" />
          </div>
        </div>
        <div class="mx-auto w-full max-w-[780px] shrink-0 px-5 pb-5">
          <ul v-if="queued.length" class="mb-2 flex flex-col gap-1.5" aria-label="Queued messages">
            <li v-for="q in queued" :key="q.qid" class="flex items-start gap-2 rounded-lg border border-dashed bg-muted/40 py-1.5 pr-1.5 pl-3 text-sm">
              <ListEnd class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <p class="text-xs font-medium text-muted-foreground">Queued for {{ agentLabel(q.harness) }}</p>
                <p class="line-clamp-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{{ q.text }}</p>
              </div>
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button variant="ghost" size="icon-xs" aria-label="Remove queued message" @click="removeQueued(q)"><X /></Button>
                </TooltipTrigger>
                <TooltipContent>Remove queued message</TooltipContent>
              </Tooltip>
            </li>
          </ul>
          <ChatComposer ref="composer" v-model:error="error" :draft-key="id" :chat="id" :project="log?.chat.project" :sessions="chatSessions" :running-agents="runningAgents"
            :send="send" :stop="stop" :disabled="!log" />
        </div>
      </div>
      <ChatPanel v-if="wide && panelOpen && log" :log="log" @changed="reload" @error="onError" />
    </div>
    <Sheet v-if="!wide" v-model:open="sheetOpen">
      <SheetContent side="right" class="gap-0 p-0 data-[side=right]:w-[min(480px,calc(100vw-3rem))] data-[side=right]:sm:max-w-none">
        <SheetTitle class="sr-only">Chat details</SheetTitle>
        <SheetDescription class="sr-only">The chat's goals, sessions, and files</SheetDescription>
        <ChatPanel v-if="log" overlay :log="log" @changed="reload" @error="onError" />
      </SheetContent>
    </Sheet>
  </div>
</template>
