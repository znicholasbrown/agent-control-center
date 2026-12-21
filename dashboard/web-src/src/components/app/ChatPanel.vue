<script setup lang="ts">
// The chat page's right panel. Three tabs, Goal, Context, and Files, so the
// tab row never grows. Goal (ChatGoal.vue) shows the goal the goal list
// picked (?goal=), else the chat's goal; leaving the tab drops ?goal=. Opening a file shows it beside a list of the open files:
// - narrow panel: a column of file icons (each with its path in a tooltip,
//   a dot for unsaved edits), plus Context, Files, and Search files;
// - wide panel (WIDE px or more): the Context and Files column itself.
// Drag the left edge (or focus it and press Left or Right) to resize; the
// width is kept for every chat (lib/open-files.ts), and a double click
// resets it. The chat keeps at least CHAT_MIN px. Below 1024px the chat page
// shows the panel in a sheet (overlay): then it fills the sheet, never
// resizes, and leaves room for the sheet's close button.
import { computed, defineAsyncComponent, ref, watch } from "vue"
import { useWindowSize } from "@vueuse/core"
import { Files, ListChecks, ListTodo, Search } from "@lucide/vue"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import ChatContext from "./ChatContext.vue"
import ChatFiles from "./ChatFiles.vue"
import ChatGoal from "./ChatGoal.vue"
import FileIcon from "./files/FileIcon.vue"
import FileSearch from "./files/FileSearch.vue"
import { fileName, locate } from "@/lib/files"
import { PANEL_DEFAULT, PANEL_MIN, closeFile, isEdited, openFile, panelFiles, panelWidth, type OpenFile, type PanelTab } from "@/lib/open-files"
import { panelGoalId, router, withQuery } from "@/lib/ui"
import { confirm } from "@/lib/ui"
import type { ChatLog } from "@/lib/types"

const FileView = defineAsyncComponent(() => import("./FileView.vue"))
const WIDE = 760
const CHAT_MIN = 480

const props = defineProps<{ log: ChatLog; overlay?: boolean }>()
const emit = defineEmits<{ changed: []; error: [message: string] }>()
const chatId = computed(() => props.log.chat.chat_id)
const project = computed(() => props.log.chat.project)
const panel = computed(() => panelFiles(chatId.value))
const shown = computed(() => panel.value.files.find((f) => f.path === panel.value.active) ?? null)
const goalId = computed(() => panelGoalId.value ?? props.log.goals[0]?.goal ?? null)
watch(() => panel.value.tab, (t) => { if (t !== "goal" && panelGoalId.value) void router.replace(withQuery({ goal: null })) })

const { width: windowWidth } = useWindowSize()
const maxWidth = computed(() => Math.max(PANEL_MIN, windowWidth.value - CHAT_MIN))
const width = computed(() => Math.min(Math.max(panelWidth.value, PANEL_MIN), maxWidth.value))
const twoColumns = computed(() => !props.overlay && !!shown.value && width.value >= WIDE)
const setWidth = (w: number) => { panelWidth.value = Math.round(Math.min(Math.max(w, PANEL_MIN), maxWidth.value)) }

let drag: { x: number; w: number } | null = null
function startDrag(e: PointerEvent) {
  drag = { x: e.clientX, w: width.value }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
const onDrag = (e: PointerEvent) => { if (drag) setWidth(drag.w + drag.x - e.clientX) }
const endDrag = () => { drag = null }
function onHandleKey(e: KeyboardEvent) {
  const step = e.shiftKey ? 64 : 16
  if (e.key === "ArrowLeft") setWidth(width.value + step)
  else if (e.key === "ArrowRight") setWidth(width.value - step)
  else return
  e.preventDefault()
}

const open = (p: string) => openFile(chatId.value, p)
async function close(f: OpenFile) {
  if (isEdited(f)) {
    const r = await confirm({ title: "Close without saving?", paragraphs: [`Your edits to ${fileName(f.path)} are not saved.`], ok: "Close", danger: true })
    if (!r.ok) return
  }
  closeFile(chatId.value, f.path)
}
function showTab(tab: PanelTab) {
  panel.value.tab = tab
  panel.value.active = null
}
const searchOpen = ref(false)
function openFromSearch(p: string) {
  searchOpen.value = false
  open(p)
}
const railTip = (p: string) => {
  const w = locate(p, project.value)
  return w.worktree ? `${w.repo} / ${w.worktree} / ${w.rel}` : w.rel
}
const railButton = "relative inline-flex size-8 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
</script>

<template>
  <aside aria-label="Chat details" class="relative flex bg-background"
    :class="overlay ? 'h-full min-h-0 w-full' : 'shrink-0 border-l'" :style="overlay ? undefined : { width: `${width}px` }">
    <div v-if="!overlay" role="separator" aria-orientation="vertical" aria-label="Resize panel" tabindex="0"
      :aria-valuenow="width" :aria-valuemin="PANEL_MIN" :aria-valuemax="maxWidth"
      class="group absolute inset-y-0 -left-1.5 z-10 w-3 cursor-col-resize touch-none outline-none"
      @pointerdown="startDrag" @pointermove="onDrag" @pointerup="endDrag" @pointercancel="endDrag"
      @dblclick="setWidth(PANEL_DEFAULT)" @keydown="onHandleKey">
      <div class="mx-auto h-full w-0.5 transition-colors group-hover:bg-ring/60 group-focus-visible:bg-ring group-active:bg-ring" />
    </div>

    <Tabs v-if="!shown || twoColumns" v-model="panel.tab" class="flex min-h-0 min-w-0 flex-col gap-0"
      :class="twoColumns ? 'w-80 shrink-0 border-r' : 'flex-1'">
      <div class="flex h-12 shrink-0 items-center border-b px-3" :class="overlay && 'pr-12'">
        <TabsList>
          <TabsTrigger value="goal">Goal</TabsTrigger>
          <TabsTrigger value="context">Context</TabsTrigger>
          <TabsTrigger value="files">Files<span v-if="panel.files.length" class="text-xs text-muted-foreground tabular-nums">{{ panel.files.length }}</span></TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="goal" class="min-h-0 flex-1 overflow-y-auto">
        <ChatGoal :goal-id="goalId" :log="log" @changed="emit('changed')" @error="(m) => emit('error', m)" />
      </TabsContent>
      <TabsContent value="context" class="min-h-0 flex-1 overflow-y-auto">
        <ChatContext :log="log" @changed="emit('changed')" @error="(m) => emit('error', m)" />
      </TabsContent>
      <TabsContent value="files" class="min-h-0 flex-1 overflow-y-auto">
        <ChatFiles :log="log" :open="panel.files" :active="panel.active" @open="open" @close="close" />
      </TabsContent>
    </Tabs>

    <template v-if="shown">
      <nav v-if="!twoColumns" aria-label="Open files" class="flex w-11 shrink-0 flex-col items-center gap-1 border-r py-2">
        <Tooltip>
          <TooltipTrigger as-child>
            <button type="button" :class="railButton" aria-label="Goal" @click="showTab('goal')"><ListTodo class="size-4" aria-hidden="true" /></button>
          </TooltipTrigger>
          <TooltipContent side="left">Goal</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger as-child>
            <button type="button" :class="railButton" aria-label="Context" @click="showTab('context')"><ListChecks class="size-4" aria-hidden="true" /></button>
          </TooltipTrigger>
          <TooltipContent side="left">Context</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger as-child>
            <button type="button" :class="railButton" aria-label="Files" @click="showTab('files')"><Files class="size-4" aria-hidden="true" /></button>
          </TooltipTrigger>
          <TooltipContent side="left">Files</TooltipContent>
        </Tooltip>
        <Popover v-model:open="searchOpen">
          <Tooltip>
            <TooltipTrigger as-child>
              <PopoverTrigger as-child>
                <button type="button" :class="railButton" aria-label="Search files"><Search class="size-4" aria-hidden="true" /></button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent side="left">Search files</TooltipContent>
          </Tooltip>
          <PopoverContent side="left" align="start" class="flex max-h-[min(480px,70vh)] w-96 flex-col p-2">
            <FileSearch :chat="chatId" :project="project" :open="panel.files" :active="panel.active" autofocus @open="openFromSearch" />
          </PopoverContent>
        </Popover>
        <div class="my-1 h-px w-6 bg-border" aria-hidden="true" />
        <div class="flex min-h-0 flex-col items-center gap-1 overflow-y-auto">
          <Tooltip v-for="f in panel.files" :key="f.path">
            <TooltipTrigger as-child>
              <button type="button" :class="[railButton, f.path === panel.active && 'bg-muted text-foreground ring-1 ring-border']"
                :aria-label="fileName(f.path)" :aria-current="f.path === panel.active ? 'true' : undefined"
                @click="open(f.path)" @auxclick.prevent="(e: MouseEvent) => e.button === 1 && close(f)">
                <FileIcon :path="f.path" class="size-4" />
                <span v-if="isEdited(f)" class="absolute top-1 right-1 size-1.5 rounded-full bg-foreground/70" aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="left" class="font-mono">{{ railTip(f.path) }}{{ isEdited(f) ? " (edited)" : "" }}</TooltipContent>
          </Tooltip>
        </div>
      </nav>
      <FileView :key="shown.path" class="min-w-0 flex-1" :chat="chatId" :project="project" :file="shown" @close="close(shown)" />
    </template>
  </aside>
</template>
