<script setup lang="ts">
// The session page's right panel: one row of text tabs, then the tab that
// shows. The fixed tabs are Files (which has the file search), Context, Goal,
// and Subagents with its count (hidden for a session that only Codex ran).
// After them comes one closable tab per open file, diff, or subagent result:
// its name, its path in a tooltip, a dot for unsaved edits, and Close (the X,
// or a middle click). The tabs and the one that shows are kept per session
// (lib/open-files.ts). The fixed tabs always show. Too many closable tabs
// scroll sideways beside them, with a shadow on each side that has more. Goal (SessionGoal.vue) shows the goal that ?goal= names,
// else the session's goal; leaving the tab drops ?goal=. The header's panel
// toggle shows and hides the whole panel. The column's height is the page's:
// each view scrolls inside it.
// Drag the column's left edge (or focus it and press Left or Right) to
// resize; the width is kept for every session, and a double click resets it.
// The session keeps at least CHAT_MIN px. Below 1024px the session page shows
// the panel in a sheet (overlay): it fills the sheet, never resizes, and leaves
// room for the sheet's close button.
import { computed, defineAsyncComponent, nextTick, reactive, ref, watch } from "vue"
import { useResizeObserver, useWindowSize } from "@vueuse/core"
import { Bot, FileDiff } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import SessionContext from "./SessionContext.vue"
import SessionFiles from "./SessionFiles.vue"
import SessionGoal from "./SessionGoal.vue"
import SessionSubagents from "./SessionSubagents.vue"
import SubagentView from "./SubagentView.vue"
import FileIcon from "./files/FileIcon.vue"
import { fileName, locate } from "@/lib/files"
import { ACTION_ICON } from "@/lib/icons"
import { PANEL_DEFAULT, PANEL_MIN, closeTab, ensureLoaded, fileOf, isEdited, openDiff, openFile, openFiles, panelState, panelWidth, showTab, tabKey, FIXED_TABS, type ClosableTab, type FixedTab, type PanelTab } from "@/lib/open-files"
import { harnessSessions } from "@/lib/store"
import { confirm, panelGoalId, router, withQuery } from "@/lib/ui"
import type { SessionLogs } from "@/lib/types"

const FileView = defineAsyncComponent(() => import("./FileView.vue"))
const CHAT_MIN = 480

const props = defineProps<{ log: SessionLogs; overlay?: boolean }>()
const emit = defineEmits<{ changed: []; error: [message: string]; "scroll-turn": [turn: string] }>()
const chatId = computed(() => props.log.chat.chat_id)
/** Empty for a session outside every project: it has no files to show. */
const project = computed(() => props.log.chat.project ?? "")
const goalId = computed(() => panelGoalId.value ?? props.log.goals[0]?.goal ?? null)

const codexOnly = computed(() => props.log.sessions.length > 0 && props.log.sessions.every((s) => s.meta.agent === "codex"))
const fixed = computed(() => FIXED_TABS.filter((t) => t !== "subagents" || !codexOnly.value))
const LABEL: Record<FixedTab, string> = { files: "Files", context: "Context", goal: "Goal", subagents: "Subagents" }
const subagentCount = computed(() => harnessSessions.value.reduce((n, r) => n + (r.chat_id === chatId.value ? r.subagents ?? 0 : 0), 0))

const state = computed(() => panelState(chatId.value))
/** The tab on screen: Files stands in for a Subagents tab that this session hides. */
const active = computed<PanelTab>(() => (state.value.active === "subagents" && codexOnly.value ? "files" : state.value.active))
const activeKey = computed(() => tabKey(active.value))
const fixedActive = computed(() => (typeof active.value === "string" ? active.value : null))
const files = computed(() => openFiles(chatId.value))
const activePath = computed(() => (typeof active.value === "object" && "file" in active.value ? active.value.file : null))
// The file or diff on screen.
const shown = computed(() => {
  const t = active.value
  if (typeof t === "string" || "subagent" in t) return null
  return { file: fileOf(chatId.value, "file" in t ? t.file : t.diff), diff: "diff" in t }
})
const subagent = computed(() => (typeof active.value === "object" && "subagent" in active.value ? active.value : null))
// A tab kept from before a reload has no data yet: it is read when it shows.
watch(() => [chatId.value, shown.value?.file.path] as const, ([chat, path]) => { if (path) ensureLoaded(chat, path) }, { immediate: true })
watch(activeKey, (k) => { if (k !== "goal" && panelGoalId.value) void router.replace(withQuery({ goal: null })) })

const where = (p: string) => {
  const w = locate(p, project.value)
  return w.worktree ? `${w.repo} / ${w.worktree} / ${w.rel}` : w.rel
}
// Each closable tab: its name, its tooltip, and whether it has unsaved edits.
const closable = computed(() => state.value.tabs.map((tab) => {
  const key = tabKey(tab)
  if ("subagent" in tab) return { key, tab, name: tab.name, tip: tab.name, path: null, edited: false }
  const path = "file" in tab ? tab.file : tab.diff
  const edited = "file" in tab && isEdited(fileOf(chatId.value, path))
  const note = "diff" in tab ? " (diff)" : edited ? " (edited)" : ""
  return { key, tab, name: fileName(path), tip: `${where(path)}${note}`, path, edited }
}))

async function close(tab: ClosableTab) {
  const chat = chatId.value
  if ("file" in tab && isEdited(fileOf(chat, tab.file))) {
    const r = await confirm({ title: "Close without saving?", paragraphs: [`Your edits to ${fileName(tab.file)} are not saved.`], ok: "Close", danger: true })
    if (!r.ok) return
  }
  closeTab(chat, tab, fixed.value)
}
function closeShown() {
  if (typeof active.value === "object") void close(active.value)
}
function onMiddle(e: MouseEvent, tab: ClosableTab) {
  if (e.button !== 1) return
  e.preventDefault()
  void close(tab)
}

// Overflow of the closable tabs: a shadow on each side that has more. The
// wheel scrolls sideways, and the closable tab that shows stays in view (its
// start, when the space is narrower than the tab).
const scroller = ref<HTMLElement | null>(null)
const more = reactive({ left: false, right: false })
function measure() {
  const el = scroller.value
  if (!el) return
  more.left = el.scrollLeft > 1
  more.right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
}
function reveal() {
  const el = scroller.value
  const tab = el?.querySelector<HTMLElement>('[aria-current="true"]')?.parentElement
  if (el && tab) tab.scrollIntoView({ block: "nearest", inline: tab.offsetWidth > el.clientWidth ? "start" : "nearest" })
  measure()
}
useResizeObserver(scroller, reveal)
watch(() => [chatId.value, activeKey.value, state.value.tabs.length, subagentCount.value], () => void nextTick(reveal), { immediate: true })
function onWheel(e: WheelEvent) {
  const el = scroller.value
  if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
  e.preventDefault()
  el.scrollLeft += e.deltaY
}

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

const tabButton = "flex h-full items-center gap-1.5 whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
</script>

<template>
  <aside aria-label="Session details" class="relative flex min-h-0 flex-col bg-background"
    :class="overlay ? 'h-full w-full' : 'shrink-0 border-l'" :style="overlay ? undefined : { width: `${width}px` }">
    <div v-if="!overlay" role="separator" aria-orientation="vertical" aria-label="Resize panel" tabindex="0"
      :aria-valuenow="width" :aria-valuemin="PANEL_MIN" :aria-valuemax="maxWidth"
      class="group absolute inset-y-0 -left-1.5 z-10 w-3 cursor-col-resize touch-none outline-none"
      @pointerdown="startDrag" @pointermove="onDrag" @pointerup="endDrag" @pointercancel="endDrag"
      @dblclick="setWidth(PANEL_DEFAULT)" @keydown="onHandleKey">
      <div class="mx-auto h-full w-0.5 transition-colors group-hover:bg-ring/60 group-focus-visible:bg-ring group-active:bg-ring" />
    </div>
    <nav aria-label="Session panel" class="flex h-12 shrink-0 border-b">
      <button v-for="t in fixed" :key="t" type="button" class="relative shrink-0 px-2.5 text-[13px]"
            :class="[tabButton, activeKey === t ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground']"
        :aria-current="activeKey === t ? 'true' : undefined" @click="showTab(chatId, t)">
        {{ LABEL[t] }}
        <span v-if="t === 'subagents' && subagentCount" class="text-xs font-normal text-muted-foreground tabular-nums">{{ subagentCount }}</span>
        <span v-if="activeKey === t" aria-hidden="true" class="absolute inset-x-0 bottom-0 h-0.5 bg-foreground" />
      </button>
      <div class="@container relative min-w-0 flex-1" :class="overlay && 'mr-12'">
        <div ref="scroller" class="flex h-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" @scroll.passive="measure" @wheel="onWheel">
          <div v-for="c in closable" :key="c.key" class="group/tab relative flex shrink-0 items-center border-l pr-1 text-[13px]"
            :class="activeKey === c.key ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'">
            <Tooltip>
              <TooltipTrigger as-child>
                <button type="button" class="pr-1 pl-2.5" :class="[tabButton, activeKey === c.key && 'font-medium']"
                  :aria-current="activeKey === c.key ? 'true' : undefined" @click="showTab(chatId, c.tab)"
                  @mousedown.middle.prevent @auxclick="onMiddle($event, c.tab)">
                  <FileDiff v-if="'diff' in c.tab" class="size-3.5 shrink-0" aria-hidden="true" />
                  <Bot v-else-if="'subagent' in c.tab" class="size-3.5 shrink-0" aria-hidden="true" />
                  <FileIcon v-else :path="c.tab.file" class="size-3.5 shrink-0" />
                  <span class="max-w-[clamp(0px,calc(100cqw-4.25rem),6rem)] truncate">{{ c.name }}</span>
                  <span v-if="c.edited" class="size-1.5 shrink-0 rounded-full bg-foreground/70" aria-hidden="true" />
                </button>
              </TooltipTrigger>
              <TooltipContent data-passive side="bottom" class="[overflow-wrap:anywhere]" :class="c.path && 'font-mono'">{{ c.tip }}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger as-child>
                <Button variant="ghost" size="icon-xs" :aria-label="`Close ${c.name}`" class="shrink-0 text-muted-foreground"
                  :class="activeKey !== c.key && 'opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100'"
                  @click="close(c.tab)"><component :is="ACTION_ICON.close" /></Button>
              </TooltipTrigger>
              <TooltipContent>Close tab</TooltipContent>
            </Tooltip>
            <span v-if="activeKey === c.key" aria-hidden="true" class="absolute inset-x-0 bottom-0 h-0.5 bg-foreground" />
          </div>
        </div>
        <span v-show="more.left" aria-hidden="true" class="pointer-events-none absolute inset-y-0 left-0 w-7 bg-linear-to-r from-black/10 to-transparent dark:from-black/40" />
        <span v-show="more.right" aria-hidden="true" class="pointer-events-none absolute inset-y-0 right-0 w-7 bg-linear-to-l from-black/10 to-transparent dark:from-black/40" />
      </div>
    </nav>
    <FileView v-if="shown" :key="activeKey" class="min-h-0 flex-1" :chat="chatId" :project="project" :file="shown.file" :diff-only="shown.diff" @close="closeShown" />
    <SubagentView v-else-if="subagent" :key="`${chatId}:${activeKey}`" class="min-h-0 flex-1" :harness="subagent.harness" :id="subagent.subagent" :name="subagent.name" />
    <div v-else :key="chatId" class="min-h-0 flex-1 overflow-y-auto">
      <SessionGoal v-if="fixedActive === 'goal'" :goal-id="goalId" :log="log" @changed="emit('changed')" @error="(m) => emit('error', m)" />
      <SessionContext v-else-if="fixedActive === 'context'" :log="log" @scroll-turn="(t) => emit('scroll-turn', t)" @changed="emit('changed')" @error="(m) => emit('error', m)" />
      <SessionSubagents v-else-if="fixedActive === 'subagents'" :log="log" />
      <SessionFiles v-else-if="fixedActive === 'files'" :log="log" :open="files" :active="activePath" @open="(p) => openFile(chatId, p)" @diff="(p, deleted) => openDiff(chatId, p, deleted)" />
    </div>
  </aside>
</template>
