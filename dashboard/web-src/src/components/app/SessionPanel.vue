<script setup lang="ts">
// The session page's right panel: an icon rail on the right edge that always
// shows, and a content column beside it. The rail has Goal, Context, and
// Files (which has the file search), then one icon per open file (its path in
// a tooltip, a dot for unsaved edits; a middle click closes it). The content
// column shows Goal, Context, Files, or one open file, each under a header row
// of the same height. Goal (SessionGoal.vue) shows the goal the goal list picked
// (?goal=), else the session's goal; leaving the tab drops ?goal=. A click on the
// rail item that already shows closes the column; any other rail item opens
// it (v-model:open). The column's height is the page's: each view scrolls
// inside it.
// Drag the column's left edge (or focus it and press Left or Right) to
// resize; the width is kept for every session (lib/open-files.ts), and a double
// click resets it. The session keeps at least CHAT_MIN px. Below 1024px the session
// page shows the panel in a sheet (overlay): then the column always shows,
// fills the sheet, never resizes, and leaves room for the sheet's close button.
import { computed, defineAsyncComponent, watch, type Component } from "vue"
import { useWindowSize } from "@vueuse/core"
import { Files, ListChecks, ListTodo } from "@lucide/vue"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import SessionContext from "./SessionContext.vue"
import SessionFiles from "./SessionFiles.vue"
import SessionGoal from "./SessionGoal.vue"
import FileIcon from "./files/FileIcon.vue"
import { fileName, locate } from "@/lib/files"
import { PANEL_DEFAULT, PANEL_MIN, closeFile, isEdited, openFile, panelFiles, panelWidth, type OpenFile, type PanelTab } from "@/lib/open-files"
import { panelGoalId, router, withQuery } from "@/lib/ui"
import { confirm } from "@/lib/ui"
import type { SessionLogs } from "@/lib/types"

const FileView = defineAsyncComponent(() => import("./FileView.vue"))
const CHAT_MIN = 480

const props = defineProps<{ log: SessionLogs; overlay?: boolean }>()
const emit = defineEmits<{ changed: []; error: [message: string] }>()
/** The content column shows. The sheet (overlay) always shows it. */
const open = defineModel<boolean>("open", { default: true })
const chatId = computed(() => props.log.chat.chat_id)
/** Empty for a session outside every project: it has no files to show. */
const project = computed(() => props.log.chat.project ?? "")
const panel = computed(() => panelFiles(chatId.value))
const shown = computed(() => panel.value.files.find((f) => f.path === panel.value.active) ?? null)
const showing = computed(() => props.overlay || open.value)
const goalId = computed(() => panelGoalId.value ?? props.log.goals[0]?.goal ?? null)
watch(() => panel.value.tab, (t) => { if (t !== "goal" && panelGoalId.value) void router.replace(withQuery({ goal: null })) })

const { width: windowWidth } = useWindowSize()
const maxWidth = computed(() => Math.max(PANEL_MIN, windowWidth.value - CHAT_MIN))
const width = computed(() => Math.min(Math.max(panelWidth.value, PANEL_MIN), maxWidth.value))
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

async function close(f: OpenFile) {
  if (isEdited(f)) {
    const r = await confirm({ title: "Close without saving?", paragraphs: [`Your edits to ${fileName(f.path)} are not saved.`], ok: "Close", danger: true })
    if (!r.ok) return
  }
  closeFile(chatId.value, f.path)
}

// What the column shows: a view, or an open file.
const current = (tab: PanelTab) => !shown.value && panel.value.tab === tab
/** A rail click: shows the item, or closes the column when it already shows it. */
function pick(isCurrent: boolean, show: () => void) {
  if (showing.value && isCurrent && !props.overlay) open.value = false
  else {
    show()
    open.value = true
  }
}
const showTab = (tab: PanelTab) => pick(current(tab), () => {
  panel.value.tab = tab
  panel.value.active = null
})
const showFile = (p: string) => pick(panel.value.active === p, () => openFile(chatId.value, p))

const railTip = (p: string) => {
  const w = locate(p, project.value)
  return w.worktree ? `${w.repo} / ${w.worktree} / ${w.rel}` : w.rel
}
const VIEWS: { tab: PanelTab; label: string; icon: Component }[] = [
  { tab: "goal", label: "Goal", icon: ListTodo },
  { tab: "context", label: "Context", icon: ListChecks },
  { tab: "files", label: "Files", icon: Files },
]
const TAB_LABEL: Record<PanelTab, string> = { goal: "Goal", context: "Context", files: "Files" }
const railButton = "relative inline-flex size-8 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
const railCurrent = "bg-muted text-foreground ring-1 ring-border"
</script>

<template>
  <aside aria-label="Session details" class="relative flex min-h-0 overflow-hidden bg-background"
    :class="overlay ? 'h-full w-full' : 'shrink-0 border-l'">
    <div v-if="showing" class="relative flex min-h-0 min-w-0 flex-col" :class="overlay ? 'flex-1' : 'shrink-0 border-r'"
      :style="overlay ? undefined : { width: `${width}px` }">
      <div v-if="!overlay" role="separator" aria-orientation="vertical" aria-label="Resize panel" tabindex="0"
        :aria-valuenow="width" :aria-valuemin="PANEL_MIN" :aria-valuemax="maxWidth"
        class="group absolute inset-y-0 -left-1.5 z-10 w-3 cursor-col-resize touch-none outline-none"
        @pointerdown="startDrag" @pointermove="onDrag" @pointerup="endDrag" @pointercancel="endDrag"
        @dblclick="setWidth(PANEL_DEFAULT)" @keydown="onHandleKey">
        <div class="mx-auto h-full w-0.5 transition-colors group-hover:bg-ring/60 group-focus-visible:bg-ring group-active:bg-ring" />
      </div>
      <FileView v-if="shown" :key="shown.path" class="min-h-0 flex-1" :chat="chatId" :project="project" :file="shown" @close="close(shown)" />
      <template v-else>
        <div class="flex h-12 shrink-0 items-center gap-2 border-b px-4" :class="overlay && 'pr-12'">
          <h2 class="text-sm font-medium">{{ TAB_LABEL[panel.tab] }}</h2>
          <span v-if="panel.tab === 'files' && panel.files.length" class="text-xs text-muted-foreground tabular-nums">{{ panel.files.length }} open</span>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto">
          <SessionGoal v-if="panel.tab === 'goal'" :goal-id="goalId" :log="log" @changed="emit('changed')" @error="(m) => emit('error', m)" />
          <SessionContext v-else-if="panel.tab === 'context'" :log="log" @changed="emit('changed')" @error="(m) => emit('error', m)" />
          <SessionFiles v-else :log="log" :open="panel.files" :active="panel.active" @open="(p) => openFile(chatId, p)" @close="close" />
        </div>
      </template>
    </div>

    <nav aria-label="Session panel" class="flex w-11 shrink-0 flex-col items-center gap-1 py-2" :class="overlay && 'order-first border-r'">
      <Tooltip v-for="v in VIEWS" :key="v.tab">
        <TooltipTrigger as-child>
          <button type="button" :class="[railButton, showing && current(v.tab) && railCurrent]" :aria-label="v.label"
            :aria-current="showing && current(v.tab) ? 'true' : undefined" @click="showTab(v.tab)">
            <component :is="v.icon" class="size-4" aria-hidden="true" />
            <span v-if="v.tab === 'files' && panel.files.length" class="absolute -top-0.5 -right-0.5 min-w-3.5 rounded-full bg-muted px-0.5 text-center text-[11px] leading-3.5 tabular-nums text-muted-foreground ring-1 ring-border" aria-hidden="true">{{ panel.files.length }}</span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="left">{{ v.label }}</TooltipContent>
      </Tooltip>
      <template v-if="panel.files.length">
        <div class="my-1 h-px w-6 bg-border" aria-hidden="true" />
        <div class="flex min-h-0 flex-col items-center gap-1 overflow-y-auto">
          <Tooltip v-for="f in panel.files" :key="f.path">
            <TooltipTrigger as-child>
              <button type="button" :class="[railButton, showing && f.path === panel.active && railCurrent]"
                :aria-label="fileName(f.path)" :aria-current="showing && f.path === panel.active ? 'true' : undefined"
                @click="showFile(f.path)" @auxclick.prevent="(e: MouseEvent) => e.button === 1 && close(f)">
                <FileIcon :path="f.path" class="size-4" />
                <span v-if="isEdited(f)" class="absolute top-1 right-1 size-1.5 rounded-full bg-foreground/70" aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="left" class="font-mono">{{ railTip(f.path) }}{{ isEdited(f) ? " (edited)" : "" }}</TooltipContent>
          </Tooltip>
        </div>
      </template>
    </nav>
  </aside>
</template>
