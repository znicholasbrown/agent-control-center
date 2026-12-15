<script setup lang="ts">
// One chat (/chats/<id>): a header (the title, which you click to rename; the
// project; the Show filter by harness; the panel toggle), the conversation
// in a centered column, the message box under it, and the panel on the
// right. The page fills the window: the conversation scrolls, the box stays.
// The chat is fetched from /api/chat and fetched again when the snapshot
// shows new activity in it (its row in the chat list, or one of its session
// rows). A first message that failed on the New chat screen arrives in the
// history state (chatError) and shows under the box.
import { computed, nextTick, ref, watch } from "vue"
import { RouterLink } from "vue-router"
import { PanelRight } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import ChatComposer from "@/components/app/ChatComposer.vue"
import ChatPanel from "@/components/app/ChatPanel.vue"
import ChatThread from "@/components/app/ChatThread.vue"
import ProjectIcon from "@/components/app/ProjectIcon.vue"
import { AGENTS, agentLabel, logLoader } from "@/lib/chat"
import { fetchChat, renameChat, sendChat } from "@/lib/chats"
import { openFile } from "@/lib/open-files"
import { chats, projectName, projects, sessions } from "@/lib/store"
import { pageChatId, projectTo } from "@/lib/ui"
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
const reload = () => loader.load(id.value || null)

const summary = computed(() => chats.value.find((c) => c.id === id.value))
const rows = computed(() => sessions.value.filter((s) => s.dispatch?.chat_id === id.value))
const activity = computed(() => [
  summary.value ? `${summary.value.last_at}:${summary.value.state}:${summary.value.tasks.join(",")}:${summary.value.title}` : "",
  ...rows.value.map((r) => `${r.dispatch?.id}:${r.last_activity}:${r.dispatch?.running}`),
].join("|"))
watch(id, () => { loadError.value = null })
watch([id, activity], () => { void reload() }, { immediate: true })

const project = computed(() => {
  const slug = log.value?.chat.project ?? summary.value?.project
  return slug ? projects.value.find((p) => p.slug === slug) ?? { slug, name: slug, icon: null, color: null } : null
})
const title = computed(() => log.value?.chat.title ?? summary.value?.title ?? "Chat")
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

// The panel, open or closed, kept across visits.
const PANEL_KEY = "acc.chatPanelOpen"
const panelOpen = ref(localStorage.getItem(PANEL_KEY) !== "0")
watch(panelOpen, (v) => localStorage.setItem(PANEL_KEY, v ? "1" : "0"))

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

async function send(b: { agent: string; model?: string; message: string }) {
  const cid = id.value
  await sendChat(cid, b.agent, b.message, b.model)
  if (cid === id.value) await reload()
}
const onError = (m: string) => { error.value = m }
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
      <RouterLink v-if="project" :to="projectTo(project.slug)"
        class="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <ProjectIcon :project="project" />{{ projectName(project.slug) }}
      </RouterLink>
      <span class="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        <label for="chat-show">Show</label>
        <Select v-model="show">
          <SelectTrigger id="chat-show" size="sm" class="h-8 min-w-24 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All</SelectItem>
            <SelectItem v-for="a in harnesses" :key="a" :value="a">{{ agentLabel(a) }}</SelectItem>
          </SelectContent>
        </Select>
      </span>
      <Tooltip>
        <TooltipTrigger as-child>
          <Button variant="outline" size="icon-sm" :aria-label="panelOpen ? 'Hide panel' : 'Show panel'" @click="panelOpen = !panelOpen"><PanelRight /></Button>
        </TooltipTrigger>
        <TooltipContent>{{ panelOpen ? "Hide panel" : "Show panel" }}</TooltipContent>
      </Tooltip>
    </header>
    <div class="flex min-h-0 flex-1">
      <div class="flex min-w-0 flex-1 flex-col">
        <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto" @scroll.passive="onScroll">
          <div class="mx-auto w-full max-w-[780px] px-5 py-6">
            <p v-if="loadError && !log" class="text-sm text-destructive" role="alert">Could not load this chat: {{ loadError }}</p>
            <p v-else-if="!log" class="text-sm text-muted-foreground">Loading…</p>
            <ChatThread v-else :chat-id="id" :project="log.chat.project" :sessions="chatSessions" :events="log.chat.events" :show="show" :running-ids="runningIds"
              @changed="reload" @error="onError" @open-file="onOpenFile" />
          </div>
        </div>
        <div class="mx-auto w-full max-w-[780px] shrink-0 px-5 pb-5">
          <ChatComposer v-model:error="error" :sessions="chatSessions" :running-agents="runningAgents" :send="send" :disabled="!log" />
        </div>
      </div>
      <ChatPanel v-if="panelOpen && log" :log="log" @changed="reload" @error="onError" />
    </div>
  </div>
</template>
